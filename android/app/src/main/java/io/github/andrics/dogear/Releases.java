package io.github.andrics.dogear;

import android.content.Context;
import android.content.pm.PackageManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Finds a newer version among Dogear's releases. */
final class Releases {

    static class Offer {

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

    private Releases() {}

    /** The latest version, or null when this one is. */
    static Offer findNewer(Context context) throws IOException, JSONException {
        HttpURLConnection connection = open(context, "latest/download/update.json", 15000);
        try {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] part = new byte[8192];
                for (int n = in.read(part); n != -1; n = in.read(part)) text.write(part, 0, n);
            }
            Offer found = new Offer(new JSONObject(new String(text.toByteArray(), StandardCharsets.UTF_8)));
            return isNewer(found.version, current(context)) ? found : null;
        } finally {
            connection.disconnect();
        }
    }

    static String current(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    static boolean isNewer(String version, String than) {
        String[] a = version.split("\\.");
        String[] b = than.split("\\.");
        for (int i = 0; i < 3; i++) {
            int difference = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    /** Opens an address below Dogear's releases, which the manifest has. */
    static HttpURLConnection open(Context context, String path, int patience) throws IOException {
        String releases;
        try {
            releases = context
                .getPackageManager()
                .getApplicationInfo(context.getPackageName(), PackageManager.GET_META_DATA)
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
}
