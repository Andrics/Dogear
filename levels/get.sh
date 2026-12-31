#!/usr/bin/env bash
# Gets what the word lists are made and checked with, always the same editions:
# levels/get.sh <folder>
set -euo pipefail
mkdir -p "$1"
"$(dirname "$0")/../stories/get.sh" "$1/stories"
cd "$1"

get() { # name, address, commit, then the files that are needed
  git init --quiet "$1"
  git -C "$1" remote add origin "https://github.com/$2"
  git -C "$1" sparse-checkout set --no-cone "${@:4}"
  git -C "$1" fetch --quiet --depth 1 --filter=blob:none origin "$3"
  git -C "$1" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
}

get words hermitdave/FrequencyWords 525f9b560de45753a5ea01069454e72e9aa541c6 '/content/2018/*/*_50k.txt' \
  '/content/2018/hi/hi_full.txt' '/content/2018/ja/ja_full.txt'
get news MicrosoftTranslator/NTREX 468c6b69c7f6a75d31d4743d9daba2af566cc18d '/DOCUMENT_IDS.tsv' '/NTREX-128/'
get graded nishkalavallabhi/OneStopEnglishCorpus 37f8db3945cd2f3cc0caafe45674147b224349be '/Texts-SeparatedByReadingLevel/'
