#!/bin/bash
# Shows what is published about each model: files, sizes, hashes and licence.
hf() { curl -sfL "https://huggingface.co/api/models/$1?blobs=true" | jq -r '"== \(.id) sha=\(.sha) modified=\(.lastModified) licence=\(.cardData.license) \(.cardData.license_name) \(.cardData.license_link) gated=\(.gated)", (.siblings[] | select(.size > 20000 or (.rfilename|test("LICENSE|README"))) | "   \(.size) \(.rfilename) \(.lfs.sha256 // "")")' || echo "!! $1"; }
for m in nvidia/parakeet-tdt-0.6b-v3 openai/whisper-large-v3-turbo openai/whisper-small Qwen/Qwen3-ASR-0.6B; do hf $m | head -4; done
for m in csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8 csukuangfj/sherpa-onnx-whisper-turbo csukuangfj/sherpa-onnx-whisper-small csukuangfj/sherpa-onnx-whisper-medium csukuangfj/sherpa-onnx-whisper-base csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25 csukuangfj/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25 csukuangfj/vad; do hf $m; done
curl -sfL "https://huggingface.co/api/datasets/google/fleurs/tree/main/data/ja_jp?recursive=true" | jq -r '.[]|"\(.size) \(.path)"'
curl -sfL https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/tags/v2.0.4 | jq -r '.assets[]|"\(.size) \(.name) \(.digest)"' | grep -iE 'aar|android|win-x64|jar'
curl -sfL https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/tags/asr-models | jq -r '.assets[]|"\(.size) \(.name) \(.digest) \(.updated_at)"' | grep -iE 'silero|parakeet|qwen3|whisper-(turbo|small|medium|base)|ten-vad'
