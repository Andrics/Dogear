package io.github.andrics.dogear.listening;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Gets what listening needs: the engine, which is a library, and a model. Each file has a known
 * size and hash, and nothing else is ever kept. It does the same as desktop/listening/files.js.
 */
final class Parts {

    /** With a word that the page knows. */
    static final class Problem extends IOException {

        Problem(String word) {
            super(word);
        }
    }

    interface Watcher {
        boolean isCancelled();

        void onProgress(long received);
    }

    /** Which files a folder should have. It's written last, so a folder with it is complete. */
    private static final String LIST = "complete.json";

    private Parts() {}

    private static String listOf(JSONArray items) throws JSONException {
        StringBuilder list = new StringBuilder();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            list.append(item.getString("name")).append(' ').append(item.getString("sha256")).append('\n');
        }
        return list.toString();
    }

    /** How a file ends up, which differs from its download when that one is packed. */
    private static JSONObject whole(JSONObject item) {
        JSONObject inflated = item.optJSONObject("inflated");
        return inflated == null ? item : inflated;
    }

    static boolean isComplete(File folder, JSONArray items) throws JSONException {
        File list = new File(folder, LIST);
        try {
            String found = new String(Files.readAllBytes(list.toPath()), StandardCharsets.UTF_8);
            if (!found.equals(listOf(items))) return false;
        } catch (IOException e) {
            return false;
        }
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            if (new File(folder, item.getString("name")).length() != whole(item).getLong("size")) return false;
        }
        return true;
    }

    static long sizeOf(JSONArray items) throws JSONException {
        long size = 0;
        for (int i = 0; i < items.length(); i++) size += items.getJSONObject(i).getLong("size");
        return size;
    }

    static void complete(File folder, JSONArray items, long before, Watcher watcher)
        throws IOException, JSONException {
        if (isComplete(folder, items)) return;
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("No folder");
        new File(folder, LIST).delete();

        long needed = 0;
        boolean[] there = new boolean[items.length()];
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            File file = new File(folder, item.getString("name"));
            JSONObject whole = whole(item);
            there[i] = file.length() == whole.getLong("size") && hashOf(file).equals(whole.getString("sha256"));
            if (!there[i]) needed += item.getLong("size") - partOf(file).length();
            if (!there[i] && whole != item) needed += whole.getLong("size");
        }
        if (folder.getUsableSpace() < needed + 50_000_000) throw new Problem("space");

        long done = before;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            if (!there[i]) get(new File(folder, item.getString("name")), item, done, watcher);
            done += item.getLong("size");
            watcher.onProgress(done);
        }
        try (OutputStream out = new FileOutputStream(new File(folder, LIST))) {
            out.write(listOf(items).getBytes(StandardCharsets.UTF_8));
        }
    }

    private static File partOf(File file) {
        return new File(file.getPath() + ".part");
    }

    /** A download that lost its connection goes on where it stopped. */
    private static void get(File file, JSONObject item, long before, Watcher watcher)
        throws IOException, JSONException {
        File part = partOf(file);
        long size = item.getLong("size");
        long first = item.optLong("from", 0);
        if (part.length() > size) part.delete();
        long received = part.length();
        if (received < size) {
            HttpURLConnection connection = (HttpURLConnection) new URL(item.getString("url")).openConnection();
            try {
                connection.setConnectTimeout(30000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("Accept-Encoding", "identity");
                // The library is one file inside a larger package, and only that part is asked for.
                boolean partly = first + received > 0;
                if (partly) {
                    connection.setRequestProperty("Range", "bytes=" + (first + received) + "-" + (first + size - 1));
                }
                int status = connection.getResponseCode();
                if (partly && first == 0 && status == 200) received = 0;
                else if (status != (partly ? 206 : 200)) throw new Problem("unreachable");
                try (
                    InputStream in = connection.getInputStream();
                    OutputStream out = new FileOutputStream(part, received > 0)
                ) {
                    byte[] piece = new byte[65536];
                    for (int n = in.read(piece); n != -1; n = in.read(piece)) {
                        if (watcher.isCancelled()) throw new Problem("cancelled");
                        received += n;
                        if (received > size) throw new Problem("damaged");
                        out.write(piece, 0, n);
                        watcher.onProgress(before + received);
                    }
                }
            } catch (Problem e) {
                throw e;
            } catch (IOException e) {
                if (watcher.isCancelled()) throw new Problem("cancelled");
                throw new Problem(file.getParentFile().getUsableSpace() < 1_000_000 ? "space" : "unreachable");
            } finally {
                connection.disconnect();
            }
            if (received < size) throw new Problem("unreachable");
        }
        if (!hashOf(part).equals(item.getString("sha256"))) {
            part.delete();
            throw new Problem("damaged");
        }
        JSONObject inflated = item.optJSONObject("inflated");
        if (inflated != null) {
            File open = new File(file.getPath() + ".open");
            inflate(part, open);
            part.delete();
            if (!hashOf(open).equals(inflated.getString("sha256"))) {
                open.delete();
                throw new Problem("damaged");
            }
            part = open;
        }
        // Android only loads a library that nobody can change any more.
        if (!part.setReadOnly() || !part.renameTo(file)) throw new IOException("Not stored");
    }

    static void inflate(File from, File to) throws IOException {
        Inflater inflater = new Inflater(true);
        try (
            InputStream in = new InflaterInputStream(new FileInputStream(from), inflater, 65536);
            OutputStream out = new FileOutputStream(to)
        ) {
            byte[] piece = new byte[65536];
            for (int n = in.read(piece); n != -1; n = in.read(piece)) out.write(piece, 0, n);
        } finally {
            inflater.end();
        }
    }

    static String hashOf(File file) throws IOException {
        MessageDigest hash;
        try {
            hash = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        try (InputStream in = new FileInputStream(file)) {
            byte[] piece = new byte[65536];
            for (int n = in.read(piece); n != -1; n = in.read(piece)) hash.update(piece, 0, n);
        }
        StringBuilder text = new StringBuilder();
        for (byte b : hash.digest()) text.append(String.format("%02x", b));
        return text.toString();
    }

    static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) delete(one);
        file.delete();
    }
}
