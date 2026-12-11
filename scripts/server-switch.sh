#!/bin/sh
#
# The switch (Tade Server design §10.5): a machine's personal Tade becomes the
# Tade Server installed beside it — and the one command that takes it back.
#
#   sudo sh server-switch.sh --go   [--user tade] [--finishes TASK] [--origin URL] [--dry-run]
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
#      import itself. `--finishes TASK` names the switch's own task, which the
#      import carries as finished, so whatever waits on it starts on the
#      server (carried parked, the way any started task is, it would wait for
#      ever);
#   6. renames the old home `.tade.before-server` — **never deletes it**;
#   7. starts the server again, and writes in its install record that it is
#      no longer beside another Tade.
#
# **--origin https://NAME moves the server to the old Tade's name** in the
# same breath, because the switch is the moment that name is free: Caddy's
# site for NAME — the old Tade's away view — becomes a copy of the server's
# own site, the server's old name keeps serving it too (the apps' webhooks
# go there until they are repointed), the unit and the install record take
# the new origin, and once the server is up it is asked for the owner's
# one-time link (`tade server owner-link`), because a passkey is held to the
# name it was made at. Caddy checks the file it will be given before the
# switch changes anything. A reinstall cannot do this afterwards: the old
# Tade's unit is still there, and `--caddy` leaves a name Caddy serves alone.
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
  say '  --finishes TASK  the switch'"'"'s own task, project/name: the import finishes it, so what waits on it starts on the server'
  say '  --origin URL  move the server to this https name, the old Tade'"'"'s in Caddy: its site, the unit and the record, then the owner'"'"'s passkey link'
  say '  --dry-run     print the plan and change nothing'
}

home_of() {
  line="$(getent passwd "$1" 2>/dev/null || true)"
  if [ -n "$line" ]; then printf '%s' "$line" | cut -d: -f6; else printf '/home/%s' "$1"; fi
}

ask_tmux() {
  if [ "$(id -un)" = "$old_user" ]; then
    tmux -L tade list-panes -a -F '#{@tade-lane} #{pane_dead}' 2>&1
  else
    runuser -u "$old_user" -- tmux -L tade list-panes -a -F '#{@tade-lane} #{pane_dead}' 2>&1
  fi
}

# The old Tade's agents that are still alive, as its tmux has them: a pane
# whose lane (`@tade-lane`, set by the tmux driver) is an agent's, `…/agent`,
# and whose program has not exited. Lanes, not sessions: the session and the
# window that keeps it (`makeSession`) outlive every lane, so a drained machine
# still has a session. Prints them and answers 0; 1 for none, and no tmux
# server is none; 2 when it could not ask — only root or the old user can — which
# is never read as none. Under TADE_SERVER_ROOT the machine's tmux is the file
# `tmux-panes` there, in the same format.
agents_running() {
  if [ -n "$R" ]; then
    panes="$(cat "$R/tmux-panes" 2>/dev/null || true)"
  elif [ "$(id -un)" != "$old_user" ] && [ "$(id -u)" != 0 ]; then
    return 2
  elif ! panes="$(ask_tmux)"; then
    case "$panes" in
      *'no server running'* | *'error connecting to'*) return 1 ;;
      *) return 2 ;;
    esac
  fi
  found="$(printf '%s\n' "$panes" | awk '$2 == "0" && $1 ~ /\/agent$/ { print $1 }' | sort -u | sed -n '1,20p' | paste -sd ' ' -)"
  [ -n "$found" ] || return 1
  printf '%s' "$found"
}

# A top-level site in Caddy's file, from its `NAME {` line to the brace that
# closes it; nothing for a name it has no site for.
site_of() {
  awk -v name="$1" '
    !inside && NF == 2 && $1 == name && $2 == "{" { inside = 1; depth = 0 }
    inside { print; depth += gsub(/[{]/, "{") - gsub(/[}]/, "}"); if (depth == 0) exit }
  ' "$2"
}

# Caddy's file with the site for NAME replaced by SITE, or SITE added at the
# end where it had none; every other site as it was.
with_site() {
  SITE="$3" awk -v name="$1" '
    skip { depth += gsub(/[{]/, "{") - gsub(/[}]/, "}"); if (depth == 0) skip = 0; next }
    !put && NF == 2 && $1 == name && $2 == "{" { print ENVIRON["SITE"]; put = 1; skip = 1; depth = 1; next }
    { print }
    END { if (!put) printf "\n%s\n", ENVIRON["SITE"] }
  ' "$2"
}

# The name in an https origin: nothing before it and nothing after it.
name_of() {
  case "$1" in https://*) ;; *) return 1 ;; esac
  n="${1#https://}"
  case "$n" in '' | */* | *:* | *[!A-Za-z0-9.-]*) return 1 ;; esac
  printf '%s' "$n"
}

# Everything a move to --origin needs, read and checked before anything
# changes: the old origin from the record, the server's own site in Caddy's
# file, and the file it becomes, which Caddy itself must accept.
plan_origin() {
  new_name="$(name_of "$origin")" || die "--origin is https://<name>, with nothing after the name: not $origin"
  was_origin="$(sed -n 's/^TADE_SERVER_ORIGIN=//p' "$record" | head -n 1)"
  was_name="$(name_of "$was_origin")" ||
    die "$record names no https origin for the server (${was_origin:-none}), so there is no site of its own to copy to $new_name."
  [ "$was_name" != "$new_name" ] || die "the server is at $origin already."
  [ -f "$caddyfile" ] || die "--origin moves a name Caddy serves, and there is no $caddyfile."
  [ ! -e "$caddyfile.before-switch" ] || die "$caddyfile.before-switch is there already: a switch began here. --back takes it back first."
  own="$(site_of "$was_name" "$caddyfile")"
  [ -n "$own" ] || die "Caddy has no site for $was_name, the server's name now, so there is nothing to copy to $new_name: move it by hand."
  site="$(printf '%s\n' "$own" | sed "1s/.*/$new_name {/")"
  caddy_after="$(with_site "$new_name" "$caddyfile" "$site")"
  if [ -n "$R" ]; then
    say "(Caddy's check of the file is not asked under TADE_SERVER_ROOT.)"
  elif ! printf '%s\n' "$caddy_after" | caddy validate --adapter caddyfile --config /dev/stdin >/dev/null 2>&1; then
    die "Caddy would refuse its file with $new_name moved to the server, so nothing was changed: the site would be $site"
  fi
  unit="$server_home/.config/systemd/user/tade-server.service"
  # The unit is the one place the server reads its origin from: one that does
  # not name the old origin would be rewritten to nothing, and the server
  # would start at the old name without a word.
  if [ -r "$unit" ]; then
    grep -qF -- "$was_origin" "$unit" || die "$unit does not name $was_origin, so its origin cannot be moved: install again at $origin instead."
  else
    [ -n "$dry" ] || die "could not read $unit, so its origin cannot be moved and nothing was changed."
    say "($unit could not be read here, so whether it names $was_origin was not asked; --go asks before it changes anything.)"
  fi
}

paths() {
  old_home="$R$(home_of "$old_user")/.tade"
  before="$old_home.before-server"
  server_home="$R/var/lib/tade-server"
  backup="$server_home.before-migrate"
  import="$R/var/lib/tade-server-import"
  record="$R/etc/tade-server/install.env"
  caddyfile="$R/etc/caddy/Caddyfile"
  device="$R/var/lib/tade-node/master/device.json"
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
  [ -z "$origin" ] || plan_origin
  looked=0
  running="$(agents_running)" || looked=$?
  case "$looked" in
    0) die "$old_user's Tade still has agents running in its tmux — drain first (design §10.5, step 1): finish or park them. Still there: $running" ;;
    2)
      [ -n "$dry" ] || die "could not ask $old_user's tmux whether its agents have all stopped, so nothing was changed."
      say "(Whether $old_user's agents have all stopped is asked as root or as $old_user, so it was not asked here; --go asks before it changes anything.)"
      ;;
  esac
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
  run runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server "$tade" server migrate --from "$import/home" --home "$server_home" ${finishes:+--finishes "$finishes"} --dry-run
  run runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server "$tade" server migrate --from "$import/home" --home "$server_home" ${finishes:+--finishes "$finishes"}
  say '5. The old home keeps everything, under another name.'
  run mv "$old_home" "$before"
  say '6. The server runs alone.'
  run cp -p "$record" "$record.before-switch"
  run sed -i 's/^TADE_SERVER_BESIDE=yes$/TADE_SERVER_BESIDE=no/' "$record"
  run sh -c "printf 'TADE_SERVER_SWITCHED=%s\\n' $stamp >>'$record'"
  if [ -n "$origin" ]; then
    say "7. The server moves to $new_name, the old Tade's name; $was_name serves it too, until the apps are repointed."
    run cp -p "$caddyfile" "$caddyfile.before-switch"
    say "+ write $caddyfile: the site for $new_name is now the server's:"
    say "$site"
    [ -n "$dry" ] || printf '%s\n' "$caddy_after" >"$caddyfile"
    run systemctl reload caddy
    run sed -i "s#$(printf '%s' "$was_origin" | sed 's/[.]/\\./g')#$origin#g" "$unit"
    run sed -i "s#^TADE_SERVER_ORIGIN=.*#TADE_SERVER_ORIGIN=$origin#" "$record"
    resign_node
    run systemctl --user -M "$USER_NAME@" daemon-reload
  fi
  run systemctl --user -M "$USER_NAME@" start tade-server tade-node
  [ -z "$origin" ] || owner_link
  say ''
  say 'Switched. What is left is yours (design §10.5, steps 5 and 7):'
  if [ -n "$origin" ]; then
    say "  - your passkey at $new_name, from the link above; the apps' webhook and redirect URLs moved to $origin, then $was_name out of Caddy's file"
    say '  - make the dev Slack, GitHub and Linear apps the only ones'
  else
    say '  - the names and the apps: point tade.<domain> at the server, or keep next.; make the dev Slack, GitHub and Linear apps the only ones'
    say '  - a passkey is held to the name it was made at, so moving the name means making the owner'"'"'s passkey again there'
  fi
  say "  - on the laptop: tade server link ${origin:-https://<the server>}, and delete remotes: from its config.yaml (read no more, and said so)"
  say "Nothing was deleted: $before, $backup and $import stay until you remove them."
  say "The way back is one command: sudo sh $0 --back"
}

# The node beside the server signs its proofs for the origin its server
# checks them against (`device.json`'s `origin`), which is the name the server
# moves from: left as it was, every one of its sessions is refused
# (bad_signature), no node is ever linked again, and no agent starts — ipax
# after its switch on 2026-12-11 (TADE-16). So one that signs for the old name
# signs for the new one, as installing again does (`server-install.sh`'s
# `start`), and its file from before is kept for --back. Signing for anything
# else, it is left as it is and that is said.
resign_node() {
  [ -e "$device" ] || return 0
  say "   The node signs for $was_origin; it signs for $origin now, the origin its server checks."
  run cp -p "$device" "$device.before-switch"
  resign='const fs = require("fs"); const [file, was, now] = process.argv.slice(1); const d = JSON.parse(fs.readFileSync(file, "utf8")); if (d.origin !== was) { console.log("The node signs for " + (d.origin ?? d.url) + " and not " + was + ", so it is left as it is."); process.exit(0) } d.origin = now; fs.writeFileSync(file + ".tmp", JSON.stringify(d, null, 2) + "\n", { mode: 0o600 }); fs.renameSync(file + ".tmp", file); console.log("The node signs for " + now + " now, the origin its server checks.")'
  run runuser -u "$USER_NAME" -- "$OPT/node/bin/node" -e "$resign" /var/lib/tade-node/master/device.json "$was_origin" "$origin"
}

# The owner's passkey at the name the server moved to: asked of the running
# server over its socket, as its own user, once it is up — as the install
# asks it when an origin moves.
owner_link() {
  say "8. The owner's passkey is held to $was_name: a one-time link makes one at $new_name."
  say "+ runuser -u $USER_NAME -- $tade server owner-link --home /var/lib/tade-server"
  [ -z "$dry" ] || return 0
  tries=0
  until said="$(runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server PATH="$OPT/node/bin:/usr/local/bin:/usr/bin:/bin" \
    "$tade" server owner-link --home /var/lib/tade-server 2>&1)"; do
    tries=$((tries + 1))
    if [ "$tries" -ge 30 ]; then
      say "It gave no owner link within half a minute ($said). Once it is up, on this machine:"
      say "  sudo -u $USER_NAME $tade server owner-link --home /var/lib/tade-server"
      return 0
    fi
    sleep 1
  done
  say "$said"
}

back() {
  [ -e "$before" ] || [ -e "$backup" ] || [ -e "$record.before-switch" ] || [ -e "$caddyfile.before-switch" ] || [ -e "$device.before-switch" ] ||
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
  if [ -e "$caddyfile.before-switch" ]; then
    say "4a. Caddy's file goes back to how it was: the old Tade's name is its away view again."
    run mv "$caddyfile.before-switch" "$caddyfile"
    run systemctl reload caddy
    run systemctl --user -M "$USER_NAME@" daemon-reload
  fi
  if [ -e "$device.before-switch" ]; then
    say '4b. The node signs for the name it signed for before the switch again.'
    run mv "$device.before-switch" "$device"
  fi
  say '5. Today'"'"'s Tade starts, and the server runs beside it again.'
  run systemctl --user -M "$old_user@" enable --now tade.service
  run systemctl --user -M "$USER_NAME@" start tade-server tade-node
  say ''
  say "Back. Nothing was deleted: $import and any $server_home.migrated-* stay until you remove them."
  say 'What you moved by hand goes back by hand: the apps'"'"' URLs, and a name moved outside this script. A name the switch moved is back above.'
}

main() {
  mode=''
  dry=''
  old_user='tade'
  finishes=''
  origin=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --go) mode=go ;;
      --back) mode=back ;;
      --finishes)
        [ $# -ge 2 ] || die '--finishes needs a task, project/name'
        case "$2" in
          */*) finishes="$2" ;;
          *) die "--finishes takes a task as project/name, not $2" ;;
        esac
        shift
        ;;
      --origin)
        [ $# -ge 2 ] || die '--origin needs https://<name>'
        origin="$2"
        shift
        ;;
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
