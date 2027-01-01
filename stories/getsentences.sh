#!/usr/bin/env bash
# Gets the originals of the short sentences, always the same editions:
# stories/getsentences.sh <folder>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$1/sounds"
cd "$1"

copy() { # name, address, commit, then the files that are needed
  git init --quiet "$1"
  git -C "$1" remote add origin "https://github.com/$2"
  git -C "$1" sparse-checkout set --no-cone "${@:4}"
  git -C "$1" fetch --quiet --depth 1 --filter=blob:none origin "$3"
  git -C "$1" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
}

# The text of the modules, as the university published it.
copy tufs omwn/tufs 9f024ae108c4f9d9de785522ac3b8e436640f9af '/tufsdata/vmod_*.sql'
# The English of the Japanese sentences.
copy TALPCo matbahasa/TALPCo eb4746249830e2c0a8b192a464a74616da3e0453 /eng/data_eng-US.txt

# The recordings, about 300 MB.
while read -r sum file; do
  curl --fail --location --silent --show-error --retry 5 --retry-all-errors \
    -o "$file" "https://www.coelang.tufs.ac.jp/mt/vmod/$file"
  echo "$sum  $file" | sha256sum --check --quiet
  name="${file#vmod_}"
  unzip -q "$file" -d "sounds/${name%_mp3.zip}"
  rm "$file"
done < "$here/recordings.sha256"
