package io.github.andrics.dogear.youtube;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.exceptions.ExtractionException;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.Stream;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.StreamType;
import org.schabi.newpipe.extractor.stream.SubtitlesStream;
import org.schabi.newpipe.extractor.stream.VideoStream;

/**
 * The downloader for the Android app. It uses the library of NewPipe, a free app for watching
 * YouTube, which is a small part of the size of yt-dlp. The page can name a video and the formats it
 * wants. Problems are answered with one word.
 */
@CapacitorPlugin(name = "YouTube")
public class YouTubePlugin extends Plugin {

    private static class Problem extends Exception {

        final String word;

        Problem(String word) {
            super(word);
            this.word = word;
        }
    }

    /** One of the files of the video that was looked at last. */
    private static class Found {

        /** Tells which file it is when the video is looked at again. */
        String key;
        String url;
        boolean video;
        boolean webm;
        long size;
    }

    /** Two advertisements that can't be skipped take about this long. */
    private static final long YOUNG = 45_000;

    private interface Work {
        void into(JSObject answer) throws Exception;
    }

    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;
    private String seenId = "";
    private String seenTitle = "";
    private boolean renewed;
    private boolean waited;
    /** When the links were made, and when YouTube hands over what is behind them. */
    private long askedAt;
    private long readyAt;
    private final Map<String, Found> formats = new HashMap<>();
    private final Map<String, String> captions = new HashMap<>();

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        background.shutdown();
    }

    private void run(PluginCall call, Work work) {
        cancelled = false;
        background.execute(() -> {
            JSObject answer = new JSObject();
            try {
                // Older versions have no way to share a file without asking to see all of them.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw new Problem("old");
                work.into(answer);
            } catch (Exception | LinkageError e) {
                answer = new JSObject();
                answer.put("problem", cancelled ? "cancelled" : problemIn(e));
                answer.put("detail", e.getClass().getSimpleName() + ": " + e.getMessage());
            }
            call.resolve(answer);
        });
    }

    /** Why it didn't work, in the words that the page knows. */
    static String problemIn(Throwable error) {
        for (Throwable e = error; e != null; e = e.getCause()) {
            if (e instanceof Problem) return ((Problem) e).word;
            if (e instanceof Pieces.CancelledException) return "cancelled";
            if (e instanceof Pieces.RefusedException) {
                return ((Pieces.RefusedException) e).status == 429 ? "blocked" : "refused";
            }
            String text = String.valueOf(e.getMessage()).toLowerCase(java.util.Locale.ROOT);
            if (text.contains("not a bot") || text.contains("try again later") || text.contains("429")) {
                return "blocked";
            }
            if (text.contains("enospc")) return "space";
            if (text.contains("drm")) return "drm";
            for (Class<?> kind = e.getClass(); kind != null; kind = kind.getSuperclass()) {
                switch (kind.getSimpleName()) {
                    case "ReCaptchaException":
                    case "SignInConfirmNotBotException":
                        return "blocked";
                    case "AgeRestrictedContentException":
                        return "age";
                    case "PrivateContentException":
                        return "private";
                    case "PaidContentException":
                    case "YoutubeMusicPremiumContentException":
                        return "members";
                    case "GeographicRestrictionException":
                        return "country";
                    case "ContentNotAvailableException":
                        return "gone";
                    default:
                }
            }
        }
        return error instanceof IOException ? "unreachable" : "failed";
    }

    private static String idIn(PluginCall call) throws Problem {
        String id = call.getString("id", "");
        if (id == null || !id.matches("[\\w-]{11}")) throw new Problem("gone");
        return id;
    }

    @PluginMethod
    public void look(PluginCall call) {
        run(call, answer -> {
            String id = idIn(call);
            tidy(id);
            StreamInfo info = ask(id);
            formats.clear();
            captions.clear();
            seenId = id;
            seenTitle = info.getName();
            answer.put("video", describe(info));
            try {
                byte[] picture = Pages.download("https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
                answer.put("picture", Base64.encodeToString(picture, Base64.NO_WRAP));
            } catch (IOException e) {
                // It's only for show.
            }
        });
    }

    private StreamInfo ask(String id) throws IOException, ExtractionException {
        Pages pages = new Pages();
        NewPipe.init(pages);
        StreamInfo info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=" + id);
        askedAt = SystemClock.elapsedRealtime();
        readyAt = pages.readyAt;
        return info;
    }

    private static long sizeOf(Stream s) {
        return s.getItagItem() == null ? 0 : Math.max(0, s.getItagItem().getContentLength());
    }

    private static String keyOf(Stream s) {
        String track = s instanceof AudioStream ? ((AudioStream) s).getAudioTrackId() : "";
        return s.getItagItem().id + " " + track + " " + sizeOf(s);
    }

    /** Waits for a moment, and says so on the page. */
    private void waitUntil(long time, Watcher watcher) throws IOException {
        for (long left; (left = time - SystemClock.elapsedRealtime()) > 0; ) {
            JSObject progress = new JSObject();
            progress.put("received", watcher.received);
            progress.put("total", watcher.total);
            progress.put("waiting", (left + 999) / 1000);
            notifyListeners("progress", progress);
            Pieces.pause(Math.min(left, 1000), watcher);
        }
    }

    /**
     * YouTube refused a file. It does that to links that are too young, so this waits first, in case
     * the answer about the video didn't say for how long. After that, it takes a new link.
     */
    private Pieces.Link afterRefusal(Found found, Watcher watcher) throws IOException {
        long old = askedAt + YOUNG;
        if (!waited && SystemClock.elapsedRealtime() < old) {
            waited = true;
            waitUntil(old, watcher);
            return linkTo(found);
        }
        Pieces.Link link = renew(found);
        if (link != null) waitUntil(readyAt, watcher);
        return link;
    }

    /**
     * Asks for new links to the same files. Only once in a download: when YouTube refuses the new
     * ones too, it means it, and Dogear doesn't keep trying to get past that.
     */
    private Pieces.Link renew(Found wanted) throws IOException {
        if (renewed || wanted.size == 0) return null;
        renewed = true;
        Map<String, String> links = new HashMap<>();
        try {
            StreamInfo info = ask(seenId);
            List<Stream> streams = new ArrayList<>(info.getVideoOnlyStreams());
            streams.addAll(info.getVideoStreams());
            streams.addAll(info.getAudioStreams());
            for (Stream s : streams) {
                if (s.isUrl() && s.getItagItem() != null) links.put(keyOf(s), s.getContent());
            }
        } catch (ExtractionException e) {
            throw new IOException(e.getMessage(), e);
        }
        if (!links.containsKey(wanted.key)) return null;
        for (Found found : formats.values()) {
            String url = links.get(found.key);
            if (url != null) found.url = url;
        }
        return linkTo(wanted);
    }

    private static Pieces.Link linkTo(Found found) {
        return new Pieces.Link(found.url, userAgentFor(found.url));
    }

    private JSObject describe(StreamInfo info) throws JSONException {
        JSArray files = new JSArray();
        for (VideoStream s : info.getVideoOnlyStreams()) add(files, s, false);
        for (VideoStream s : info.getVideoStreams()) add(files, s, true);
        for (AudioStream s : info.getAudioStreams()) add(files, s);
        String spoken = "";
        JSArray tracks = new JSArray();
        for (SubtitlesStream s : info.getSubtitles()) {
            if (!s.isUrl()) continue;
            String id = "s" + captions.size();
            // The library asks for another kind of file than the one that Dogear reads.
            captions.put(id, s.getContent().replaceAll("([?&])fmt=[^&]*", "$1fmt=json3"));
            if (s.isAutoGenerated()) spoken = s.getLanguageTag();
            JSObject track = new JSObject();
            track.put("id", id);
            track.put("lang", s.getLanguageTag());
            track.put("auto", s.isAutoGenerated());
            tracks.put(track);
        }
        String license = String.valueOf(info.getLicence());
        JSObject video = new JSObject();
        video.put("id", seenId);
        video.put("title", info.getName());
        video.put("author", String.valueOf(info.getUploaderName()));
        video.put("duration", info.getDuration());
        video.put("lang", spoken);
        video.put("license", license.contains("Creative Commons") ? license : "");
        video.put("live", info.getStreamType() != StreamType.VIDEO_STREAM);
        video.put("formats", files);
        video.put("captions", tracks);
        return video;
    }

    private JSObject keep(JSArray files, Stream s, boolean video) {
        MediaFormat format = s.getFormat();
        if (!s.isUrl() || format == null || s.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP) return null;
        Found found = new Found();
        found.key = s.getItagItem() == null ? "" : keyOf(s);
        found.url = s.getContent();
        found.video = video;
        found.webm = format == MediaFormat.WEBM || format == MediaFormat.WEBMA || format == MediaFormat.WEBMA_OPUS;
        found.size = sizeOf(s);
        // Dubbed sound has the same number as the original, so that wouldn't tell them apart.
        String id = "f" + formats.size();
        formats.put(id, found);
        JSObject file = new JSObject();
        file.put("id", id);
        file.put("type", found.webm ? "webm" : "mp4");
        file.put("size", found.size);
        files.put(file);
        return file;
    }

    private void add(JSArray files, VideoStream s, boolean withSound) {
        String codec = String.valueOf(s.getCodec());
        // Android can only put this kind into a file since version 14.
        if (codec.startsWith("av01") && Build.VERSION.SDK_INT < 34) return;
        JSObject file = keep(files, s, true);
        if (file == null) return;
        // Such as 1080p60. It isn't always the real height.
        String name = String.valueOf(s.getResolution());
        String height = name.replaceFirst("p.*$", "");
        file.put("video", true);
        file.put("audio", withSound);
        file.put("codec", codec);
        file.put("height", height.matches("\\d+") ? Integer.parseInt(height) : s.getHeight());
        file.put("fps", s.getFps());
        file.put("hdr", name.contains("HDR"));
        file.put("rate", s.getBitrate() / 1000);
        file.put("rank", 0);
    }

    private void add(JSArray files, AudioStream s) {
        JSObject file = keep(files, s, false);
        if (file == null) return;
        AudioTrackType kind = s.getAudioTrackType();
        file.put("video", false);
        file.put("audio", true);
        file.put("codec", String.valueOf(s.getCodec()));
        file.put("height", 0);
        file.put("fps", 0);
        file.put("hdr", false);
        file.put("rate", s.getBitrate() > 0 ? s.getBitrate() / 1000 : s.getAverageBitrate());
        file.put("rank", kind == null ? 1 : kind == AudioTrackType.ORIGINAL ? 2 : 0);
    }

    @PluginMethod
    public void captions(PluginCall call) {
        run(call, answer -> {
            String url = captions.get(call.getString("track", ""));
            if (url == null || !idIn(call).equals(seenId)) throw new Problem("failed");
            answer.put("captions", new String(Pages.download(url), StandardCharsets.UTF_8));
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        run(call, answer -> {
            stayAwake(true);
            try {
                download(call, answer);
            } finally {
                stayAwake(false);
            }
        });
    }

    private void download(PluginCall call, JSObject answer) throws Exception {
        String id = idIn(call);
        JSArray names = call.getArray("formats", new JSArray());
        List<Found> wanted = new ArrayList<>();
        for (int i = 0; names != null && i < names.length(); i++) {
            Found found = formats.get(names.getString(i));
            if (found == null) throw new Problem("failed");
            wanted.add(found);
        }
        if (wanted.isEmpty() || !id.equals(seenId)) throw new Problem("failed");
        File folder = folderFor(id);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new Problem("space");
        long total = 0;
        for (Found found : wanted) total += found.size;
        // The parts and the finished file are there together for a moment.
        if (folder.getUsableSpace() < total * 2) throw new Problem("space");

        renewed = false;
        waited = false;
        List<File> parts = new ArrayList<>();
        Watcher watcher = new Watcher(total);
        waitUntil(readyAt, watcher);
        for (Found found : wanted) {
            // The size tells whether what is there already belongs to the same file.
            String name = (found.video ? "video-" : "sound-") + found.size + (found.webm ? ".webm" : ".mp4");
            File part = new File(folder, name);
            // One that is too long, or of an unknown length, can't be continued.
            if (part.length() > found.size) part.delete();
            Pieces.fetch(linkTo(found), () -> afterRefusal(found, watcher), part, Pieces.SIZE, watcher);
            parts.add(part);
        }
        JSObject joining = new JSObject();
        joining.put("received", total);
        joining.put("total", total);
        joining.put("joining", true);
        notifyListeners("progress", joining);

        boolean webm = wanted.get(0).webm;
        String name = nameFor(seenTitle, id);
        if (wanted.get(0).video) {
            answer.put("name", name + (webm ? ".webm" : ".mp4"));
            answer.put("uri", saveVideo(parts, webm, name).toString());
            tidy("");
        } else {
            // The page copies a recording into its own storage, like any other recording.
            File whole = new File(folder, webm ? "whole.webm" : "whole.m4a");
            whole.delete();
            if (webm) {
                // It is a whole file already, so there is nothing that Android could get wrong.
                if (!parts.get(0).renameTo(whole)) throw new IOException("The sound can't be moved");
            } else {
                // YouTube's m4a comes in pieces that many music players can't handle.
                int mode = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
                try (ParcelFileDescriptor target = ParcelFileDescriptor.open(whole, mode)) {
                    Joiner.join(parts, false, target.getFileDescriptor(), () -> cancelled);
                }
                for (File part : parts) part.delete();
            }
            answer.put("name", name + (webm ? ".webm" : ".m4a"));
            answer.put("uri", Uri.fromFile(whole).toString());
        }
    }

    /** Puts the video with the person's other videos, where it stays when Dogear is removed. */
    private Uri saveVideo(List<File> parts, boolean webm, String name) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Video.Media.DISPLAY_NAME, name + (webm ? ".webm" : ".mp4"));
        values.put(MediaStore.Video.Media.MIME_TYPE, webm ? "video/webm" : "video/mp4");
        values.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Dogear");
        values.put(MediaStore.Video.Media.IS_PENDING, 1);
        Uri place = resolver.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
        if (place == null) throw new IOException("Android gave no place for the video");
        boolean done = false;
        try (ParcelFileDescriptor target = resolver.openFileDescriptor(place, "rw")) {
            if (target == null) throw new IOException("Android gave no file for the video");
            Joiner.join(parts, webm, target.getFileDescriptor(), () -> cancelled);
            done = true;
        } finally {
            if (!done) resolver.delete(place, null, null);
        }
        ContentValues ready = new ContentValues();
        ready.put(MediaStore.Video.Media.IS_PENDING, 0);
        resolver.update(place, ready, null, null);
        return place;
    }

    /** Links are made for one of YouTube's own apps, and only work for whoever says to be that one. */
    private static String userAgentFor(String url) {
        String client = String.valueOf(Uri.parse(url).getQueryParameter("c"));
        return client.contains("VISIONOS")
            ? YoutubeParsingHelper.getVisionOsUserAgent(Localization.DEFAULT)
            : Pages.USER_AGENT;
    }

    private static String nameFor(String title, String id) {
        String safe = title
            .replaceAll("[<>:\"/\\\\|?*\\p{Cntrl}\\u200e\\u200f\\u202a-\\u202e]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        int length = Math.min(80, safe.codePointCount(0, safe.length()));
        String shorter = safe.substring(0, safe.offsetByCodePoints(0, length)).trim();
        return (shorter.isEmpty() ? "" : shorter + " ") + "[" + id + "]";
    }

    private class Watcher implements Pieces.Watcher {

        private final long total;
        private long received;
        private long shown;

        Watcher(long total) {
            this.total = total;
        }

        @Override
        public void arrived(long bytes) {
            received += bytes;
            if (received < total && received - shown < Math.max(200000, total / 200)) return;
            shown = received;
            JSObject progress = new JSObject();
            progress.put("received", received);
            progress.put("total", total);
            notifyListeners("progress", progress);
        }

        @Override
        public boolean cancelled() {
            return cancelled;
        }
    }

    /** Android would cut the connection soon after the screen goes dark. */
    private void stayAwake(boolean on) {
        getBridge().executeOnMainThread(() -> {
            if (getActivity() == null) return;
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        run(call, answer -> tidy(""));
    }

    private File working() {
        return new File(getContext().getCacheDir(), "youtube");
    }

    private File folderFor(String id) {
        return new File(working(), id);
    }

    /** Deletes what was being worked on, but for one video. */
    private void tidy(String but) {
        File[] folders = working().listFiles();
        if (folders == null) return;
        for (File folder : folders) {
            if (folder.getName().equals(but)) continue;
            File[] files = folder.listFiles();
            if (files != null) for (File file : files) file.delete();
            folder.delete();
        }
    }
}
