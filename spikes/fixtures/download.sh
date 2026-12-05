#!/usr/bin/env bash
# Downloads the models and the real footage the Milestone 0 spikes use, and checks each against
# a pinned SHA-256. Everything lands in spikes/.fixtures/ (gitignored).
#
#   rvm_mobilenetv3_fp32.onnx  Robust Video Matting, MobileNetV3, fp32 (GPL-3.0, see
#                              docs/spikes/matting.md)
#   modnet.onnx                MODNet portrait matting, ONNX export (Apache-2.0)
#   ggml-base.en.bin           whisper.cpp base.en model (MIT)
#   tos-hair-{1,2,3}.mp4       540×960 crops of "Tears of Steel" (CC-BY 3.0, Blender Foundation,
#                              mango.blender.org) used to judge matting on real hair
#
# Usage: spikes/fixtures/download.sh [--no-film]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
dest="$here/../.fixtures"
mkdir -p "$dest/downloads"
cd "$dest/downloads"

fetch() { # url file sha256
  if [[ -f "$2" ]] && echo "$3  $2" | shasum -a 256 -c --status; then
    echo "ok        $2"
    return
  fi
  echo "fetching  $2"
  curl -fL --retry 3 -A "vyera-spikes" -o "$2.part" "$1"
  echo "$3  $2.part" | shasum -a 256 -c --status || { echo "checksum mismatch for $2" >&2; exit 1; }
  mv "$2.part" "$2"
}

fetch https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx \
  rvm_mobilenetv3_fp32.onnx 88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828
fetch https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin \
  ggml-base.en.bin a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002
fetch https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx \
  modnet.onnx 07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9

[[ "${1:-}" == "--no-film" ]] && exit 0

# The 1080p VP9 transcode on Wikimedia Commons (~370 MB). Only three short shots are kept.
film=tears_of_steel_1080p.vp9.webm
if [[ ! -f "$film" ]]; then
  echo "fetching  $film (~370 MB)"
  curl -fL --retry 3 -A "vyera-spikes" -o "$film.part" \
    "https://upload.wikimedia.org/wikipedia/commons/transcoded/c/cb/Tears_of_Steel_1080p.webm/Tears_of_Steel_1080p.webm.1080p.vp9.webm"
  mv "$film.part" "$film"
fi

cut() { # name start duration crop-x
  ffmpeg -v error -y -ss "$2" -i "$film" -t "$3" \
    -vf "crop=450:800:$4:0,scale=540:960:flags=lanczos,fps=24" -an \
    -c:v libx264 -crf 10 -preset slow "$dest/$1.mp4"
  echo "wrote     $1.mp4"
}
cut tos-hair-1 315.5 4.4 465   # frontal close-up, dark hair against foliage
cut tos-hair-2 312.6 2.5 315   # profile, hair against soft background
cut tos-hair-3 25.1 5.9 1020   # full figure, ponytail and loose strands, busy background
