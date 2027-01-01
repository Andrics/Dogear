package io.github.andrics.dogear.youtube;

import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;

/** How NewPipe Extractor reaches YouTube. No cookies are kept, and nobody is signed in. */
final class Pages extends Downloader {

    /** When the files may be asked for, by the clock that only goes forward. */
    long readyAt;

    static final String USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

    @Override
    public Response execute(Request request) throws IOException, ReCaptchaException {
        HttpURLConnection connection = open(request.url());
        try {
            connection.setRequestMethod(request.httpMethod());
            for (Map.Entry<String, List<String>> header : request.headers().entrySet()) {
                boolean first = true;
                for (String value : header.getValue()) {
                    if (first) connection.setRequestProperty(header.getKey(), value);
                    else connection.addRequestProperty(header.getKey(), value);
                    first = false;
                }
            }
            byte[] data = request.dataToSend();
            if (data != null) {
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(data);
                }
            }
            int status = connection.getResponseCode();
            if (status == 429) throw new ReCaptchaException("Answered 429", request.url());
            Map<String, List<String>> headers = new HashMap<>(connection.getHeaderFields());
            headers.remove(null);
            String body = new String(read(connection), StandardCharsets.UTF_8);
            // The library asks as two of YouTube's apps. The links come from this one.
            if (data != null && new String(data, StandardCharsets.UTF_8).contains("VISIONOS")) {
                long wait = Waiting.in(body);
                if (wait > 0) readyAt = SystemClock.elapsedRealtime() + wait;
            }
            return new Response(
                status,
                connection.getResponseMessage(),
                headers,
                body,
                connection.getURL().toString()
            );
        } finally {
            connection.disconnect();
        }
    }

    /** Gets a small file. */
    static byte[] download(String url) throws IOException {
        HttpURLConnection connection = open(url);
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new Pieces.RefusedException(status);
            return read(connection);
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("User-Agent", USER_AGENT);
        return connection;
    }

    private static byte[] read(HttpURLConnection connection) throws IOException {
        InputStream stream = connection.getResponseCode() < 400
            ? connection.getInputStream()
            : connection.getErrorStream();
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        if (stream == null) return all.toByteArray();
        try (InputStream in = stream) {
            byte[] bit = new byte[16384];
            for (int n = in.read(bit); n != -1; n = in.read(bit)) all.write(bit, 0, n);
        }
        return all.toByteArray();
    }
}
