package com.k2fsa.sherpa.onnx;

/** What was heard. The library makes these, with exactly this constructor. */
public final class OfflineRecognizerResult {

    public final String text;
    public final String[] tokens;
    /** When each token starts, in seconds, from models that know. */
    public final float[] timestamps;

    OfflineRecognizerResult(
        String text,
        String[] tokens,
        float[] timestamps,
        String lang,
        String emotion,
        String event,
        float[] durations,
        int[] words
    ) {
        this.text = text;
        this.tokens = tokens;
        this.timestamps = timestamps;
    }
}
