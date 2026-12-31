package io.github.andrics.dogear.listening;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.Process;
import android.util.Base64;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.SherpaOnnx;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Makes subtitles from what is said. The page reads the sound of a recording and decides what to
 * listen to. It can name a model, but not where that comes from. Problems are answered with one
 * word.
 */
@CapacitorPlugin(name = "Listening")
public class ListeningPlugin extends Plugin {

    private interface Work {
        JSObject run() throws IOException, JSONException;
    }

    /** One thing at a time, since the engine can't do more. */
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;
    private JSONObject parts;
    private SherpaOnnx listener;

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        background.execute(this::endListening);
        background.shutdown();
    }

    private void answer(PluginCall call, Work work) {
        background.execute(() -> {
            JSObject answer;
            try {
                if (parts == null) parts = readParts();
                answer = work.run();
            } catch (Parts.Problem e) {
                answer = problem(e.getMessage(), "");
            } catch (IOException | JSONException | RuntimeException | UnsatisfiedLinkError e) {
                answer = problem("failed", e.toString());
            } catch (OutOfMemoryError e) {
                answer = problem("memory", "");
            }
            call.resolve(answer);
        });
    }

    private static JSObject problem(String word, String detail) {
        return new JSObject().put("problem", word).put("detail", detail);
    }

    private JSONObject readParts() throws IOException, JSONException {
        try (InputStream in = getContext().getAssets().open("models.json")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] piece = new byte[8192];
            for (int n = in.read(piece); n != -1; n = in.read(piece)) out.write(piece, 0, n);
            return new JSONObject(out.toString("UTF-8"));
        }
    }

    private File root() {
        // Never in Android's own backup, because it's huge and can be downloaded again.
        return new File(getContext().getNoBackupFilesDir(), "listening");
    }

    private JSONObject engine() throws IOException, JSONException {
        String[] abis = Process.is64Bit() ? Build.SUPPORTED_64_BIT_ABIS : Build.SUPPORTED_32_BIT_ABIS;
        JSONObject engine = parts.getJSONObject("engines").optJSONObject("android-" + abis[0]);
        if (engine == null) throw new IOException("No engine for " + abis[0]);
        return engine;
    }

    /** Finding speech comes with the engine, since every model needs it. */
    private JSONArray engineFiles() throws IOException, JSONException {
        JSONArray files = new JSONArray(engine().getJSONArray("files").toString());
        return files.put(parts.getJSONObject("voice"));
    }

    private File engineFolder() throws IOException, JSONException {
        return new File(root(), engine().getString("name"));
    }

    private JSONObject model(PluginCall call) throws IOException, JSONException {
        JSONObject model = parts.getJSONObject("models").optJSONObject(call.getString("model", ""));
        if (model == null) throw new IOException("No such model");
        return model;
    }

    private File folderOf(JSONObject model) throws JSONException {
        return new File(root(), model.getString("name"));
    }

    @PluginMethod
    public void info(PluginCall call) {
        answer(call, () -> {
            JSArray here = new JSArray();
            JSONObject models = parts.getJSONObject("models");
            for (Iterator<String> ids = models.keys(); ids.hasNext(); ) {
                String id = ids.next();
                JSONObject model = models.getJSONObject(id);
                if (Parts.isComplete(folderOf(model), model.getJSONArray("files"))) here.put(id);
            }
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            ((ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(memory);
            return new JSObject().put("models", here).put("memory", memory.totalMem);
        });
    }

    @PluginMethod
    public void download(PluginCall call) {
        cancelled = false;
        answer(call, () -> {
            JSONObject model = model(call);
            JSONArray files = model.getJSONArray("files");
            tidy();
            long first = Parts.sizeOf(engineFiles());
            long total = first + Parts.sizeOf(files);
            Parts.Watcher watcher = new Parts.Watcher() {
                private long shown;

                @Override
                public boolean isCancelled() {
                    return cancelled;
                }

                @Override
                public void onProgress(long received) {
                    if (received < total && received - shown < total / 500) return;
                    shown = received;
                    notifyListeners("progress", new JSObject().put("received", received).put("total", total));
                }
            };
            stayOn(true);
            try {
                Parts.complete(engineFolder(), engineFiles(), 0, watcher);
                Parts.complete(folderOf(model), files, first, watcher);
            } catch (Parts.Problem e) {
                // Someone who cancels doesn't want half of it to take up space.
                if (cancelled) Parts.delete(folderOf(model));
                throw e;
            } finally {
                stayOn(false);
            }
            return new JSObject();
        });
    }

    /** Deletes what other versions of Dogear left. */
    private void tidy() throws IOException, JSONException {
        Set<String> known = new HashSet<>();
        known.add(engine().getString("name"));
        JSONObject models = parts.getJSONObject("models");
        for (Iterator<String> ids = models.keys(); ids.hasNext(); ) {
            known.add(models.getJSONObject(ids.next()).getString("name"));
        }
        File[] there = root().listFiles();
        if (there != null) for (File one : there) if (!known.contains(one.getName())) Parts.delete(one);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        answer(call, () -> {
            endListening();
            Parts.delete(folderOf(model(call)));
            // The engine can't do anything without a model.
            File[] left = root().listFiles();
            if (left != null && left.length <= 1) Parts.delete(root());
            return new JSObject();
        });
    }

    @PluginMethod
    public void start(PluginCall call) {
        answer(call, () -> {
            endListening();
            JSONObject model = model(call);
            String lang = call.getString("lang", "");
            if (!lang.matches("[a-z]{2,3}")) throw new IOException("No such language");
            if (
                !Parts.isComplete(engineFolder(), engineFiles()) ||
                !Parts.isComplete(folderOf(model), model.getJSONArray("files"))
            ) throw new Parts.Problem("damaged");
            SherpaOnnx.load(new File(engineFolder(), engineFiles().getJSONObject(0).getString("name")));
            File voice = new File(engineFolder(), parts.getJSONObject("voice").getString("name"));
            listener = new SherpaOnnx(model.getString("kind"), folderOf(model), voice, lang);
            stayOn(true);
            return new JSObject();
        });
    }

    @PluginMethod
    public void voice(PluginCall call) {
        answer(call, () -> {
            if (listener == null) throw new IOException("Not listening");
            JSArray found = new JSArray();
            for (long[] speech : listener.voice(soundOf(call))) {
                found.put(new JSONArray().put(speech[0]).put(speech[1]));
            }
            return new JSObject().put("found", found);
        });
    }

    @PluginMethod
    public void hear(PluginCall call) {
        answer(call, () -> {
            float[] sound = soundOf(call);
            if (listener == null || sound == null) throw new IOException("Not listening");
            OfflineRecognizerResult result = listener.hear(sound);
            JSArray tokens = new JSArray();
            for (String token : result.tokens) tokens.put(token);
            JSArray times = new JSArray();
            for (float time : result.timestamps) times.put((double) time);
            JSObject heard = new JSObject().put("text", result.text).put("tokens", tokens).put("times", times);
            return new JSObject().put("heard", heard);
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        answer(call, () -> {
            endListening();
            return new JSObject();
        });
    }

    private void endListening() {
        if (listener == null) return;
        listener.close();
        listener = null;
        stayOn(false);
    }

    /** The page hands sound over as text, two bytes for each sample. */
    private static float[] soundOf(PluginCall call) {
        String text = call.getString("sound");
        if (text == null) return null;
        ShortBuffer samples = ByteBuffer.wrap(Base64.decode(text, Base64.DEFAULT))
            .order(ByteOrder.LITTLE_ENDIAN)
            .asShortBuffer();
        float[] sound = new float[samples.remaining()];
        for (int i = 0; i < sound.length; i++) sound[i] = samples.get(i) / 32768f;
        return sound;
    }

    /** Android stops apps soon after the screen goes dark. */
    private void stayOn(boolean on) {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }
}
