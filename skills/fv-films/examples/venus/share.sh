#!/bin/sh
# Puts what all scenes share into every scene, because a page may load only what lies beside it.
#   sh share.sh          the finished film
#   sh share.sh plain    the animatic: the same pages and movement in plain paint
#   sh share.sh into <film folder>    first of all: copies this film into yours, without critique/,
#                                     because those are the polish rounds of this film, not of yours
# Run it again after each change in shared/, plain/ or looks/*/look/. Never edit the copies.
set -e
cd "$(dirname "$0")"
if [ "$1" = into ]; then
  test -f "$2/film.json" || { echo "no film in $2: run framevise new first"; exit 1; }
  for one in *; do
    if [ "$one" != critique ]; then cp -R "$one" "$2/"; fi
  done
  exit
fi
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
