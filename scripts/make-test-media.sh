#!/bin/bash
# Test media for scripts/e2e.mjs (needs ffmpeg; the speech clip uses macOS `say`).
set -e
cd "$(dirname "$0")/.." && mkdir -p test-output && cd test-output
# 10 s test pattern with a 440 Hz tone, silent from 3–5 s and 8–10 s.
ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=10" \
  -f lavfi -i "aevalsrc='if(between(t\,3\,5)+between(t\,8\,10)\,0\,0.4*sin(2*PI*440*t))':s=48000:d=10" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest tone.mp4
# ~11 s vertical clip with speech and two pauses.
say -v Samantha -o speech.aiff "Bad advice that works in production. [[slnc 1800]] Um, ship it on Friday. [[slnc 1500]] Then go home and turn off your phone."
ffmpeg -loglevel error -y -f lavfi -i "color=c=0x1f416e:size=720x1280:rate=30" -i speech.aiff \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 -shortest speech.mp4
echo "test-output/tone.mp4 and test-output/speech.mp4 ready"
