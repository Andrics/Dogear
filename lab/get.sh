#!/bin/bash
# get.sh <folder> <model> <languages…>: downloads the engine, one model and test recordings.
set -e
out=$1 model=$2; shift 2
mkdir -p "$out/model" "$out/engine" "$out/speech"
get() { curl --fail --location --silent --show-error --retry 5 --retry-all-errors -o "$1" "$2"; }
hf=https://huggingface.co/csukuangfj
get "$out/vad.onnx" https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.int8.onnx
case "$RUNNER_OS-$RUNNER_ARCH" in Windows-*) p=win-x64;; *-ARM64) p=linux-arm64;; *) p=linux-x64;; esac
get "$out/engine.tgz" https://registry.npmjs.org/sherpa-onnx-$p/-/sherpa-onnx-$p-2.0.4.tgz
tar xzf "$out/engine.tgz" -C "$out/engine" --strip-components=1
case $model in
  parakeet) for f in encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt; do get "$out/model/$f" $hf/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main/$f; done;;
  whisper-*) n=${model#whisper-}; for f in encoder.int8.onnx decoder.int8.onnx tokens.txt; do get "$out/model/$f" $hf/sherpa-onnx-whisper-$n/resolve/main/$n-$f; done;;
  qwen) for f in conv_frontend.onnx encoder.int8.onnx decoder.int8.onnx tokenizer/merges.txt tokenizer/vocab.json tokenizer/tokenizer_config.json; do mkdir -p "$out/model/$(dirname $f)"; get "$out/model/$f" https://huggingface.co/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/main/$f; done;;
esac
f=https://huggingface.co/datasets/google/fleurs/resolve/main/data
for l in "$@"; do
  mkdir -p "$out/speech/$l"
  get "$out/speech/$l/dev.tsv" $f/$l/dev.tsv
  get "$out/speech/$l.tgz" $f/$l/audio/dev.tar.gz
  tar xzf "$out/speech/$l.tgz" -C "$out/speech/$l"; rm "$out/speech/$l.tgz"
done
