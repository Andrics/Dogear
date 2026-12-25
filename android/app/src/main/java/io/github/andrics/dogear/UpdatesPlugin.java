package io.github.andrics.dogear;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Updates the app from inside it. The page can ask for each step, but not say what to download or
 * install. Android asks the person to confirm, and refuses an app that isn't signed with the same
 * key as this one. Problems are answered with one word.
 */
@CapacitorPlugin(name = "Updates")
public class UpdatesPlugin extends Plugin {

    private static class DamagedException extends IOException {}

    private static class Offer {

        final String version;
        final JSONArray changelog;
        final String file;
        final long size;
        final String sha256;

        /** Reads what updates/describe.ts wrote. Fails when anything about it is odd. */
        Offer(JSONObject described) throws JSONException {
            JSONObject android = described.getJSONObject("android");
            version = described.getString("version");
            // The page checks what it says before it shows it.
            changelog = described.optJSONArray("changelog");
            file = android.getString("file");
            size = android.getLong("size");
            sha256 = android.getString("sha256");
            boolean sound =
                version.matches("\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}") &&
                file.matches("\\w[\\w.-]*\\.apk") &&
                size > 0 &&
                sha256.matches("[0-9a-f]{64}");
            if (!sound) throw new JSONException("This update.json makes no sense");
        }
    }

    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;
    private volatile Offer offer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable askAgain = this::askAgain;
    private volatile boolean firstTime;

    @Override
    public void load() {
        // What was downloaded for this version or an older one has done its work.
        background.execute(() -> {
            File[] files = folder().listFiles();
            if (files == null) return;
            for (File file : files) {
                String version = file.getName().replaceFirst("\\.apk$", "");
                if (!version.matches("\\d+\\.\\d+\\.\\d+") || !isNewer(version, current())) file.delete();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        main.removeCallbacks(askAgain);
        background.shutdown();
    }

    /**
     * Once Dogear is allowed to install, Android asks about the update by itself, half a second
     * later and on top of its settings. Pressing back at that moment closes the question unseen, so
     * it is asked once more when the person returns.
     */
    @Override
    protected void handleOnResume() {
        if (firstTime) main.postDelayed(askAgain, 1000);
    }

    @Override
    protected void handleOnPause() {
        main.removeCallbacks(askAgain);
    }

    private void askAgain() {
        firstTime = false;
        if (!mayInstall()) return;
        background.execute(() -> {
            Offer wanted = offer;
            if (wanted != null && isIntact(wanted)) openInstaller(wanted);
        });
    }

    private boolean mayInstall() {
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void current(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("version", current());
        call.resolve(answer);
    }

    @PluginMethod
    public void check(PluginCall call) {
        background.execute(() -> {
            JSObject answer = new JSObject();
            HttpURLConnection connection = null;
            try {
                connection = open("latest/download/update.json", 15000);
                ByteArrayOutputStream text = new ByteArrayOutputStream();
                try (InputStream in = connection.getInputStream()) {
                    byte[] part = new byte[8192];
                    for (int n = in.read(part); n != -1; n = in.read(part)) text.write(part, 0, n);
                }
                Offer found = new Offer(new JSONObject(new String(text.toByteArray(), StandardCharsets.UTF_8)));
                offer = isNewer(found.version, current()) ? found : null;
                if (offer != null) {
                    answer.put("version", found.version);
                    answer.put("size", found.size);
                    answer.put("changelog", found.changelog);
                }
            } catch (IOException | JSONException | RuntimeException e) {
                answer.put("problem", "unreachable");
            } finally {
                if (connection != null) connection.disconnect();
            }
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        cancelled = false;
        background.execute(() -> {
            JSObject answer = new JSObject();
            Offer wanted = offer;
            try {
                if (wanted == null) throw new IOException();
                if (!isIntact(wanted)) fetch(wanted);
            } catch (DamagedException e) {
                answer.put("problem", "damaged");
            } catch (IOException | RuntimeException e) {
                boolean full = wanted != null && folder().getUsableSpace() < wanted.size;
                answer.put("problem", cancelled ? "cancelled" : full ? "space" : "unreachable");
            }
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void install(PluginCall call) {
        background.execute(() -> {
            JSObject answer = new JSObject();
            Offer wanted = offer;
            if (wanted == null || !isIntact(wanted)) {
                answer.put("problem", "damaged");
                call.resolve(answer);
                return;
            }
            firstTime = !mayInstall();
            if (!openInstaller(wanted)) {
                firstTime = false;
                answer.put("problem", "refused");
            }
            call.resolve(answer);
        });
    }

    private boolean openInstaller(Offer wanted) {
        try {
            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                place(wanted)
            );
            Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException | IllegalArgumentException e) {
            return false;
        }
    }

    private File folder() {
        return new File(getContext().getCacheDir(), "updates");
    }

    private File place(Offer of) {
        return new File(folder(), of.version + ".apk");
    }

    private String current() {
        try {
            return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean isNewer(String version, String than) {
        String[] a = version.split("\\.");
        String[] b = than.split("\\.");
        for (int i = 0; i < 3; i++) {
            int difference = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    /** Opens an address below Dogear's releases, which the manifest has. */
    private HttpURLConnection open(String path, int patience) throws IOException {
        String releases;
        try {
            releases = getContext()
                .getPackageManager()
                .getApplicationInfo(getContext().getPackageName(), PackageManager.GET_META_DATA)
                .metaData.getString("releases");
        } catch (PackageManager.NameNotFoundException e) {
            throw new IOException(e);
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(releases + path).openConnection();
        connection.setUseCaches(false);
        connection.setConnectTimeout(patience);
        connection.setReadTimeout(patience);
        if (connection.getResponseCode() != 200) {
            connection.disconnect();
            throw new IOException();
        }
        return connection;
    }

    private void fetch(Offer wanted) throws IOException {
        File[] old = folder().listFiles();
        if (old != null) for (File file : old) file.delete();
        if (!folder().isDirectory() && !folder().mkdirs()) throw new IOException();
        File part = new File(folder(), "part");
        HttpURLConnection connection = open("download/v" + wanted.version + "/" + wanted.file, 60000);
        try {
            MessageDigest hash = sha256();
            long received = 0;
            long shown = 0;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] piece = new byte[65536];
                for (int n = in.read(piece); n != -1; n = in.read(piece)) {
                    if (cancelled) throw new IOException();
                    received += n;
                    if (received > wanted.size) throw new DamagedException();
                    hash.update(piece, 0, n);
                    out.write(piece, 0, n);
                    if (received < wanted.size && received - shown < wanted.size / 100) continue;
                    shown = received;
                    JSObject progress = new JSObject();
                    progress.put("received", received);
                    notifyListeners("progress", progress);
                }
            }
            if (!hex(hash).equals(wanted.sha256)) throw new DamagedException();
            if (!part.renameTo(place(wanted))) throw new IOException();
        } finally {
            connection.disconnect();
            part.delete();
        }
    }

    private boolean isIntact(Offer wanted) {
        MessageDigest hash = sha256();
        try (InputStream in = new FileInputStream(place(wanted))) {
            byte[] piece = new byte[65536];
            for (int n = in.read(piece); n != -1; n = in.read(piece)) hash.update(piece, 0, n);
        } catch (IOException e) {
            return false;
        }
        return hex(hash).equals(wanted.sha256);
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hex(MessageDigest hash) {
        StringBuilder text = new StringBuilder();
        for (byte b : hash.digest()) text.append(String.format("%02x", b));
        return text.toString();
    }
}
