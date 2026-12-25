#!/bin/sh
# Puts what all scenes share into every scene, because a page may load only what lies beside it.
#   sh share.sh          the finished film
#   sh share.sh plain    the animatic: the same pages and movement in plain paint
#   sh share.sh into <film folder>    first of all: copies this film into a new, empty one, without
#                                     critique/ (it judges this film) and idea.md (yours is yours)
# Run it again after each change in shared/ or plain/. Never edit the copies in beats/.
# After the pick: copy looks/<pick>/look/ over shared/look/, then run it.
set -e
stop() { echo "$1" >&2; exit 1; }
if [ "$1" = into ]; then
  if [ ! -f "$2/film.json" ]; then stop "no film in \"$2\": run framevise new first"; fi
  to=$(cd -- "$2" && pwd)
  if grep -q '[^[:space:]]' "$to/idea.md" 2>/dev/null; then
    stop "$to has an idea already (idea.md), and this would write over its files: copy into a new film"
  fi
  cd "$(dirname "$0")"
  for one in *; do
    case $one in critique | idea.md | film.json) continue ;; esac
    if [ -e "$to/$one" ]; then stop "$to has its own $one already: copy into a new film"; fi
  done
  for one in *; do
    case $one in critique | idea.md) ;; *) cp -R "$one" "$to/" ;; esac
  done
  exit
fi
cd "$(dirname "$0")"
for scene in beats/*/; do
  cp -R shared/. "$scene"
  if [ "$1" = plain ]; then cp plain/look/* "$scene/look/"; fi
done
# The looks to choose from: one scene as it is, each time with another look/. The first is the look
# this film began with. A look that is there is never written over: after the pick it is the only copy.
if [ ! -d looks/thinlight ]; then
  mkdir -p looks/thinlight/look
  cp shared/look/* looks/thinlight/look/
fi
scene=$(sed -n 's/.*"beat": *"\([^"]*\)".*/\1/p' styleframes/plan.json | head -n 1)
if [ -f "beats/$scene/move.js" ]; then
  for look in looks/*/; do
    cp beats/"$scene"/*.html beats/"$scene"/*.js beats/"$scene"/beat.json "$look"
  done
fi
