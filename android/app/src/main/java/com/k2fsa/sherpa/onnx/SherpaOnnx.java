package com.k2fsa.sherpa.onnx;

import java.io.Closeable;
import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Finds speech in a recording and understands it, with sherpa-onnx and a model that were both
 * downloaded. The library looks for classes with these names in this package. It does the same as
 * desktop/listening/engine.js.
 */
public final class SherpaOnnx implements Closeable {

    private static final int RATE = 16000;
    /** What finding speech looks at in one go. */
    private static final int WINDOW = 512;

    private static boolean loaded;

    /** Only once, since Android keeps a library until the app is closed. */
    public static synchronized void load(File library) {
        if (loaded) return;
        System.load(library.getPath());
        loaded = true;
    }

    private final OfflineRecognizer recognizer = new OfflineRecognizer();
    private final Vad vad = new Vad();
    private final OfflineStream streams = new OfflineStream();
    private long model;
    private long detector;

    public SherpaOnnx(String kind, File folder, File voice, String lang) {
        OfflineRecognizerConfig config = new OfflineRecognizerConfig();
        OfflineModelConfig settings = config.modelConfig;
        settings.tokens = path(folder, "tokens.txt");
        // The slow half of a phone's processor only holds the fast one up.
        settings.numThreads = Math.min(4, Math.max(2, Runtime.getRuntime().availableProcessors() / 2));
        if (kind.equals("parakeet")) {
            settings.modelType = "nemo_transducer";
            settings.transducer.encoder = path(folder, "encoder.int8.onnx");
            settings.transducer.decoder = path(folder, "decoder.int8.onnx");
            settings.transducer.joiner = path(folder, "joiner.int8.onnx");
        } else {
            settings.whisper.encoder = path(folder, "encoder.int8.onnx");
            settings.whisper.decoder = path(folder, "decoder.int8.onnx");
            settings.whisper.language = lang;
            settings.whisper.tailPaddings = 300;
        }
        VadModelConfig finding = new VadModelConfig();
        finding.sileroVadModelConfig.model = voice.getPath();
        finding.sileroVadModelConfig.threshold = 0.4f;
        finding.sileroVadModelConfig.minSpeechDuration = 0.1f;
        finding.sileroVadModelConfig.maxSpeechDuration = 18;
        detector = vad.newFromFile(finding);
        if (detector == 0) throw new IllegalStateException("Finding speech couldn't be started");
        model = recognizer.newFromFile(config);
        if (model == 0) {
            close();
            throw new IllegalStateException("The model couldn't be started");
        }
    }

    private static String path(File folder, String name) {
        return new File(folder, name).getPath();
    }

    /** Takes the next part of the sound, or null at the end. Answers with where speech was. */
    public List<long[]> voice(float[] sound) {
        if (sound == null) vad.flush(detector);
        else for (int at = 0; at < sound.length; at += WINDOW) {
            vad.acceptWaveform(detector, Arrays.copyOfRange(sound, at, Math.min(sound.length, at + WINDOW)));
        }
        List<long[]> found = new ArrayList<>();
        while (!vad.empty(detector)) {
            SpeechSegment speech = vad.front(detector);
            vad.pop(detector);
            found.add(new long[] { speech.start, speech.start + speech.samples.length });
        }
        return found;
    }

    public OfflineRecognizerResult hear(float[] sound) {
        long stream = recognizer.createStream(model);
        try {
            streams.acceptWaveform(stream, sound, RATE);
            recognizer.decode(model, stream);
            return recognizer.getResult(stream);
        } finally {
            streams.delete(stream);
        }
    }

    @Override
    public void close() {
        if (model != 0) recognizer.delete(model);
        if (detector != 0) vad.delete(detector);
        model = 0;
        detector = 0;
    }
}

class OfflineRecognizer {

    native long newFromFile(OfflineRecognizerConfig config);

    native void delete(long ptr);

    native long createStream(long ptr);

    native void decode(long ptr, long streamPtr);

    native OfflineRecognizerResult getResult(long streamPtr);
}

class OfflineStream {

    native void acceptWaveform(long ptr, float[] samples, int sampleRate);

    native void delete(long ptr);
}

class Vad {

    native long newFromFile(VadModelConfig config);

    native void delete(long ptr);

    native void acceptWaveform(long ptr, float[] samples);

    native boolean empty(long ptr);

    native void pop(long ptr);

    native SpeechSegment front(long ptr);

    native void flush(long ptr);
}

class SpeechSegment {

    final long start;
    final float[] samples;

    SpeechSegment(long start, float[] samples) {
        this.start = start;
        this.samples = samples;
    }
}
