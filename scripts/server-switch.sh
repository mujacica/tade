#!/bin/sh
#
# The switch (Tade Server design §10.5): a machine's personal Tade becomes the
# Tade Server installed beside it — and the one command that takes it back.
#
#   sudo sh server-switch.sh --go   [--user tade] [--dry-run]
#   sudo sh server-switch.sh --back [--user tade] [--dry-run]
#
# The rules of `scripts/server-install.sh` hold here too, and
# `test/server-switch.test.ts` holds them: every command is printed before it
# runs and nothing runs that was not printed; `--dry-run` prints the whole plan
# and changes nothing; it never prompts; every refusal comes before the first
# change; nothing happens before the last line.
#
# **--go** does the design's steps 3, 4 and 6, once the drain (step 1) is done
# and the rehearsal (step 2) is clean:
#
#   1. refuses while the old Tade still has agents in its tmux, or while
#      anything a switch leaves behind is already there;
#   2. stops and disables today's Tade (`tade.service`, a user unit);
#   3. has the old home's own user hand over a copy of what moves
#      (`tade server handover`: no account's sign-in, no other machine's
#      journal; a git bundle of each project's checkout);
#   4. stops the server and keeps its home as it is, as
#      `/var/lib/tade-server.before-migrate`;
#   5. imports, as the server's user: `tade server migrate --dry-run`, then the
#      import itself;
#   6. renames the old home `.tade.before-server` — **never deletes it**;
#   7. starts the server again, and writes in its install record that it is
#      no longer beside another Tade.
#
# What is left is the person's, and it says so: the names and the apps (step
# 5) and linking the laptop (step 7).
#
# **--back is the one command back**, from a finished switch or one that
# stopped part-way: whatever of the above was done is undone, and nothing is
# deleted. The server goes back to its home from before the import (the
# imported one kept beside it, named), the old home gets its name back, today's
# Tade is enabled and started, and the server runs beside it again.

set -eu

USER_NAME='tade-server'
OPT='/opt/tade-server'
# What the machine is read from: `/` here, a folder of its own in a test.
R="${TADE_SERVER_ROOT:-}"

say() { printf '%s\n' "$*"; }
die() { printf 'tade server switch: %s\n' "$*" >&2; exit 1; }

# Every change goes through here: printed, then run — or only printed.
run() {
  say "+ $*"
  [ -n "$dry" ] || "$@"
}

usage() {
  say 'Switch this machine from its personal Tade to the Tade Server installed beside it, or back.'
  say ''
  say '  --go          stop today'"'"'s Tade, hand its home over, import it into the server, and run the server alone'
  say '  --back        undo whatever of a switch was done: today'"'"'s Tade back as it was, the server beside it again'
  say '  --user NAME   whose Tade it is (default: tade)'
  say '  --dry-run     print the plan and change nothing'
}

home_of() {
  line="$(getent passwd "$1" 2>/dev/null || true)"
  if [ -n "$line" ]; then printf '%s' "$line" | cut -d: -f6; else printf '/home/%s' "$1"; fi
}

# The old Tade's agents, as its tmux has them: nothing, once drained.
lanes_running() {
  [ -z "$R" ] || return 1
  runuser -u "$old_user" -- tmux -L tade list-sessions 2>/dev/null | sed -n '1,20p' | grep . || return 1
}

paths() {
  old_home="$R$(home_of "$old_user")/.tade"
  before="$old_home.before-server"
  server_home="$R/var/lib/tade-server"
  backup="$server_home.before-migrate"
  import="$R/var/lib/tade-server-import"
  record="$R/etc/tade-server/install.env"
  tade="$OPT/node/bin/tade"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
}

as_root() {
  [ -n "$dry" ] || [ "$(id -u)" = 0 ] || die 'it runs as root, to act as two users: sudo sh server-switch.sh …'
}

go() {
  # Every refusal first.
  [ -f "$record" ] || die "no Tade Server is installed here ($record): install it beside this Tade first."
  grep -qx 'TADE_SERVER_BESIDE=yes' "$record" ||
    die "$record does not say the server is beside another Tade, so there is nothing to switch from."
  [ -d "$old_home" ] || die "there is no Tade home at $old_home."
  [ ! -e "$before" ] || die "$before is there already: this machine has switched. --back takes it back."
  [ ! -e "$backup" ] || die "$backup is there already: a switch began here. --back takes it back first."
  if [ -e "$import" ] && [ -n "$(ls -A "$import" 2>/dev/null)" ]; then
    die "$import has something in it already: move it aside, or --back first."
  fi
  if running="$(lanes_running)"; then
    die "$old_user's Tade still has agents in its tmux — drain first (design §10.5, step 1): finish or park them. Still there: $running"
  fi
  as_root

  say "Switching from $old_user's Tade ($old_home) to the Tade Server in $server_home."
  say '1. Today'"'"'s Tade stops.'
  run systemctl --user -M "$old_user@" disable --now tade.service
  say '2. Its own user hands over a copy of what moves.'
  run install -d -o "$old_user" -m 0700 "$import"
  run runuser -u "$old_user" -- env HOME="$(home_of "$old_user")" "$tade" server handover --from "$old_home" --to "$import"
  run chown -R "$USER_NAME:$USER_NAME" "$import"
  say '3. The server stops, and its home is kept as it is.'
  run systemctl --user -M "$USER_NAME@" stop tade-node tade-server
  run cp -a "$server_home" "$backup"
  say '4. The import, as the server'"'"'s user: the plan, then the import.'
  run runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server "$tade" server migrate --from "$import/home" --home "$server_home" --dry-run
  run runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server "$tade" server migrate --from "$import/home" --home "$server_home"
  say '5. The old home keeps everything, under another name.'
  run mv "$old_home" "$before"
  say '6. The server runs alone.'
  run cp -p "$record" "$record.before-switch"
  run sed -i 's/^TADE_SERVER_BESIDE=yes$/TADE_SERVER_BESIDE=no/' "$record"
  run sh -c "printf 'TADE_SERVER_SWITCHED=%s\\n' $stamp >>'$record'"
  run systemctl --user -M "$USER_NAME@" start tade-server tade-node
  say ''
  say 'Switched. What is left is yours (design §10.5, steps 5 and 7):'
  say '  - the names and the apps: point tade.<domain> at the server, or keep next.; make the dev Slack, GitHub and Linear apps the only ones'
  say '  - a passkey is held to the name it was made at, so moving the name means making the owner'"'"'s passkey again there'
  say '  - on the laptop: tade server link https://<the server>; tade machines unpair <this machine>'
  say "Nothing was deleted: $before, $backup and $import stay until you remove them."
  say "The way back is one command: sudo sh $0 --back"
}

back() {
  [ -e "$before" ] || [ -e "$backup" ] || [ -e "$record.before-switch" ] ||
    die "there is nothing to go back from: neither $before nor $backup is here."
  as_root
  say "Going back to $old_user's Tade; the server stays installed, beside it."
  say '1. The server stops.'
  run systemctl --user -M "$USER_NAME@" stop tade-node tade-server
  if [ -e "$backup" ]; then
    say '2. The server'"'"'s home goes back to how it was before the import; the imported one is kept beside it.'
    run mv "$server_home" "$server_home.migrated-$stamp"
    run mv "$backup" "$server_home"
  else
    say "2. The server's home was never kept aside ($backup is not here), so it is left as it is."
  fi
  if [ -e "$before" ]; then
    say '3. The old home gets its name back.'
    if [ -e "$old_home" ]; then
      say "   Something made $old_home since; it is kept, as $old_home.after-server-$stamp."
      run mv "$old_home" "$old_home.after-server-$stamp"
    fi
    run mv "$before" "$old_home"
  else
    say "3. $old_home was never renamed, so it is left as it is."
  fi
  if [ -e "$record.before-switch" ]; then
    say '4. The install record says the server is beside another Tade again.'
    run mv "$record.before-switch" "$record"
  fi
  say '5. Today'"'"'s Tade starts, and the server runs beside it again.'
  run systemctl --user -M "$old_user@" enable --now tade.service
  run systemctl --user -M "$USER_NAME@" start tade-server tade-node
  say ''
  say "Back. Nothing was deleted: $import and any $server_home.migrated-* stay until you remove them."
  say 'Names and apps you moved by hand go back by hand: tade.<domain> to today'"'"'s Tade, the old apps where they were.'
}

main() {
  mode=''
  dry=''
  old_user='tade'
  while [ $# -gt 0 ]; do
    case "$1" in
      --go) mode=go ;;
      --back) mode=back ;;
      --user)
        [ $# -ge 2 ] || die '--user needs a name'
        old_user="$2"
        shift
        ;;
      --dry-run) dry=yes ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "$1 is not something this script takes (--help)" ;;
    esac
    shift
  done
  [ -n "$mode" ] || {
    usage
    die 'say --go or --back.'
  }
  paths
  [ -z "$dry" ] || say '(a dry run: nothing below is done)'
  if [ "$mode" = go ]; then go; else back; fi
}

main "$@"
