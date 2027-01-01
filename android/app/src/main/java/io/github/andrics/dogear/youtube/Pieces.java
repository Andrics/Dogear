package io.github.andrics.dogear.youtube;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Downloads a file in pieces of 10 MB, since YouTube slows down whoever asks for more at once. What
 * has arrived is kept, so that a download can go on after it was interrupted.
 */
final class Pieces {

    static final long SIZE = 10 << 20;
    private static final int TRIES = 5;

    /** YouTube answered, but not with the file. */
    static class RefusedException extends IOException {

        final int status;

        RefusedException(int status) {
            this(status, "");
        }

        RefusedException(int status, String where) {
            super("Answered " + status + where);
            this.status = status;
        }
    }

    static class CancelledException extends IOException {}

    interface Watcher {
        /** Called for every bit that arrives. */
        void arrived(long bytes);

        boolean cancelled();
    }

    /** Where a file is, and who the link was made for. */
    static class Link {

        final String url;
        final String userAgent;

        Link(String url, String userAgent) {
            this.url = url;
            this.userAgent = userAgent;
        }
    }

    interface Renewal {
        /** A new link to the same file, or null when there is none. */
        Link renew() throws IOException;
    }

    private Pieces() {}

    /**
     * Gets all of the file, or what is still missing of it. A link stops working after some hours, or
     * when the phone moves to another network. So when YouTube refuses one, a new one is asked for.
     */
    static void fetch(Link link, Renewal renewal, File target, long pieceSize, Watcher watcher)
        throws IOException {
        long total = Long.MAX_VALUE;
        int failed = 0;
        if (target.length() > 0) watcher.arrived(target.length());
        while (target.length() < total) {
            if (watcher.cancelled()) throw new CancelledException();
            long before = target.length();
            try {
                total = fetchPiece(link, target, pieceSize, watcher);
                if (target.length() == before && before < total) throw new IOException("Nothing came");
                failed = 0;
            } catch (CancelledException e) {
                throw e;
            } catch (RefusedException e) {
                Link other = e.status == 403 ? renewal.renew() : null;
                if (other == null) throw e;
                link = other;
            } catch (IOException e) {
                // A piece that broke off halfway still counts as progress.
                failed = target.length() > before ? 1 : failed + 1;
                if (failed >= TRIES) throw e;
                pause(1000L << (failed - 1), watcher);
            }
        }
        if (target.length() > total) throw new IOException("More came than there is");
    }

    private static void pause(long time, Watcher watcher) throws CancelledException {
        for (long left = time; left > 0; left -= 100) {
            if (watcher.cancelled()) throw new CancelledException();
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                throw new CancelledException();
            }
        }
    }

    /** The number of the format, and which of YouTube's apps the link is for. Nothing else of it. */
    private static String kindOf(String url) {
        StringBuilder kind = new StringBuilder();
        for (String name : new String[] { "itag", "c" }) {
            Matcher found = Pattern.compile("[?&]" + name + "=(\\w+)").matcher(url);
            if (found.find()) kind.append(", ").append(name).append(' ').append(found.group(1));
        }
        return kind.toString();
    }

    /** Returns how long the whole file is. */
    private static long fetchPiece(Link link, File target, long size, Watcher watcher)
        throws IOException {
        long start = target.length();
        HttpURLConnection connection = (HttpURLConnection) new URL(link.url).openConnection();
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("User-Agent", link.userAgent);
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setRequestProperty("Range", "bytes=" + start + "-" + (start + size - 1));
        try {
            int status = connection.getResponseCode();
            if (status >= 500) throw new IOException("Answered " + status);
            // Everything had arrived already.
            if (status == 416 && start > 0) return start;
            if (status != 206) throw new RefusedException(status, " after " + start + " bytes" + kindOf(link.url));
            String range = connection.getHeaderField("Content-Range");
            if (range == null || !range.startsWith("bytes " + start + "-")) {
                throw new IOException("Another part came");
            }
            long total = Long.parseLong(range.substring(range.indexOf('/') + 1).trim());
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target, true)) {
                byte[] bit = new byte[65536];
                for (int n = in.read(bit); n != -1; n = in.read(bit)) {
                    if (watcher.cancelled()) throw new CancelledException();
                    out.write(bit, 0, n);
                    watcher.arrived(n);
                }
            }
            return total;
        } catch (NumberFormatException e) {
            throw new IOException(e);
        } finally {
            connection.disconnect();
        }
    }
}
