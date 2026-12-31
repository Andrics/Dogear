package io.github.andrics.dogear;

import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Updates the app from inside it. The page can ask for each step, but not say what to download or
 * install. Android asks the person to confirm, and refuses an app that isn't signed with the same
 * key as this one. Problems are answered with one word.
 */
@CapacitorPlugin(name = "Updates")
public class UpdatesPlugin extends Plugin {

    private static class DamagedException extends IOException {}

    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;
    private volatile Releases.Offer offer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable askAgain = this::askAgain;
    /** Dogear wasn't allowed to install yet when it last asked. */
    private volatile boolean firstTime;
    private boolean closedUnseen;
    private boolean resumed;
    /** The page's question that waits for the end of an installation, and which one that is. */
    private PluginCall waiting;
    private volatile int installation = -1;

    private final BroadcastReceiver results = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) == installation) follow(intent);
        }
    };

    @Override
    public void load() {
        ContextCompat.registerReceiver(
            getContext(),
            results,
            new IntentFilter(Installation.RESULT),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
        // What was downloaded for this version or an older one has done its work.
        background.execute(() -> {
            File[] files = folder().listFiles();
            if (files == null) return;
            for (File file : files) {
                String version = file.getName().replaceFirst("\\.apk$", "");
                boolean sound = version.matches("\\d+\\.\\d+\\.\\d+");
                if (!sound || !Releases.isNewer(version, Releases.current(getContext()))) file.delete();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        main.removeCallbacks(askAgain);
        getContext().unregisterReceiver(results);
        background.shutdown();
    }

    /**
     * Once Dogear is allowed to install, Android asks about the update by itself, half a second
     * later and on top of its settings. Pressing back at that moment closes the question unseen, so
     * it is asked once more when the person returns.
     */
    @Override
    protected void handleOnResume() {
        resumed = true;
        if (closedUnseen) main.postDelayed(askAgain, 1000);
    }

    @Override
    protected void handleOnPause() {
        resumed = false;
        main.removeCallbacks(askAgain);
    }

    private void askAgain() {
        closedUnseen = false;
        if (mayInstall()) begin();
        else finish("cancelled");
    }

    private boolean mayInstall() {
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void current(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("version", Releases.current(getContext()));
        call.resolve(answer);
    }

    @PluginMethod
    public void check(PluginCall call) {
        background.execute(() -> {
            JSObject answer = new JSObject();
            try {
                offer = Releases.findNewer(getContext());
                if (offer != null) {
                    answer.put("version", offer.version);
                    answer.put("size", offer.size);
                    answer.put("changelog", offer.changelog);
                }
            } catch (IOException | JSONException | RuntimeException e) {
                answer.put("problem", "unreachable");
            }
            call.resolve(answer);
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        cancelled = false;
        background.execute(() -> {
            JSObject answer = new JSObject();
            Releases.Offer wanted = offer;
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

    /**
     * Answers when it's over, so not at all when it worked, because Android closes Dogear then.
     * Asking again starts over.
     */
    @PluginMethod
    public void install(PluginCall call) {
        main.post(() -> {
            finish("cancelled");
            closedUnseen = false;
            waiting = call;
            firstTime = !mayInstall();
            begin();
        });
    }

    private void begin() {
        background.execute(() -> {
            Releases.Offer wanted = offer;
            if (wanted == null || !isIntact(wanted)) {
                main.post(() -> finish("damaged"));
                return;
            }
            Notices.expect(getContext(), wanted.version);
            try {
                Installation.start(getContext(), place(wanted), (id) -> installation = id);
            } catch (IOException | RuntimeException e) {
                main.post(this::fallBack);
            }
        });
    }

    /** Follows what Android says about the installation. */
    private void follow(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        switch (status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION:
                Intent question = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
                try {
                    getActivity().startActivity(question);
                } catch (RuntimeException e) {
                    fallBack();
                }
                break;
            case PackageInstaller.STATUS_SUCCESS:
                break;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                if (firstTime && mayInstall()) {
                    firstTime = false;
                    closedUnseen = true;
                    if (resumed) main.postDelayed(askAgain, 1000);
                } else {
                    finish("cancelled");
                }
                break;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                finish("space");
                break;
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
            case PackageInstaller.STATUS_FAILURE_INVALID:
                finish("refused");
                break;
            default:
                fallBack();
        }
    }

    /** Some phones only let their own installer do this, so it gets the file instead. */
    private void fallBack() {
        Releases.Offer wanted = offer;
        if (wanted == null || !openInstaller(wanted)) finish("refused");
    }

    private void finish(String problem) {
        installation = -1;
        if (waiting == null) return;
        JSObject answer = new JSObject();
        answer.put("problem", problem);
        waiting.resolve(answer);
        waiting = null;
    }

    private boolean openInstaller(Releases.Offer wanted) {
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

    private File place(Releases.Offer of) {
        return new File(folder(), of.version + ".apk");
    }

    private void fetch(Releases.Offer wanted) throws IOException {
        File[] old = folder().listFiles();
        if (old != null) for (File file : old) file.delete();
        if (!folder().isDirectory() && !folder().mkdirs()) throw new IOException();
        File part = new File(folder(), "part");
        String path = "download/v" + wanted.version + "/" + wanted.file;
        HttpURLConnection connection = Releases.open(getContext(), path, 60000);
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

    private boolean isIntact(Releases.Offer wanted) {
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
