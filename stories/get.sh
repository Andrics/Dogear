#!/usr/bin/env bash
# Gets the originals of the stories, always the same editions: stories/get.sh <folder>
set -euo pipefail
mkdir -p "$1"
cd "$1"

get() { # repository, commit, then the files that are needed
  git init --quiet "$1"
  git -C "$1" remote add origin "https://github.com/global-asp/$1"
  git -C "$1" sparse-checkout set --no-cone "${@:3}"
  git -C "$1" fetch --quiet --depth 1 --filter=blob:none origin "$2"
  git -C "$1" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
  echo "$2" > "$1/commit"
}

get global-asp 37aa41c3bf929b09adaebbefb763d8c6770ff2bf '/*.md' '/*/*.md'
get asp-source b5c3d5b2266ad936e5f20fa878e839b32b02b4ba '/en/' '/fr/' '/pt/'
get asp-imagebank a56e6dbe7aeeb8ea3e53d9941664416e2e7356ad '/README.md' '/medium/*/01.jpg'
get gsn-imagebank 0df409752c86adc92685816e19e6085c4e4496f1 '/README.md' '/*/01.jpg'
