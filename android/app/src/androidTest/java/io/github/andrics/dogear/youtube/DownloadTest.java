package io.github.andrics.dogear.youtube;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Downloading in pieces and putting the parts together, without YouTube. */
@RunWith(AndroidJUnit4.class)
public class DownloadTest {

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final byte[] content = new byte[2_500_000];
    private final List<String> asked = new ArrayList<>();
    private final List<String> paths = new ArrayList<>();
    private ServerSocket server;
    /** What the server does with the request of this number: nothing, "break", "403", "429" or "503". */
    private volatile String[] behaviour = {};
    private int renewals;
    private static final String NEW = "/new?itag=251&sig=x&c=TEST";
    private File file;

    @Before
    public void serve() throws IOException {
        new Random(1).nextBytes(content);
        file = new File(context.getCacheDir(), "piece-test");
        file.delete();
        server = new ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"));
        new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket socket = server.accept()) {
                    answer(socket);
                } catch (IOException e) {
                    // Closed on purpose, by one side or the other.
                }
            }
        }).start();
    }

    @After
    public void stop() throws IOException {
        server.close();
        file.delete();
    }

    private void answer(Socket socket) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream()));
        String range = "";
        String path = "";
        for (String line = in.readLine(); line != null && !line.isEmpty(); line = in.readLine()) {
            if (path.isEmpty()) path = line.split(" ")[1];
            if (line.toLowerCase().startsWith("range: bytes=")) range = line.substring(13);
        }
        String what = asked.size() < behaviour.length ? behaviour[asked.size()] : "";
        asked.add(range);
        paths.add(path);
        OutputStream out = socket.getOutputStream();
        if (what.matches("403|429|503")) {
            out.write(("HTTP/1.1 " + what + " No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes());
            return;
        }
        int start = Integer.parseInt(range.split("-")[0]);
        int end = Math.min(Integer.parseInt(range.split("-")[1]), content.length - 1);
        int length = end - start + 1;
        String head = "HTTP/1.1 206 Partial\r\nConnection: close\r\nContent-Length: " + length;
        head += "\r\nContent-Range: bytes " + start + "-" + end + "/" + content.length + "\r\n\r\n";
        out.write(head.getBytes());
        out.write(content, start, what.equals("break") ? length / 2 : length);
        out.flush();
    }

    private void fetch() throws IOException {
        fetch(() -> null);
    }

    private void fetch(Pieces.Renewal renewal) throws IOException {
        Pieces.Link link = new Pieces.Link("http://127.0.0.1:" + server.getLocalPort() + "/", "Test");
        Pieces.fetch(link, renewal, file, 1_000_000, new Pieces.Watcher() {
            @Override
            public void arrived(long bytes) {}

            @Override
            public boolean cancelled() {
                return false;
            }
        });
    }

    @Test
    public void comesInPieces() throws IOException {
        fetch();
        assertArrayEquals(content, Files.readAllBytes(file.toPath()));
        assertEquals(List.of("0-999999", "1000000-1999999", "2000000-2999999"), asked);
    }

    @Test
    public void goesOnAfterItBreaksOff() throws IOException {
        behaviour = new String[] { "", "break", "503" };
        fetch();
        assertArrayEquals(content, Files.readAllBytes(file.toPath()));
        assertEquals("1500000-2499999", asked.get(2));
    }

    @Test
    public void goesOnFromWhatIsThere() throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(content, 0, 1_200_000);
        }
        fetch();
        assertArrayEquals(content, Files.readAllBytes(file.toPath()));
        assertEquals("1200000-2199999", asked.get(0));
    }

    @Test
    public void stopsAtOnceWhenItIsRefused() {
        behaviour = new String[] { "", "403" };
        Pieces.RefusedException error = assertThrows(Pieces.RefusedException.class, this::fetch);
        assertEquals("refused", YouTubePlugin.problemIn(error));
        assertEquals(2, asked.size());
        assertEquals("blocked", YouTubePlugin.problemIn(new Pieces.RefusedException(429)));
    }

    private Pieces.Link renewOnce() {
        if (renewals++ > 0) return null;
        return new Pieces.Link("http://127.0.0.1:" + server.getLocalPort() + NEW, "Test");
    }

    @Test
    public void goesOnWithANewLink() throws IOException {
        behaviour = new String[] { "", "403" };
        fetch(this::renewOnce);
        assertArrayEquals(content, Files.readAllBytes(file.toPath()));
        assertEquals(List.of("0-999999", "1000000-1999999", "1000000-1999999", "2000000-2999999"), asked);
        assertEquals(List.of("/", "/", NEW, NEW), paths);
    }

    @Test
    public void stopsWhenTheNewLinkIsRefusedToo() {
        behaviour = new String[] { "", "403", "403" };
        Pieces.RefusedException error = assertThrows(
            Pieces.RefusedException.class,
            () -> fetch(this::renewOnce)
        );
        assertEquals("Answered 403 after 1000000 bytes, itag 251, c TEST", error.getMessage());
        assertEquals(3, asked.size());
        assertEquals(1_000_000, file.length());
    }

    @Test
    public void asksForNoNewLinkWhenThereWasTooMuch() {
        behaviour = new String[] { "429" };
        assertThrows(Pieces.RefusedException.class, () -> fetch(this::renewOnce));
        assertEquals(0, renewals);
    }

    private File asset(String name) throws IOException {
        File copy = new File(context.getCacheDir(), name);
        copy.delete();
        Context tests = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = tests.getAssets().open(name)) {
            Files.copy(in, copy.toPath());
        }
        return copy;
    }

    /** The time and size of every bit of pictures or sound. */
    private static List<String> samples(File file, String kind) throws IOException {
        MediaExtractor source = new MediaExtractor();
        source.setDataSource(file.getPath());
        List<String> list = new ArrayList<>();
        for (int i = 0; i < source.getTrackCount(); i++) {
            String mime = source.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(kind)) source.selectTrack(i);
        }
        ByteBuffer buffer = ByteBuffer.allocate(1 << 20);
        while (source.getSampleTrackIndex() >= 0) {
            int size = source.readSampleData(buffer, 0);
            // Files count time in different steps.
            list.add(Math.round(source.getSampleTime() / 10000.0) + " " + size);
            source.advance();
        }
        source.release();
        return list;
    }

    @Test
    public void putsPictureAndSoundTogether() throws IOException {
        for (String type : new String[] { "mp4", "webm" }) {
            List<File> parts = List.of(asset("film." + type), asset("sound." + type));
            File whole = new File(context.getCacheDir(), "whole." + type);
            whole.delete();
            int mode = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
            try (ParcelFileDescriptor target = ParcelFileDescriptor.open(whole, mode)) {
                Joiner.join(parts, type.equals("webm"), target.getFileDescriptor(), () -> false);
            }
            List<String> film = samples(whole, "video/");
            assertEquals(type, 30, film.size());
            assertEquals(type, samples(parts.get(0), "video/"), film);
            // The start and end of a sound can be cut a little differently.
            int before = samples(parts.get(1), "audio/").size();
            assertTrue(type, Math.abs(samples(whole, "audio/").size() - before) <= 2);
        }
    }

    /** What the app's own web view says about a file: "ok" once it has moved to a later moment. */
    private String playing(File file) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> answer = new AtomicReference<>("No answer");
        AtomicReference<WebView> view = new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            WebView web = new WebView(context);
            view.set(web);
            web.getSettings().setJavaScriptEnabled(true);
            web.getSettings().setAllowFileAccess(true);
            web.setWebChromeClient(
                new WebChromeClient() {
                    @Override
                    public void onReceivedTitle(WebView from, String title) {
                        if (!title.startsWith("= ")) return;
                        answer.set(title.substring(2));
                        done.countDown();
                    }
                }
            );
            String page = "<video preload=auto muted src=\"" + Uri.fromFile(file) + "\"></video><script>"
                + "const v = document.querySelector('video');"
                + "v.onloadeddata = () => { v.currentTime = 2 };"
                + "v.onseeked = () => { document.title = '= ok' };"
                + "v.onerror = () => { document.title = '= ' + v.error.code + ' ' + v.error.message };"
                + "</script>";
            web.loadDataWithBaseURL("file:///test/", page, "text/html", "utf-8", null);
        });
        done.await(30, TimeUnit.SECONDS);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.get().destroy());
        return answer.get();
    }

    @Test
    public void makesFilesThatTheAppCanPlay() throws Exception {
        Map<String, String> answers = new TreeMap<>();
        Map<String, String> expected = new TreeMap<>();
        for (String type : new String[] { "mp4", "webm" }) {
            File film = asset("film." + type);
            File sound = asset("sound." + type);
            answers.put(type + " before", playing(sound));
            for (List<File> parts : List.of(List.of(film, sound), List.of(sound))) {
                File whole = new File(context.getCacheDir(), "played." + type);
                whole.delete();
                int mode = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
                try (ParcelFileDescriptor target = ParcelFileDescriptor.open(whole, mode)) {
                    Joiner.join(parts, type.equals("webm"), target.getFileDescriptor(), () -> false);
                }
                String name = type + (parts.size() == 2 ? " film" : " sound");
                answers.put(name, playing(whole));
            }
        }
        for (String name : answers.keySet()) expected.put(name, "ok");
        assertEquals(expected, answers);
    }

    @Test
    public void knowsHowLongYouTubeMakesPeopleWait() {
        String ad = "{'instreamVideoAdRenderer': {'playerVars': 'a=1&length_seconds=15&b=2'%s}}";
        String whole = String.format(ad, "");
        String skippable = String.format(ad, ", 'skipOffsetMilliseconds': 5000");
        String placement = "{'adPlacementRenderer': {'config': {'adPlacementConfig': {'kind': '%s'}}, 'renderer': %s}}";
        String start = "AD_PLACEMENT_KIND_START";
        String layout = "{'playerBytesAdLayoutRenderer': {'renderingContent': %s}}";
        String slot = "{'adSlotRenderer': {'adSlotMetadata': {'triggerEvent': '%s'}, 'fulfillmentContent': {'fulfilledLayout': %s}}}";
        String before = "SLOT_TRIGGER_EVENT_BEFORE_CONTENT";
        String two = "{'playerBytesSequentialLayoutRenderer': {'sequentialLayouts': ["
            + String.format(layout, whole) + "," + String.format(layout, skippable) + "]}}";

        assertEquals(0, Waiting.in("{}"));
        assertEquals(0, Waiting.in("Not this"));
        assertEquals(16000, Waiting.in("{'adPlacements': [" + String.format(placement, start, whole) + "]}"));
        assertEquals(6000, Waiting.in("{'adPlacements': [" + String.format(placement, start, skippable) + "]}"));
        // One in the middle of the video keeps nobody waiting at the start.
        assertEquals(0, Waiting.in("{'adPlacements': [" + String.format(placement, "AD_PLACEMENT_KIND_MILLISECONDS", whole) + "]}"));
        assertEquals(16000, Waiting.in("{'adSlots': [" + String.format(slot, before, String.format(layout, whole)) + "]}"));
        assertEquals(21000, Waiting.in("{'adSlots': [" + String.format(slot, before, String.format(layout, two)) + "]}"));
    }

    /** In seconds, as a player sees it. */
    private static double length(File file, String kind) throws IOException {
        MediaExtractor source = new MediaExtractor();
        source.setDataSource(file.getPath());
        try {
            for (int i = 0; i < source.getTrackCount(); i++) {
                MediaFormat format = source.getTrackFormat(i);
                if (!String.valueOf(format.getString(MediaFormat.KEY_MIME)).startsWith(kind)) continue;
                // Files in pieces may not say.
                return format.containsKey(MediaFormat.KEY_DURATION) ? format.getLong(MediaFormat.KEY_DURATION) / 1e6 : -1;
            }
        } finally {
            source.release();
        }
        return -1;
    }

    @Test
    public void keepsSoundThatStartsBeforeZero() throws Exception {
        File film = asset("film.mp4");
        File sound = asset("sound-early.mp4");
        MediaExtractor source = new MediaExtractor();
        source.setDataSource(sound.getPath());
        source.selectTrack(0);
        long first = source.getSampleTime();
        source.release();
        assertTrue("It starts at " + first, first < -1);

        List<String> before = samples(sound, "audio/");
        // The picture must come out as long as with any other sound.
        File usual = new File(context.getCacheDir(), "usual.mp4");
        usual.delete();
        int create = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
        try (ParcelFileDescriptor target = ParcelFileDescriptor.open(usual, create)) {
            Joiner.join(List.of(film, asset("sound.mp4")), false, target.getFileDescriptor(), () -> false);
        }
        double picture = length(usual, "video/");
        for (List<File> parts : List.of(List.of(film, sound), List.of(sound))) {
            File whole = new File(context.getCacheDir(), "early.mp4");
            whole.delete();
            int mode = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
            try (ParcelFileDescriptor target = ParcelFileDescriptor.open(whole, mode)) {
                Joiner.join(parts, false, target.getFileDescriptor(), () -> false);
            }
            List<String> after = samples(whole, "audio/");
            String facts = parts.size() + " parts, starts at " + first + ", before " + length(sound, "audio/")
                + " s " + before.subList(0, 3) + ", after " + length(whole, "audio/") + " s "
                + after.subList(0, Math.min(3, after.size())) + ", plays " + playing(whole);
            assertEquals(facts, before.size(), after.size());
            assertEquals(facts, 3.05, length(whole, "audio/"), 0.1);
            if (parts.size() == 2) {
                assertEquals(samples(film, "video/").size(), samples(whole, "video/").size());
                assertEquals(facts, picture, length(whole, "video/"), 0.05);
            }
            assertTrue(facts, facts.endsWith("plays ok"));
        }
    }
}
