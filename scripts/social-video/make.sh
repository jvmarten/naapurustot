#!/bin/bash
# The whole video: bash scripts/social-video/make.sh <topic>. Takes a few minutes; frames run in four workers.
set -euo pipefail
cd "$(dirname "$0")"
T=${1:?topic}; OUT=../cache/social-video/$T
[ -f topics/"$T".json ]
node prepare.mjs "$T"
node sound.mjs "$T"
node render.mjs "$T" measure
rm -rf "$OUT/f"
pids=()
for w in 0 1 2 3; do node render.mjs "$T" full $w 4 & pids+=($!); done
for p in "${pids[@]}"; do wait "$p"; done
ffmpeg -v error -y -framerate 30 -i "$OUT/f/%04d.jpg" -i "$OUT/sound.wav" \
  -vf "scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p" \
  -c:v libx264 -preset medium -crf 20 -maxrate 10M -bufsize 14M \
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -c:a aac -b:a 192k -movflags +faststart "$OUT/$T.mp4"
ffprobe -v error -show_entries stream=codec_type,duration -of csv "$OUT/$T.mp4"
echo "$OUT/$T.mp4"
