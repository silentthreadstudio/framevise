#!/bin/sh
# Installs Framevise on a Mac with an Apple chip, or brings it up to date:
#
#   curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh
#
# What it does, in this order:
#   1. looks whether this Mac can run it
#   2. fetches the app and the list of sums from one release, and compares them
#   3. puts Framevise.app into Applications (your own, when you may not write to the Mac's)
#   4. links the command, ~/.local/bin/framevise, to the program in the app
#   5. opens the app
#
# It asks for no password and changes no setting. When something is wrong before step 3 is done, your
# Mac is as it was. Apple has not checked the app; the sum shows that it is the file of that release.
# To remove all of it later: framevise uninstall --everything
#
# For other places than the usual ones, set these before `sh`:
#   FRAMEVISE_RELEASE  the address that holds the release's files
#   FRAMEVISE_APPS     the folder for the app
#   FRAMEVISE_BIN      the folder for the command
#   FRAMEVISE_OPEN=no  do not open the app at the end

set -eu

release="${FRAMEVISE_RELEASE:-https://github.com/silentthreadstudio/framevise/releases/latest/download}"
bin="${FRAMEVISE_BIN:-$HOME/.local/bin}"
inside="Contents/Resources/framevise/bin/framevise"
apps="" app="" fetched="" stage=""

say() { printf '%s\n' "$*"; }
stop() { printf '%s\n' "$*" >&2; exit 1; }

check_mac() {
  [ "$(uname -s)" = Darwin ] || stop "Framevise runs on a Mac. Nothing was changed."
  # `uname -m` says Intel in a terminal that runs under Rosetta; this asks the chip.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ] ||
    stop "Framevise needs a Mac with an Apple chip (M1 or later). Nothing was changed."
  system="$(sw_vers -productVersion)"
  [ "${system%%.*}" -ge 13 ] ||
    stop "Framevise needs macOS 13 or later, and this Mac has $system. Nothing was changed."
  [ "$(id -u)" -ne 0 ] || stop "Run it without sudo: it needs no password. Nothing was changed."
}

# Where the app is already, else the Mac's Applications, else your own.
choose_folder() {
  if [ -n "${FRAMEVISE_APPS:-}" ]; then
    apps="$FRAMEVISE_APPS"
  else
    for apps in /Applications "$HOME/Applications"; do
      if [ -d "$apps/Framevise.app" ] && [ -w "$apps" ]; then break; fi
      apps=""
    done
    if [ -z "$apps" ]; then
      if [ -w /Applications ]; then apps=/Applications; else apps="$HOME/Applications"; fi
    fi
  fi
  app="$apps/Framevise.app"
}

check_closed() {
  if ps -axww -o comm= | grep -qF "$app/Contents/MacOS/"; then
    stop "Framevise is open. Quit it, then run this again. Nothing was changed."
  fi
}

# fetch <file of the release> <where to>
fetch() {
  case "$release" in
    http://127.0.0.1:* | http://localhost:*) only='=http' ;; # a test on this Mac
    *) only='=https' ;;
  esac
  if [ -t 2 ] && [ "$1" != SHA256SUMS ]; then how=--progress-bar; else how=-sS; fi
  curl -fL "$how" --proto "$only" --proto-redir "$only" -o "$2" "$release/$1" ||
    stop "$1 could not be fetched from $release. Nothing was changed."
}

# Fetches the app that the release's list names, and unpacks it only when its sum is the one there.
fetch_app() {
  fetched="$(mktemp -d)"
  fetch SHA256SUMS "$fetched/SHA256SUMS"
  line="$(grep -E '^[0-9a-f]{64}  Framevise-[0-9A-Za-z.-]+-arm64-mac\.zip$' "$fetched/SHA256SUMS" || true)"
  zip="${line#*  }"
  if [ -z "$line" ] || [ "$(printf '%s\n' "$line" | wc -l)" -ne 1 ]; then
    stop "The list of sums at $release names no app. Nothing was changed."
  fi
  say "Fetching $zip"
  fetch "$zip" "$fetched/app.zip"
  sum="$(shasum -a 256 "$fetched/app.zip")"
  [ "${sum%% *}" = "${line%% *}" ] ||
    stop "The download is not the file of the release: its sum is another one. Nothing was changed."

  # Beside its place, so that putting it there is one step and never half done.
  mkdir -p "$apps"
  stage="$(mktemp -d "$apps/.framevise-install.XXXXXX")"
  ditto -xk "$fetched/app.zip" "$stage/new" ||
    stop "The app could not be unpacked. Is the disk full? Nothing was changed."
  codesign --verify --deep --strict "$stage/new/Framevise.app" 2>/dev/null ||
    stop "The app in the download is not whole. Nothing was changed."
  [ -x "$stage/new/Framevise.app/$inside" ] ||
    stop "The app in the download holds no program. Nothing was changed."
}

place_app() {
  check_closed
  if [ -e "$app" ] || [ -L "$app" ]; then
    mv "$app" "$stage/old" ||
      stop "Your Mac did not let the terminal replace $app. Drag it to the Trash, then run this again."
  fi
  mv "$stage/new/Framevise.app" "$app" || stop "The app could not be put into $apps."
}

# Runs at every end. An app that was moved aside goes back when no other took its place.
clean_up() {
  if [ -n "$stage" ] && [ -e "$stage/old" ] && [ ! -e "$app" ]; then
    if ! mv "$stage/old" "$app"; then
      say "The Framevise you had is in $stage/old. Move it back to $app." >&2
      stage=""
    fi
  fi
  if [ -n "$stage" ]; then rm -rf "$stage"; fi
  if [ -n "$fetched" ]; then rm -rf "$fetched"; fi
}

link_command() {
  link="$bin/framevise"
  if [ -e "$link" ] || [ -L "$link" ]; then
    case "$(readlink "$link" || true)" in
      */Framevise.app/"$inside") ;; # an earlier one of ours
      *)
        say "- $link is another program, and was left alone. This Framevise's command is"
        say "  $app/$inside"
        return
        ;;
    esac
  fi
  if ! { mkdir -p "$bin" && ln -sfn "$app/$inside" "$link"; }; then
    say "- The command could not be linked in $bin. It is $app/$inside"
    return
  fi
  say "- The command is $link"
  case ":$PATH:" in
    *":$bin:"*) ;;
    *)
      case "${SHELL:-}" in */bash) profile=.bash_profile ;; *) profile=.zprofile ;; esac
      say "  Your terminal does not look there yet. This line adds it, for every new terminal:"
      say "  echo 'export PATH=\"$bin:\$PATH\"' >> ~/$profile"
      ;;
  esac
}

main() {
  check_mac
  choose_folder
  check_closed
  trap clean_up EXIT
  trap 'exit 130' INT TERM HUP
  had=""
  if [ -d "$app" ]; then had="$(version 2>/dev/null || true)"; fi
  fetch_app
  place_app
  now="$(version)"
  if [ "$had" = "$now" ]; then
    say "Framevise $now was there, and is installed anew."
  elif [ -n "$had" ]; then
    say "Framevise was $had and is $now now."
  else
    say "Framevise $now is installed."
  fi
  say "- The app is $app"
  link_command
  if [ "${FRAMEVISE_OPEN:-yes}" != no ]; then
    say "It opens now, and shows what else a film needs."
    open "$app" || say "It did not open by itself: open it from $apps."
  fi
}

version() { plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist"; }

# Last, so that a script that arrived only in part does nothing.
main
