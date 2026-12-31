package com.k2fsa.sherpa.onnx;

// What sherpa-onnx can be told, as in version 2.0.4 of its own code for Android (Apache License
// 2.0, Copyright Xiaomi Corporation). The library reads every field here by its name, also those of
// models that Dogear doesn't use, so none can be left out or renamed.

class OfflineTransducerModelConfig {

    String encoder = "";
    String decoder = "";
    String joiner = "";
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineParaformerModelConfig {

    String model = "";
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineNemoEncDecCtcModelConfig {

    String model = "";
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineDolphinModelConfig {

    String model = "";
}

class OfflineZipformerCtcModelConfig {

    String model = "";
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineWenetCtcModelConfig {

    String model = "";
}

class OfflineOmnilingualAsrCtcModelConfig {

    String model = "";
}

class OfflineMedAsrCtcModelConfig {

    String model = "";
}

class OfflineFireRedAsrCtcModelConfig {

    String model = "";
}

class OfflineFunAsrNanoModelConfig {

    String encoderAdaptor = "";
    String llm = "";
    String embedding = "";
    String tokenizer = "";
    String systemPrompt = "";
    String userPrompt = "";
    int maxNewTokens = 512;
    float temperature = 1e-6f;
    float topP = 0.8f;
    int seed = 42;
    String language = "";
    boolean itn = true;
    String hotwords = "";
}

class OfflineQwen3AsrModelConfig {

    String convFrontend = "";
    String encoder = "";
    String decoder = "";
    String tokenizer = "";
    int maxTotalLen = 512;
    int maxNewTokens = 128;
    float temperature = 1e-6f;
    float topP = 0.8f;
    int seed = 42;
    String hotwords = "";
}

class OfflineWhisperModelConfig {

    String encoder = "";
    String decoder = "";
    String language = "en";
    String task = "transcribe";
    int tailPaddings = 1000;
    boolean enableTokenTimestamps = false;
    boolean enableSegmentTimestamps = false;
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineCanaryModelConfig {

    String encoder = "";
    String decoder = "";
    String srcLang = "en";
    String tgtLang = "en";
    boolean usePnc = true;
}

class OfflineCohereTranscribeModelConfig {

    String encoder = "";
    String decoder = "";
    String language = "";
    boolean usePunct = true;
    boolean useItn = true;
}

class OfflineW2vBertCtcModelConfig {

    String model = "";
}

class OfflineFireRedAsrModelConfig {

    String encoder = "";
    String decoder = "";
}

class OfflineMoonshineModelConfig {

    String preprocessor = "";
    String encoder = "";
    String uncachedDecoder = "";
    String cachedDecoder = "";
    String mergedDecoder = "";
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineSenseVoiceModelConfig {

    String model = "";
    String language = "";
    boolean useInverseTextNormalization = true;
    QnnConfig qnnConfig = new QnnConfig();
}

class OfflineModelConfig {

    OfflineTransducerModelConfig transducer = new OfflineTransducerModelConfig();
    OfflineParaformerModelConfig paraformer = new OfflineParaformerModelConfig();
    OfflineWhisperModelConfig whisper = new OfflineWhisperModelConfig();
    OfflineFireRedAsrModelConfig fireRedAsr = new OfflineFireRedAsrModelConfig();
    OfflineMoonshineModelConfig moonshine = new OfflineMoonshineModelConfig();
    OfflineNemoEncDecCtcModelConfig nemo = new OfflineNemoEncDecCtcModelConfig();
    OfflineSenseVoiceModelConfig senseVoice = new OfflineSenseVoiceModelConfig();
    OfflineDolphinModelConfig dolphin = new OfflineDolphinModelConfig();
    OfflineZipformerCtcModelConfig zipformerCtc = new OfflineZipformerCtcModelConfig();
    OfflineWenetCtcModelConfig wenetCtc = new OfflineWenetCtcModelConfig();
    OfflineOmnilingualAsrCtcModelConfig omnilingual = new OfflineOmnilingualAsrCtcModelConfig();
    OfflineMedAsrCtcModelConfig medasr = new OfflineMedAsrCtcModelConfig();
    OfflineFunAsrNanoModelConfig funasrNano = new OfflineFunAsrNanoModelConfig();
    OfflineQwen3AsrModelConfig qwen3Asr = new OfflineQwen3AsrModelConfig();
    OfflineFireRedAsrCtcModelConfig fireRedAsrCtc = new OfflineFireRedAsrCtcModelConfig();
    OfflineCanaryModelConfig canary = new OfflineCanaryModelConfig();
    OfflineCohereTranscribeModelConfig cohereTranscribe = new OfflineCohereTranscribeModelConfig();
    OfflineW2vBertCtcModelConfig w2vBertCtc = new OfflineW2vBertCtcModelConfig();
    KaldiModelConfig kaldi = new KaldiModelConfig();
    String teleSpeech = "";
    int numThreads = 1;
    boolean debug = false;
    String provider = "cpu";
    String modelType = "";
    String tokens = "";
    String modelingUnit = "";
    String bpeVocab = "";
}

class OfflineCtcFstDecoderConfig {

    String graph = "";
    int maxActive = 3000;
}

class OfflineRecognizerConfig {

    FeatureConfig featConfig = new FeatureConfig();
    OfflineModelConfig modelConfig = new OfflineModelConfig();
    HomophoneReplacerConfig hr = new HomophoneReplacerConfig();
    String decodingMethod = "greedy_search";
    int maxActivePaths = 4;
    String hotwordsFile = "";
    float hotwordsScore = 1.5f;
    String ruleFsts = "";
    String ruleFars = "";
    float blankPenalty = 0.0f;
    OfflineCtcFstDecoderConfig ctcFstDecoderConfig = new OfflineCtcFstDecoderConfig();
}

class SileroVadModelConfig {

    String model = "";
    float threshold = 0.5f;
    float minSilenceDuration = 0.25f;
    float minSpeechDuration = 0.25f;
    int windowSize = 512;
    float maxSpeechDuration = 5.0f;
}

class TenVadModelConfig {

    String model = "";
    float threshold = 0.5f;
    float minSilenceDuration = 0.25f;
    float minSpeechDuration = 0.25f;
    int windowSize = 256;
    float maxSpeechDuration = 5.0f;
}

class VadModelConfig {

    SileroVadModelConfig sileroVadModelConfig = new SileroVadModelConfig();
    TenVadModelConfig tenVadModelConfig = new TenVadModelConfig();
    int sampleRate = 16000;
    int numThreads = 1;
    String provider = "cpu";
    boolean debug = false;
}

class FeatureConfig {

    int sampleRate = 16000;
    int featureDim = 80;
    float dither = 0.0f;
}

class HomophoneReplacerConfig {

    String dictDir = "";
    String lexicon = "";
    String ruleFsts = "";
}

class QnnConfig {

    String backendLib = "";
    String contextBinary = "";
    String systemLib = "";
    boolean htpPerfMode = false;
}

class KaldiModelConfig {

    String modelDir = "";
}
