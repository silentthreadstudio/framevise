#!/bin/sh
# Puts what all scenes share into every scene, because a page may load only what lies beside it.
#   sh share.sh          the finished film
#   sh share.sh plain    the animatic: the same pages and movement in plain paint
# Run it again after each change in shared/, plain/ or looks/*/look/. Never edit the copies.
set -e
cd "$(dirname "$0")"
for scene in beats/*/; do
  cp -R shared/. "$scene"
  if [ "$1" = plain ]; then cp plain/look/* "$scene/look/"; fi
done
# Two looks for one moment: the scene `rose` as it is, and the same scene with another look/.
for look in night thread; do
  mkdir -p "looks/$look/look"
  cp beats/rose/*.html beats/rose/*.js beats/rose/beat.json "looks/$look/"
done
cp shared/look/* looks/night/look/
