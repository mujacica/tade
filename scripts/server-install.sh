#!/bin/sh
#
# What `curl -fsSL https://tade.sh/server | sudo sh -s -- --mode personal` runs
# (Tade Server design §10.1): Tade Server, installed once on a Linux machine.
#
# **The script installs things, so Tade never does** ("nothing installs
# anything" stays true of the program). The rules of `scripts/install.sh`
# hold here too, and `test/server-install.test.ts` holds them:
#
#   1. It prints every command before it runs it, and runs nothing it did not
#      print. `--dry-run` prints the whole plan and changes nothing.
#   2. It never prompts: `curl … | sh` has no terminal to answer from.
#   3. Every refusal comes before the first change — another Tade on the
#      machine, too little of it, a flag that cannot be honoured — so a
#      refused install has touched nothing.
#   4. Nothing happens until the last line (`main "$@"`), so a pipe cut off
#      halfway runs nothing at all.
#   5. Everything it fetches is pinned, and checked against a digest written
#      here: Node by sha256, gVisor's `runsc` by sha512 (its apt repository
#      only ever holds the newest build, so a pin is the dated tarball), and
#      cloudflared by sha256.
#
# **One Tade per machine.** It refuses where a Tade is already here — a home
# with `tade.lock`, a `tade` unit — except with `--beside`, which only the dev
# channel accepts and the install record keeps (§10.6): that is how ipax
# builds the server next to the Tade it runs today, until the switch.
#
# What it makes, and nothing else:
#
#   - the `tade-server` system user (no sudo, no login shell), its home
#     `/var/lib/tade-server` and its node's `/var/lib/tade-node`;
#   - Node, `tade-sh` (which carries Pi Durable, the one harness its boxes
#     run), Claude Code and Codex for the node's subscription sign-ins, and
#     pnpm, in `/opt/tade-server`;
#   - gVisor's `runsc`, and the AppArmor profile that lets that one binary make
#     user namespaces (Ubuntu restricts them; rootless gVisor needs them);
#   - the two user units, `tade-server` and `tade-node`, as `tade server unit`
#     and `tade node unit` print them, with lingering on so they run with
#     nobody signed in, in `tade-server.slice`;
#   - the node linked to the server through the server's own socket
#     (`tade node link --local`), so there is no code to approve;
#   - with `--caddy`, the site in Caddy's file for `--origin`'s name, which
#     reaches the server at a socket in `/run/tade-server` — a directory only
#     Caddy's group can open, made at every boot by a `tmpfiles.d` line — with
#     a PROXY header carrying each client's address: on loopback Caddy is
#     everybody, and the link routes' ten tries a minute were the internet's
#     to share — and Caddy's admin API moved off `localhost:2019`, where any
#     process here could replace Caddy's live config, to a socket in Caddy's
#     own home (`CADDY_ADMIN` in packages/core/src/public-listener.ts says why);
#   - with `--tunnel`, cloudflared and the unit `tade-tunnel`, running the
#     named Cloudflare tunnel the desk made for `--origin`'s name (Setup, step
#     3: it holds the owner's Cloudflare token, which never belongs on a
#     command line); with `--quick-tunnel`, the same unit running a quick
#     tunnel, whose `trycloudflare.com` name becomes the origin — for setting
#     up, because the name changes whenever cloudflared starts again, and a
#     passkey is held to the name it was made at;
#   - with `--mode team`, the server a team's once it is up, asked of it over
#     its own socket as `tade server mode team` asks (the setup wizard's Mode
#     step): users with roles, an orchestrator each, nobody but the owner on the
#     owner's subscription. Without `--mode` a server keeps the mode it has, so
#     installing again never takes a team's people off it unasked;
#   - `/etc/tade-server/install.env`, what was installed and how.
#
# **Installing again at another name moves the server**, and a passkey is held
# to the name it was made at: so where `install.env` says the server was at
# another origin, the end asks the running server for an owner link (`tade
# server owner-link`, over its own socket) and prints it — one new passkey at
# the new name, within fifteen minutes. The passkeys made before are kept.
#
# It never touches another user's home, units or files, and nothing of a Tade
# already here.
#
#   sudo sh server-install.sh --origin https://next.tade.example [--caddy | --tunnel]
#   sudo sh server-install.sh --quick-tunnel
#        [--mode personal | team] [--from tade-sh-X.tgz | --version X.Y.Z] [--beside --channel dev]
#        [--port 7480] [--dry-run]

set -eu

NODE_VERSION='22.23.5'
NODE_SHA256_X64='cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8'
NODE_SHA256_ARM64='2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09'
GVISOR_VERSION='20261130.0'
GVISOR_SHA512_X64='8f8f9763dc3dc7df0962ad1cd694d06542154f9b56bfc5d385d94efb698a55e5bef9835841840f173725c3a8f029c33d786f6902225dbd05edeb5984fa2c2a55'
# A Cloudflare tunnel, for --tunnel and --quick-tunnel: the release binary.
CLOUDFLARED_VERSION='2026.11.2'
CLOUDFLARED_SHA256_X64='56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf'
CLOUDFLARED_SHA256_ARM64='04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281'
# Pi Durable, the one harness a box runs, is `tade-sh`'s own dependency (pi's
# libraries with it), so nothing of pi's is installed beside it. What is, is
# the two programs the node signs a person in to a subscription with, each
# run in a box of its own (`CLAUDE_SIGN_IN`, `CHATGPT_SIGN_IN` in
# packages/node/src/harnesses.ts, which declares them): Claude Code's `claude
# setup-token` and Codex's `codex login --device-auth`.
CLAUDE_CODE='@anthropic-ai/claude-code@2.1.337'
CODEX='@openai/codex@0.179.0'
# pnpm, which a box's checks and its project's setup run (`pnpm install`), in
# the Node every box is given: a box sees `/usr` and this Node's folder and no
# home, so a pnpm the machine's user installed is not there. Its own copy and
# not corepack's shim, which fetches pnpm with Node's `fetch` — and that
# ignores `HTTPS_PROXY`, a box's only way out, unless told otherwise. Where a
# project pins another version (`packageManager`), pnpm fetches that itself,
# through the proxy.
PNPM='pnpm@12.14.0'

USER_NAME='tade-server'
OPT='/opt/tade-server'
# Where Caddy reaches the server with `--caddy`: the directory only it and the server can open.
CADDY_DIR='/run/tade-server'
CADDY_SOCKET="$CADDY_DIR/caddy.sock"
# Where Caddy's admin API answers once `--caddy` has moved it: `CADDY_ADMIN`.
CADDY_ADMIN='unix//var/lib/caddy/admin.sock'
# What the machine is read from: `/` here, a folder of its own in a test.
R="${TADE_SERVER_ROOT:-}"

say() { printf '%s\n' "$*"; }
die() { printf 'tade server install: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# Every change goes through here: printed, then run — or only printed.
run() {
  say "+ $*"
  [ -n "$dry" ] || "$@"
}

usage() {
  say 'Install Tade Server on this machine: the tade-server user, its server and node, and their units.'
  say ''
  say '  --origin URL        the address the desk and devices use (default: http://localhost:PORT, over ssh -L)'
  say '  --caddy             put the site for --origin in Caddy, which gets its certificate'
  say '  --tunnel            run the Cloudflare tunnel made on the desk (Setup, step 3) for --origin'
  say '  --quick-tunnel      a trycloudflare.com name with no account, to set up with: it changes when cloudflared restarts'
  say '  --from FILE.tgz     install this tade-sh tarball (default: tade-sh from npm)'
  say '  --version X.Y.Z     install this version of tade-sh from npm'
  say '  --mode personal     one owner, subscriptions allowed (a new server is personal)'
  say '  --mode team         users with roles, an orchestrator each, each on their own seat or a key'
  say '                      (without --mode, a server installed again keeps the mode it has)'
  say '  --beside            install beside a Tade already here: the dev channel only'
  say '  --channel dev       the dev channel'
  say '  --port N            where the server listens, on loopback (default 7480)'
  say '  --dry-run           print the plan and change nothing'
}

# --- what is already here --------------------------------------------------

# When the machine switched from its personal Tade to this server
# (`server-switch.sh --go`), as its install record says; nothing where it did not.
switched_at() {
  sed -n 's/^TADE_SERVER_SWITCHED=//p' "$R/etc/tade-server/install.env" 2>/dev/null | head -n 1
}

# A Tade that is not this install: a home somebody's Tade holds, or its unit.
# Not the one a switch stopped and disabled, whose unit is kept for --back: on
# a switched machine only a home its Tade holds again is another Tade.
another_tade() {
  for lock in "$R"/home/*/.tade/tade.lock "$R"/root/.tade/tade.lock; do
    [ -e "$lock" ] && { say "a Tade home at ${lock%/tade.lock}"; return 0; }
  done
  [ -z "$(switched_at)" ] || return 1
  for unit in "$R"/etc/systemd/system/tade.service "$R"/home/*/.config/systemd/user/tade.service; do
    [ -e "$unit" ] && { say "a Tade unit at ${unit#"$R"}"; return 0; }
  done
  return 1
}

kib_free() { df -Pk "$1" | awk 'NR == 2 { print $4 }'; }

preflight() {
  [ "$(uname -s)" = Linux ] || die 'Tade Server runs on Linux.'
  case "$(uname -m)" in
    x86_64) arch=x64 node_sha="$NODE_SHA256_X64" gvisor_arch=x86_64 gvisor_sha="$GVISOR_SHA512_X64" cf_arch=amd64 cf_sha="$CLOUDFLARED_SHA256_X64" ;;
    aarch64) arch=arm64 node_sha="$NODE_SHA256_ARM64" gvisor_arch=aarch64 gvisor_sha='' cf_arch=arm64 cf_sha="$CLOUDFLARED_SHA256_ARM64" ;;
    *) die "Tade Server runs on x86_64 or aarch64, not $(uname -m)." ;;
  esac
  [ -d "$R/run/systemd/system" ] || die 'Tade Server runs under systemd, and this machine was not started by it.'
  [ -n "$dry" ] || [ "$(id -u)" = 0 ] || die 'Run it as root (sudo sh …), or with --dry-run to see the plan.'
  # The mode the server is in, where it was installed before: what is kept without --mode.
  now_mode="$(sed -n 's/^ *"mode": *"\([a-z]*\)".*/\1/p' "$R/var/lib/tade-server/server.json" 2>/dev/null | head -n 1)"
  mode_is="${mode:-${now_mode:-personal}}"
  if [ -n "$beside" ] && [ "$channel" != dev ]; then
    die '--beside is the dev channel only: one Tade per machine is the rule (pass --channel dev to build one beside another).'
  fi
  if here="$(another_tade)"; then
    [ -n "$beside" ] || die "Another Tade is on this machine ($here). One Tade per machine: \`tade server migrate\` moves it into a server."
    say "Beside another Tade ($here), as --beside asks: kept apart by its own user, home, port and slice."
  fi
  cpus="$(grep -c '^processor' "$R/proc/cpuinfo")"
  [ "$cpus" -ge 2 ] || die "Tade Server needs 2 CPUs at least; this machine has $cpus."
  mem_kib="$(awk '/^MemTotal:/ { print $2 }' "$R/proc/meminfo")"
  [ "$mem_kib" -ge 3900000 ] || die "Tade Server needs 4 GiB of memory at least; this machine has $((mem_kib / 1048576)) GiB."
  disk="$R/var/lib"
  [ "$(kib_free "$disk")" -ge 10485760 ] || die "Tade Server needs 10 GiB free under /var/lib; there is $(($(kib_free "$disk") / 1048576)) GiB."
  if [ -r "$R/dev/kvm" ] && [ -c "$R/dev/kvm" ]; then platform='kvm (/dev/kvm is here)'; else platform='systrap (no /dev/kvm)'; fi
  case "$origin" in
    https://*) ;;
    http://localhost:* | http://127.0.0.1:*) ;;
    *) die "--origin is https://<name> (a passkey needs a secure address), or http://localhost:$port over ssh -L." ;;
  esac
  host="${origin#*://}"
  case "$host" in '' | */*) die "--origin is an address with nothing after its name, not $origin" ;; esac
  name="${host%%:*}"
  [ -z "$tunnel" ] || [ -z "$caddy" ] || die "--caddy and a tunnel are two ways to one name: give one."
  if [ -n "$caddy" ]; then
    case "$origin" in https://*) ;; *) die '--caddy serves an https --origin.' ;; esac
    have caddy || die '--caddy needs Caddy here (https://caddyserver.com/docs/install).'
    [ -f "$R/etc/caddy/Caddyfile" ] || die "--caddy needs Caddy's file at /etc/caddy/Caddyfile."
    [ -n "$(caddy_admin "$R/etc/caddy/Caddyfile")" ] || [ -d "$R/var/lib/caddy" ] ||
      die "--caddy moves Caddy's admin API into /var/lib/caddy, the home Caddy's package makes, and there is none here."
  fi
  case "$tunnel" in
    named)
      case "$origin" in https://*) ;; *) die '--tunnel serves an https --origin: the name its tunnel was made for on the desk.' ;; esac
      [ -s "$R/var/lib/tade-server/tunnel.env" ] ||
        die '--tunnel runs the tunnel made on the desk, and none is made here yet: make it there (Setup, step 3), or use --caddy or --quick-tunnel.'
      grep -q "\"name\": \"$name\"" "$R/var/lib/tade-server/tunnel.json" 2>/dev/null ||
        die "The tunnel made on the desk is not for $name: install with the --origin it was made for, or make it again there."
      ;;
    quick)
      [ -z "$origin_given" ] || die '--quick-tunnel gives the server its name, so give no --origin.'
      ;;
  esac
  [ -z "$from" ] || [ -r "$from" ] || die "--from $from: no such file to read."
  # Where the server was, if it was installed before: a move asks for an owner link at the end.
  was_origin="$(sed -n 's/^TADE_SERVER_ORIGIN=//p' "$R/etc/tade-server/install.env" 2>/dev/null | head -n 1)"
}

# Whether this install moves the server to another name than it had.
moves() {
  [ -n "$was_origin" ] || return 1
  [ "$tunnel" = quick ] || [ "$was_origin" != "$origin" ]
}

# Whether this install switches the server's mode: only where --mode asks for
# one it is not in. A server with no home yet is personal.
switches() {
  [ -n "$mode" ] && [ "$mode" != "${now_mode:-personal}" ]
}

# --- the plan --------------------------------------------------------------

plan() {
  say ''
  if [ "$tunnel" = quick ]; then
    say "Tade Server, $mode_is, for a quick tunnel's trycloudflare.com name (listening on 127.0.0.1:$port), on $(uname -m) with $cpus CPUs."
  else
    say "Tade Server, $mode_is, for $origin (listening on 127.0.0.1:$port), on $(uname -m) with $cpus CPUs."
  fi
  say "Boxes run under gVisor, platform $platform."
  say 'It installs, each pinned and checked:'
  say "  Node $NODE_VERSION                  $OPT/node"
  say "  ${from:-tade-sh${version:+@$version}}  $OPT/node (the command is $OPT/node/bin/tade)"
  say "  $CLAUDE_CODE and $CODEX, which the node signs in to Claude and ChatGPT with"
  say "  gVisor runsc $GVISOR_VERSION           /usr/local/lib/gvisor-$GVISOR_VERSION, and AppArmor's tade-runsc"
  [ -z "$tunnel" ] || say "  cloudflared $CLOUDFLARED_VERSION         /usr/local/lib/cloudflared-$CLOUDFLARED_VERSION"
  missing=''
  for program in git; do have "$program" || missing="$missing $program"; done
  [ -z "$missing" ] || say "  from this machine's packages:$missing"
  say "It makes the $USER_NAME user, /var/lib/tade-server, /var/lib/tade-node, and their two units."
  [ -z "$caddy" ] || say "It adds $name to Caddy's file, which then asks for its certificate, and moves Caddy's admin API off localhost:2019."
  [ "$tunnel" != named ] || say "It runs the Cloudflare tunnel made on the desk for $name, as the unit tade-tunnel."
  [ "$tunnel" != quick ] || say 'It runs a quick tunnel as the unit tade-tunnel: its name lasts until cloudflared starts again.'
  if switches; then
    if [ "$mode" = team ]; then
      say "It makes the server a team's once it is up (tade server mode team): each user their own orchestrator,"
      say "and nobody on the owner's subscription but the owner."
    else
      say "It makes the server personal once it is up (tade server mode personal): everybody but the owner off it,"
      say "their records kept until it is a team's again."
    fi
  fi
  if moves; then
    say "It moves the server from $was_origin. A passkey is held to the name it was made at, so it ends with a"
    say 'one-time link that makes the owner one at the new name (tade server owner-link); the old ones are kept.'
  fi
  say ''
}

# --- the steps -------------------------------------------------------------

install_packages() {
  [ -n "$missing" ] || return 0
  run apt-get install -y $missing
}

install_node() {
  if [ -x "$OPT/node/bin/node" ] && [ "$("$OPT/node/bin/node" --version)" = "v$NODE_VERSION" ]; then
    say "Node $NODE_VERSION is in $OPT/node already."
    return 0
  fi
  tarball="node-v$NODE_VERSION-linux-$arch.tar.xz"
  run mkdir -p "$OPT/node"
  run curl -fsSL -o "/tmp/$tarball" "https://nodejs.org/dist/v$NODE_VERSION/$tarball"
  say "+ echo '$node_sha  /tmp/$tarball' | sha256sum -c -"
  [ -n "$dry" ] || echo "$node_sha  /tmp/$tarball" | sha256sum -c - >/dev/null
  run tar -xJf "/tmp/$tarball" -C "$OPT/node" --strip-components=1 --no-same-owner
  run rm -f "/tmp/$tarball"
}

install_tade() {
  npm="$OPT/node/bin/npm"
  # The tarball, or the package, the two sign-in programs and pnpm, into the
  # server's own Node: nothing of the machine's global npm, and none of their
  # install scripts but Claude Code's own, run by path below, which fetches
  # nothing — it links the binary its platform package already brought.
  # Codex has none: its `bin` finds the binary its platform package brought.
  run env PATH="$OPT/node/bin:/usr/bin:/bin" "$npm" install --global --ignore-scripts \
    "${from:-tade-sh${version:+@$version}}" "$CLAUDE_CODE" "$CODEX" "$PNPM"
  run env PATH="$OPT/node/bin:/usr/bin:/bin" "$OPT/node/bin/node" \
    "$OPT/node/lib/node_modules/@anthropic-ai/claude-code/install.cjs"
  tade="$OPT/node/bin/tade"
  node="$OPT/node/bin/node"
}

install_gvisor() {
  dir="/usr/local/lib/gvisor-$GVISOR_VERSION"
  if [ ! -x "$R$dir/runsc" ]; then
    [ -n "$gvisor_sha" ] || die "gVisor $GVISOR_VERSION has no digest written here for $gvisor_arch: add it before installing."
    run mkdir -p "$dir"
    run curl -fsSL -o /tmp/gvisor.tar.bz2 \
      "https://storage.googleapis.com/gvisor/releases/release/$GVISOR_VERSION/$gvisor_arch/gvisor.tar.bz2"
    say "+ echo '<sha512>  /tmp/gvisor.tar.bz2' | sha512sum -c -"
    [ -n "$dry" ] || echo "$gvisor_sha  /tmp/gvisor.tar.bz2" | sha512sum -c - >/dev/null
    run tar -xjf /tmp/gvisor.tar.bz2 -C "$dir" --no-same-owner
    run rm -f /tmp/gvisor.tar.bz2
  else
    say "gVisor $GVISOR_VERSION is in $dir already."
  fi
  run ln -sfn "$dir/runsc" /usr/local/bin/runsc
  # Ubuntu restricts unprivileged user namespaces to the binaries a profile
  # names; this one names runsc and nothing else, as Ubuntu's own do for bwrap.
  say '+ write /etc/apparmor.d/tade-runsc'
  if [ -z "$dry" ] && [ -d /etc/apparmor.d ]; then
    printf 'abi <abi/4.0>,\ninclude <tunables/global>\n\nprofile tade-runsc %s/runsc flags=(unconfined) {\n  userns,\n  include if exists <local/tade-runsc>\n}\n' "$dir" >/etc/apparmor.d/tade-runsc
    apparmor_parser -r /etc/apparmor.d/tade-runsc
  fi
}

# cloudflared's release binary, for --tunnel and --quick-tunnel only.
install_cloudflared() {
  [ -n "$tunnel" ] || return 0
  dir="/usr/local/lib/cloudflared-$CLOUDFLARED_VERSION"
  if [ ! -x "$R$dir/cloudflared" ]; then
    run mkdir -p "$dir"
    run curl -fsSL -o /tmp/cloudflared \
      "https://github.com/cloudflare/cloudflared/releases/download/$CLOUDFLARED_VERSION/cloudflared-linux-$cf_arch"
    say "+ echo '$cf_sha  /tmp/cloudflared' | sha256sum -c -"
    [ -n "$dry" ] || echo "$cf_sha  /tmp/cloudflared" | sha256sum -c - >/dev/null
    run install -m 0755 /tmp/cloudflared "$dir/cloudflared"
    run rm -f /tmp/cloudflared
  else
    say "cloudflared $CLOUDFLARED_VERSION is in $dir already."
  fi
  run ln -sfn "$dir/cloudflared" /usr/local/bin/cloudflared
}

make_user() {
  if getent passwd "$USER_NAME" >/dev/null; then
    say "The $USER_NAME user is here already."
  else
    run useradd --system --user-group --home-dir /var/lib/tade-server --create-home \
      --shell /usr/sbin/nologin --comment 'Tade Server' "$USER_NAME"
  fi
  run install -d -o "$USER_NAME" -g "$USER_NAME" -m 0750 /var/lib/tade-server
  run install -d -o "$USER_NAME" -g "$USER_NAME" -m 0700 /var/lib/tade-node
  run install -d -o "$USER_NAME" -g "$USER_NAME" -m 0755 /var/lib/tade-server/.config/systemd/user
  own_node
}

# The server's own Node, and everything npm installed into it, is the server's
# user's, so the server updates itself from its desk and its orchestrator
# (`self-update.ts`: its install's own `npm install --global --prefix=$OPT/node
# tade-sh@latest`) with no root and no sudo. A box binds it read-only
# (`sandboxes/gvisor`'s image), so no agent can write it.
own_node() {
  run chown -R "$USER_NAME:$USER_NAME" "$OPT/node"
}

# The slice its user manager runs in, so the boxes — scopes of that manager —
# are counted in it. A dash in a slice's name is nesting, and a weight only
# counts against siblings: the weight that yields to the Tade beside it
# belongs on `tade.slice` (the gVisor spike, §10.6).
make_slice() {
  uid="$(id -u "$USER_NAME" 2>/dev/null || echo '<uid>')"
  say '+ write /etc/systemd/system/tade-server.slice'
  [ -n "$dry" ] || printf '[Unit]\nDescription=Tade Server: its server, its node and their boxes\nBefore=slices.target\n\n[Slice]\n%s\n' \
    "$(if [ -n "$beside" ]; then printf 'CPUWeight=20\nMemoryMax=24G'; else printf 'CPUWeight=100'; fi)" >/etc/systemd/system/tade-server.slice
  if [ -n "$beside" ]; then
    say '+ write /etc/systemd/system/tade.slice'
    [ -n "$dry" ] || printf '[Unit]\nDescription=Tade Server beside another Tade: the weight here yields to it\nBefore=slices.target\n\n[Slice]\nCPUWeight=20\n' >/etc/systemd/system/tade.slice
  fi
  say "+ write /etc/systemd/system/user@$uid.service.d/tade-server.conf"
  if [ -z "$dry" ]; then
    mkdir -p "/etc/systemd/system/user@$uid.service.d"
    printf '[Service]\nSlice=tade-server.slice\n' >"/etc/systemd/system/user@$uid.service.d/tade-server.conf"
  fi
  run systemctl daemon-reload
  run loginctl enable-linger "$USER_NAME"
  run systemctl start "user@$uid.service"
}

# The socket's directory, as the away view's is made (`publicDirCommand`): the
# server's, Caddy's group's to walk into and nobody else's, setgid so the
# socket is Caddy's group's too, and made again at every boot, `/run` being
# emptied then. The server refuses one that is anything else.
make_caddy_dir() {
  [ -n "$caddy" ] || return 0
  say "+ write /etc/tmpfiles.d/tade-server.conf: $CADDY_DIR, $USER_NAME's and caddy's, 2750"
  [ -n "$dry" ] || printf 'd %s 2750 %s caddy -\n' "$CADDY_DIR" "$USER_NAME" >/etc/tmpfiles.d/tade-server.conf
  run systemd-tmpfiles --create /etc/tmpfiles.d/tade-server.conf
}

# As the server's user, with its own home: never root's environment.
as_server() {
  run runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server PATH="$OPT/node/bin:/usr/local/bin:/usr/bin:/bin" \
    XDG_RUNTIME_DIR="/run/user/$uid" "$@"
}

# The tunnel, as a user unit of the server's user beside its other two, started
# before them: a quick tunnel's name is the origin the server is written with.
# A named tunnel runs with the token the desk kept (`tunnel.env`, `0600`),
# which cloudflared reads as TUNNEL_TOKEN, so it is never on a command line.
start_tunnel() {
  [ -n "$tunnel" ] || return 0
  units=/var/lib/tade-server/.config/systemd/user
  if [ "$tunnel" = named ]; then
    runs='/usr/local/bin/cloudflared tunnel --no-autoupdate run'
  else
    runs="/usr/local/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$port"
  fi
  say "+ write $units/tade-tunnel.service, which runs $runs"
  if [ -z "$dry" ]; then
    install -d -o "$USER_NAME" -g "$USER_NAME" -m 0755 "$units"
    {
      printf '[Unit]\nDescription=Tade Server, its Cloudflare tunnel\nAfter=network-online.target\n\n[Service]\n'
      [ "$tunnel" != named ] || printf 'EnvironmentFile=/var/lib/tade-server/tunnel.env\n'
      printf 'ExecStart=%s\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n' "$runs"
    } >"$units/tade-tunnel.service"
    chown "$USER_NAME:$USER_NAME" "$units/tade-tunnel.service"
  fi
  run systemctl --user -M "$USER_NAME@" daemon-reload
  since="$(date '+%Y-%m-%d %H:%M:%S')"
  start_unit tade-tunnel.service
  [ "$tunnel" = quick ] || return 0
  if [ -n "$dry" ]; then
    origin='https://<quick-tunnel>.trycloudflare.com'
    return 0
  fi
  tries=0
  quick=''
  until [ -n "$quick" ]; do
    quick="$(journalctl -q --no-pager -o cat _UID="$uid" _SYSTEMD_USER_UNIT=tade-tunnel.service --since "$since" 2>/dev/null |
      grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -n 1)" || quick=''
    [ -n "$quick" ] && break
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || die "cloudflared gave no trycloudflare.com name within a minute: journalctl --user -M $USER_NAME@ -u tade-tunnel says why."
    sleep 1
  done
  origin="$quick"
  say "Its name, for as long as cloudflared runs: $origin"
}

write_units() {
  units=/var/lib/tade-server/.config/systemd/user
  say "+ $tade server unit --origin $origin > $units/tade-server.service"
  say "+ $tade node unit > $units/tade-node.service"
  if [ -z "$dry" ]; then
    # Run by the server's own Node, named: through `env node` the user
    # manager's PATH finds the machine's, and a box sees the Node it runs on.
    "$tade" server unit --home /var/lib/tade-server --origin "$origin" --node-home /var/lib/tade-node \
      --exec "$node $tade server run --home /var/lib/tade-server --listen 127.0.0.1:$port --origin $origin${caddy:+ --public $CADDY_SOCKET}" \
      >"$units/tade-server.service"
    "$tade" node unit --home /var/lib/tade-node --exec "$node $tade node run --home /var/lib/tade-node" \
      >"$units/tade-node.service"
    chown "$USER_NAME:$USER_NAME" "$units/tade-server.service" "$units/tade-node.service"
  fi
  # What its services and their children find on PATH: the server's own Node,
  # Claude Code and Codex first, then the machine's.
  say "+ write /var/lib/tade-server/.config/environment.d/tade-server.conf"
  if [ -z "$dry" ]; then
    install -d -o "$USER_NAME" -g "$USER_NAME" -m 0755 /var/lib/tade-server/.config/environment.d
    printf 'PATH=%s/node/bin:/usr/local/bin:/usr/bin:/bin\n' "$OPT" >/var/lib/tade-server/.config/environment.d/tade-server.conf
  fi
  run systemctl --user -M "$USER_NAME@" daemon-reload
}

# Started without waiting on systemd, then watched for two minutes at most: a
# unit that never comes up is said, with where its log is, never a hang.
start_unit() {
  # Restarted, not started: installing again moves a running server to what
  # was just installed, and one stuck starting is started over.
  run systemctl --user -M "$USER_NAME@" enable "$1"
  run systemctl --user -M "$USER_NAME@" restart --no-block "$1"
  [ -n "$dry" ] && return 0
  tries=0
  until [ "$(systemctl --user -M "$USER_NAME@" is-active "$1" 2>/dev/null)" = active ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 120 ] || die "$1 did not come up within two minutes: journalctl --user -M $USER_NAME@ -u $1 says why."
    sleep 1
  done
  say "$1 is up."
}

# Installing again restarts the node before its server: its boxes are in scopes
# of their own and outlive it, and it redials the server when that restarts, so
# what the server brings back at boot finds a node linked rather than one about
# to be restarted under it. A start refused in that gap is no hold
# (`troubleStarting`), and is tried again once the node is back.
start() {
  if [ -e "$R/var/lib/tade-node/master/device.json" ]; then
    say 'The node is linked to its server already.'
    # Its proofs name the origin the server checks them against, $origin, and not the loopback
    # address it dials: one an older install linked signed for that and was refused every session
    # (bad_signature), as is one whose server was given another --origin since. Linked anywhere
    # else, it is left as it is.
    kept='const fs = require("fs"); const [file, origin, url] = process.argv.slice(1); const d = JSON.parse(fs.readFileSync(file, "utf8")); const want = new URL(url).origin === origin ? undefined : origin; if (d.url !== url || d.origin === want) process.exit(0); if (want === undefined) delete d.origin; else d.origin = want; fs.writeFileSync(file + ".tmp", JSON.stringify(d, null, 2) + "\n", { mode: 0o600 }); fs.renameSync(file + ".tmp", file); console.log("The node signs for " + origin + " now, the origin its server checks.")'
    as_server "$node" -e "$kept" /var/lib/tade-node/master/device.json "$origin" "http://127.0.0.1:$port"
    start_unit tade-node.service
    start_unit tade-server.service
    return 0
  fi
  # A first install links the node to the server it starts, then starts it.
  start_unit tade-server.service
  as_server "$tade" node link --local /var/lib/tade-server --home /var/lib/tade-node \
    --name "$(hostname -s | tr 'A-Z' 'a-z')"
  start_unit tade-node.service
}

# The mode --mode asks for, asked of the running server over its socket as its
# own user, as `tade server mode` is: the server decides, and refuses a team's
# while a node it sees runs boxes with no walls. Tried for half a minute while
# the socket comes up; a refusal is said, and the install ends red.
set_mode() {
  switches || return 0
  say "+ runuser -u $USER_NAME -- $tade server mode $mode --home /var/lib/tade-server"
  [ -n "$dry" ] && return 0
  tries=0
  until said="$(runuser -u "$USER_NAME" -- env HOME=/var/lib/tade-server PATH="$OPT/node/bin:/usr/local/bin:/usr/bin:/bin" \
    "$tade" server mode "$mode" --home /var/lib/tade-server 2>&1)"; do
    tries=$((tries + 1))
    case "$said" in *'cannot be a team'*) tries=30 ;; esac
    if [ "$tries" -ge 30 ]; then
      mode_refused="$said"
      mode_is="${now_mode:-personal}"
      return 0
    fi
    sleep 1
  done
  say "$said"
}

# The site's own lines, below `<name> {`.
caddy_site() {
  printf '\theader Strict-Transport-Security "max-age=31536000"\n\theader -Server\n\treverse_proxy unix/%s {\n\t\ttransport http {\n\t\t\tproxy_protocol v2\n\t\t}\n\t}\n}\n' "$CADDY_SOCKET"
}

# Caddy's file with an older install's site for $name — byte for byte what
# every install before the socket appended, to 127.0.0.1 — made this one's, on
# stdout; nothing, and false, where there is no such site.
caddy_moved() {
  caddy_site | awk -v site="$name {" '
    FNR == NR { now = now sep $0; sep = "\n"; next }
    { line[++n] = $0 }
    END {
      for (i = 1; i <= n; i++) {
        if (!done && line[i] == site && line[i+1] == "\theader Strict-Transport-Security \"max-age=31536000\"" &&
          line[i+2] == "\theader -Server" && line[i+3] ~ /^\treverse_proxy 127\.0\.0\.1:[0-9]+$/ && line[i+4] == "}") {
          print site; print now; i += 4; done = 1
        } else print line[i]
      }
      exit !done
    }' - "$1"
}

# The `admin` line of the global options block in Caddy's file `$1`, or
# nothing where it has none: the block is the first thing in the file, a `{`
# on its own line.
caddy_admin() {
  awk '
    !open { if ($0 ~ /^[ \t]*(#.*)?$/) next; if ($0 !~ /^[ \t]*\{[ \t]*$/) exit; open = depth = 1; next }
    { line = $0; sub(/#.*/, "", line) }
    depth == 1 && line ~ /^[ \t]*admin([ \t{]|$)/ { gsub(/^[ \t]+|[ \t]+$/, "", line); print line; exit }
    { depth += gsub(/\{/, "{", line) - gsub(/\}/, "}", line); if (depth <= 0) exit }
  ' "$1"
}

# Whether Caddy's file `$1` starts with a global options block.
caddy_has_globals() {
  awk 'BEGIN { r = 1 } /^[ \t]*(#.*)?$/ { next } { r = $0 !~ /^[ \t]*\{[ \t]*$/; exit } END { exit r }' "$1"
}

# `admin $CADDY_ADMIN` put first in the global options block of Caddy's file
# `$1`, and the block made where there is none. Written over in place, so the
# file keeps its owner and mode.
move_caddy_admin() {
  if caddy_has_globals "$1"; then
    awk -v admin="$CADDY_ADMIN" '!done && /^[ \t]*\{[ \t]*$/ { print; print "\tadmin " admin; done = 1; next } { print }' "$1" >"$1.tade-server"
  else
    { printf '{\n\tadmin %s\n}\n\n' "$CADDY_ADMIN"; cat "$1"; } >"$1.tade-server"
  fi
  cat "$1.tade-server" >"$1"
  rm -f "$1.tade-server"
}

# Appended, never rewritten: the sites already in Caddy's file are somebody's —
# all but one an older install appended untouched, which is this install's to
# move onto the socket. Checked by Caddy before it is reloaded, and put back as
# it was if refused. `proxy_protocol` is Caddy 2.7's, so an older one refuses the site.
#
# Caddy's admin API is moved off `localhost:2019` too, unless the file already
# says where it goes, which is somebody's choice as well. The Caddy running now
# still listens there, and `systemctl reload caddy` reads the address out of
# the file, which no longer says it — so the load that moves it names the old
# one, and a load Caddy does not take puts the file back, or every reload after
# would ask a socket nothing listens on.
add_caddy() {
  [ -n "$caddy" ] || return 0
  file=/etc/caddy/Caddyfile
  site=append
  if grep -q "^$name {" "$R$file"; then
    if grep -q "unix/$CADDY_SOCKET" "$R$file"; then
      say "Caddy serves $name already."
      site=''
    elif ! moved="$(caddy_moved "$R$file")"; then
      # Somebody's own, or an older install's edited by hand: it still works, as one address for everybody.
      say "Caddy serves $name already, and not through $CADDY_SOCKET: every client is one address to the server until"
      say "its reverse_proxy in $file is \`reverse_proxy unix/$CADDY_SOCKET { transport http { proxy_protocol v2 } }\`."
      site=''
    else
      site=move
    fi
  fi
  admin=move
  had="$(caddy_admin "$R$file")"
  if [ -n "$had" ]; then
    admin=''
    case "$had" in
      'admin off' | 'admin unix/'*) ;;
      *) say "Caddy's file says where its admin API is ($had), so it is left there: on an address with a port, any process here can replace Caddy's live config." ;;
    esac
  fi
  [ -n "$site$admin" ] || return 0
  run cp "$file" "$file.before-tade-server"
  case "$site" in
    move)
      say "+ move the site $name in $file from 127.0.0.1 to $CADDY_SOCKET, where each client is its own address"
      [ -n "$dry" ] || printf '%s\n' "$moved" >"$file"
      ;;
    append)
      say "+ append the site $name to $file"
      [ -n "$dry" ] || printf '\n%s {\n%s\n' "$name" "$(caddy_site)" >>"$file"
      ;;
  esac
  if [ -n "$admin" ]; then
    say "+ move Caddy's admin API in $file off localhost:2019, to ${CADDY_ADMIN#unix/}"
    [ -n "$dry" ] || move_caddy_admin "$file"
  fi
  if [ -z "$dry" ] && ! caddy validate --adapter caddyfile --config "$file" >/dev/null 2>&1; then
    cp "$file.before-tade-server" "$file"
    die "Caddy refused its file as this made it, so it is back as it was: \`caddy validate --config $file\` says why (proxy_protocol needs Caddy 2.7)."
  fi
  if [ -n "$admin" ]; then
    say "+ caddy reload --adapter caddyfile --config $file --address localhost:2019"
    if [ -z "$dry" ] && ! caddy reload --adapter caddyfile --config "$file" --address localhost:2019; then
      cp "$file.before-tade-server" "$file"
      die "Caddy did not take its file as this made it, so it is back as it was: is Caddy running, its admin API on localhost:2019?"
    fi
  else
    run systemctl reload caddy
  fi
  [ "$site" != append ] || getent hosts "$name" >/dev/null 2>&1 ||
    say "$name resolves to nothing yet: Caddy gets its certificate once its DNS record points here."
}

record() {
  say '+ write /etc/tade-server/install.env'
  [ -n "$dry" ] && return 0
  # Kept across installs: it is what lets the next one past the Tade the switch stopped.
  was_switched="$(switched_at)"
  mkdir -p /etc/tade-server
  printf 'TADE_SERVER_CHANNEL=%s\nTADE_SERVER_BESIDE=%s\nTADE_SERVER_MODE=%s\nTADE_SERVER_ORIGIN=%s\nTADE_SERVER_TUNNEL=%s\nTADE_SERVER_INSTALLED=%s\nTADE_SERVER_PACKAGE=%s\n' \
    "$channel" "${beside:+yes}" "$mode_is" "$origin" "$tunnel" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    "$(basename "${from:-tade-sh${version:+@$version}}")" >/etc/tade-server/install.env
  [ -z "$was_switched" ] || printf 'TADE_SERVER_SWITCHED=%s\n' "$was_switched" >>/etc/tade-server/install.env
}

# The one-time link that makes the owner's passkey: written by the server
# into its home, readable by its user and root alone.
report() {
  say ''
  if [ -n "$dry" ]; then
    say 'Dry run: nothing was changed.'
    return 0
  fi
  tries=0
  while [ ! -s /var/lib/tade-server/setup-url ] && [ "$tries" -lt 30 ]; do
    tries=$((tries + 1))
    sleep 1
  done
  if [ -s /var/lib/tade-server/setup-url ]; then
    say 'Tade Server is running. Make the owner’s passkey with this link — single-use, with no time limit:'
    say ''
    say "  $(cat /var/lib/tade-server/setup-url)"
  else
    say 'Tade Server is running, and the owner has a passkey already (or it has not written its link yet):'
    say "  sudo cat /var/lib/tade-server/setup-url"
  fi
  [ -s /var/lib/tade-server/setup-url ] || ! moves || owner_link
  case "$origin" in http://*) say "  from your own machine: ssh -L $port:127.0.0.1:$port $(hostname -f)" ;; esac
  if [ "$tunnel" = quick ]; then
    say ''
    say 'That name is a quick tunnel’s, and lasts only until cloudflared starts again; a passkey is held to the'
    say 'name it was made at. Give the server a name that stays: a Cloudflare tunnel on the desk (Setup, step 3),'
    say 'then install again with --origin https://<that name> --tunnel.'
  fi
  if [ -n "$mode_refused" ]; then
    say ''
    say "It is $mode_is, not the $mode --mode asked for: $mode_refused"
    say "Once that is put right, on this machine: sudo -u $USER_NAME $tade server mode $mode --home /var/lib/tade-server"
  elif [ "$mode_is" = team ] && [ -z "$dry" ]; then
    say ''
    say "It is a team's. Once the owner has a passkey, invite people on the desk's People page, or on this machine:"
    say "  sudo -u $USER_NAME $tade server people invite member --home /var/lib/tade-server"
  fi
  say ''
  say "Its log: journalctl --user -M $USER_NAME@ -u tade-server -u tade-node${tunnel:+ -u tade-tunnel}"
}

# The owner's passkey at the name the server moved to: asked of the running
# server over its socket, as its own user, once its desk is up.
owner_link() {
  say ''
  say "The server moved from $was_origin to $origin, and the owner's passkey is held to the old name."
  say "+ runuser -u $USER_NAME -- $tade server owner-link --home /var/lib/tade-server"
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

main() {
  was_origin='' mode='' mode_refused='' origin='' caddy='' tunnel='' from='' version='' beside='' channel=stable port=7480 dry=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --mode) mode="${2:?--mode wants personal or team}"; shift ;;
      --origin) origin="${2:?--origin wants https://<name>}"; shift ;;
      --caddy) caddy=yes ;;
      --tunnel) tunnel=named ;;
      --quick-tunnel) tunnel=quick ;;
      --from) from="${2:?--from wants a tade-sh tarball}"; shift ;;
      --version) version="${2:?--version wants X.Y.Z}"; shift ;;
      --beside) beside=yes ;;
      --channel) channel="${2:?--channel wants stable or dev}"; shift ;;
      --port) port="${2:?--port wants a number}"; shift ;;
      --dry-run) dry=yes ;;
      -h | --help) usage; return 0 ;;
      *) usage >&2; die "no such option: $1" ;;
    esac
    shift
  done
  case "$port" in '' | *[!0-9]*) die "--port is a number, not $port" ;; esac
  case "$channel" in stable | dev) ;; *) die "--channel is stable or dev, not $channel" ;; esac
  case "$mode" in '' | personal | team) ;; *) die "--mode is personal or team, not $mode" ;; esac
  [ -z "$from" ] || [ -z "$version" ] || die '--from and --version both say what to install: give one.'
  origin_given="$origin"
  origin="${origin:-http://localhost:$port}"
  preflight
  plan
  install_packages
  install_node
  install_tade
  install_gvisor
  install_cloudflared
  make_user
  make_slice
  make_caddy_dir
  start_tunnel
  write_units
  start
  set_mode
  add_caddy
  record
  report
  [ -z "$mode_refused" ] || die "the server stayed $mode_is: it refused --mode $mode."
}

main "$@"
