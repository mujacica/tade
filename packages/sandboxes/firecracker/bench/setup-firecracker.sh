#!/bin/bash
# Phase 4 of Tade Server, on ipax: Firecracker, and the gVisor spike's bench with a `firecracker` column.
#
#   sudo bash packages/sandboxes/firecracker/bench/setup-firecracker.sh      (from any checkout of Tade)
#
# The rule it decides, written before the run (the spike's decision 3): Firecracker becomes the default sandbox
# on KVM nodes only if Tade's suite runs at most 1.5× runc and the six tests that fail only under gVisor pass.
# Otherwise gVisor stays the default and Firecracker stays an option. `decide.ts` reads the results and says which.
#
# Runs once, safely again (every step checks first). Touches nothing of today's Tade. It needs the spike's setup to
# have run (user tade-server, its slices, Docker). It adds:
#   - Firecracker, the latest release unless FIRECRACKER_VERSION says one, checked against the sha256 the release
#     publishes beside it, in /usr/local/lib/firecracker-<version>; and its guest kernel, the newest 6.1 build in
#     Firecracker's CI bucket for that release, checked against KERNEL_SHA256 where given — the bucket publishes no
#     sum, so otherwise the first download's is written to /usr/local/lib/tade-firecracker/PINNED and every later
#     run is held to it. Both linked from /usr/local/lib/tade-firecracker, where the provider looks.
#   - tade-server in group kvm, so it may open /dev/kvm (root:kvm 0660): Firecracker runs rootless, no jailer.
#   - The guest image, built with Docker from the spike's image plus socat, iproute2 and Tade's guest agent, as
#     /usr/local/lib/tade-firecracker/rootfs.ext4 (the provider's) and the bench's copy.
#   - For the bench only: a tap device tap-tadefc owned by tade-server, 172.31.250.1/30, NATed out of the default
#     route's interface, because the spike's cold installs fetch from the registry and its containers had a network.
#     Its iptables rules carry the comment tade-fc-bench. Not kept across a reboot, and not needed by the provider,
#     whose boxes have no network device at all.
#   - tade-firecracker-bench.service: a one-shot that runs the bench as tade-server in tade-server.slice and writes to
#     /var/tmp/tade-firecracker-bench (readable by tade). It waits for today's Tade to finish any test run first.
#
# Undo it:   sudo bash setup-firecracker.sh --remove     (keeps the results; Docker and gVisor are the spike's)
set -euo pipefail

FC_LIB=/usr/local/lib/tade-firecracker
KIT=/opt/tade-firecracker-bench
OUT=/var/tmp/tade-firecracker-bench
WORK=/var/lib/tade-server/fc-bench
TAP=tap-tadefc
UNIT=tade-firecracker-bench.service
HERE=$(cd "$(dirname "$0")" && pwd)
GUEST=$(cd "$HERE/../src/guest" && pwd)

say() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Run me with sudo." >&2; exit 1; }
[ "$(hostname)" = k007986a ] || [ "${TADE_ANY_HOST:-}" = 1 ] || {
  echo "This is written for ipax (k007986a), not $(hostname). TADE_ANY_HOST=1 to run it anyway." >&2
  exit 1
}

out_iface() { ip route show default | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }'; }

rule() { # rule <table> <chain> <args...>: added once, found again by `-C`
  local table=$1 chain=$2
  shift 2
  iptables -t "$table" -C "$chain" "$@" -m comment --comment tade-fc-bench 2>/dev/null ||
    iptables -t "$table" -I "$chain" 1 "$@" -m comment --comment tade-fc-bench
}

unrule() { # every rule carrying the comment, taken out
  local table
  for table in nat filter; do
    iptables -t "$table" -S | grep -- '--comment tade-fc-bench' | sed 's/^-A/-D/' | while read -r line; do
      # shellcheck disable=SC2086 # the rule's words, as iptables printed them
      iptables -t "$table" $line || true
    done
  done
}

if [ "${1:-}" = --remove ]; then
  systemctl disable --now "$UNIT" 2>/dev/null || true
  rm -f "/etc/systemd/system/$UNIT"
  systemctl daemon-reload
  unrule
  ip link del "$TAP" 2>/dev/null || true
  gpasswd -d tade-server kvm 2>/dev/null || true
  rm -rf "$KIT" "$WORK" "$FC_LIB" /usr/local/lib/firecracker-*
  echo "Removed. Results kept in $OUT."
  exit 0
fi

getent passwd tade-server >/dev/null || { echo "No user tade-server: run the gVisor spike's setup-ipax.sh first." >&2; exit 1; }
command -v docker >/dev/null || { echo "No Docker: run the gVisor spike's setup-ipax.sh first." >&2; exit 1; }
[ -e /dev/kvm ] || { echo "No /dev/kvm on this machine: Firecracker needs KVM." >&2; exit 1; }

# The spike's kit: its npm sample, Tade at its commit and its work.sh, so both columns run the same work.
SPIKE_KIT=${SPIKE_KIT:-}
if [ -z "$SPIKE_KIT" ]; then
  for one in /var/lib/tade-server/projects/tade/documents/server-p0-gvisor-spike/kit \
    /home/tade/.tade/projects/tade/documents/server-p0-gvisor-spike/kit /opt/tade-gvisor-spike; do
    if [ -f "$one/work.sh" ] && [ -f "$one/tade.tar.gz" ]; then SPIKE_KIT=$one; break; fi
  done
fi
[ -n "$SPIKE_KIT" ] || { echo "The gVisor spike's kit is not here; say where with SPIKE_KIT=<dir>." >&2; exit 1; }
echo "spike kit: $SPIKE_KIT"

say "1. Firecracker"
if [ -z "${FIRECRACKER_VERSION:-}" ]; then
  FIRECRACKER_VERSION=$(curl -fsSLI -o /dev/null -w '%{url_effective}' \
    https://github.com/firecracker-microvm/firecracker/releases/latest | sed 's|.*/tag/||')
fi
case "$FIRECRACKER_VERSION" in v[0-9]*) ;; *) echo "Not a Firecracker release: $FIRECRACKER_VERSION" >&2; exit 1 ;; esac
FC_DIR=/usr/local/lib/firecracker-$FIRECRACKER_VERSION
if [ ! -x "$FC_DIR/firecracker" ]; then
  tmp=$(mktemp -d)
  base=https://github.com/firecracker-microvm/firecracker/releases/download/$FIRECRACKER_VERSION
  tgz=firecracker-$FIRECRACKER_VERSION-x86_64.tgz
  curl -fsSL -o "$tmp/$tgz" "$base/$tgz"
  curl -fsSL -o "$tmp/$tgz.sha256.txt" "$base/$tgz.sha256.txt"
  (cd "$tmp" && sha256sum -c "$tgz.sha256.txt")
  tar -xzf "$tmp/$tgz" -C "$tmp" --no-same-owner
  mkdir -p "$FC_DIR"
  install -m 0755 "$tmp/release-$FIRECRACKER_VERSION-x86_64/firecracker-$FIRECRACKER_VERSION-x86_64" "$FC_DIR/firecracker"
  rm -rf "$tmp"
fi
mkdir -p "$FC_LIB"
ln -sfn "$FC_DIR/firecracker" "$FC_LIB/firecracker"
"$FC_LIB/firecracker" --version | head -1

say "2. The guest kernel"
if [ ! -f "$FC_LIB/vmlinux" ]; then
  ci=${FIRECRACKER_VERSION%.*}
  key=$(curl -fsSL "https://s3.amazonaws.com/spec.ccfc.min/?prefix=firecracker-ci/$ci/x86_64/vmlinux-6.1&list-type=2" |
    grep -oE "firecracker-ci/$ci/x86_64/vmlinux-6\.1\.[0-9]+" | sort -V | tail -1)
  [ -n "$key" ] || { echo "No 6.1 guest kernel in Firecracker's CI bucket for $ci." >&2; exit 1; }
  curl -fsSL -o "$FC_LIB/vmlinux.new" "https://s3.amazonaws.com/spec.ccfc.min/$key"
  got=$(sha256sum "$FC_LIB/vmlinux.new" | cut -d' ' -f1)
  want=${KERNEL_SHA256:-$(sed -n 's/^vmlinux //p' "$FC_LIB/PINNED" 2>/dev/null)}
  if [ -n "$want" ] && [ "$want" != "$got" ]; then
    rm -f "$FC_LIB/vmlinux.new"
    echo "The guest kernel's sha256 is $got, not $want." >&2
    exit 1
  fi
  mv "$FC_LIB/vmlinux.new" "$FC_LIB/vmlinux"
  [ -n "$want" ] || echo "vmlinux $got" >>"$FC_LIB/PINNED"
  echo "kernel: $key ($got)"
fi
chmod 0644 "$FC_LIB/vmlinux"

say "3. tade-server may open /dev/kvm"
usermod -aG kvm tade-server
id tade-server

say "4. The guest image"
rm -rf "$KIT"
mkdir -p "$KIT/guest"
cp -r "$SPIKE_KIT/npm-sample" "$KIT/"
cp "$SPIKE_KIT/tade.tar.gz" "$SPIKE_KIT/tade.sha" "$SPIKE_KIT/work.sh" "$KIT/"
cp "$HERE/Dockerfile.guest" "$HERE/fc-init.sh" "$HERE/bench.sh" "$HERE/decide.ts" "$KIT/"
cp "$GUEST/agent.mjs" "$GUEST/frames.mjs" "$GUEST/init.sh" "$KIT/guest/"
# The spike's own image, for the runc reference measured in the same window.
cp "$SPIKE_KIT/Dockerfile" "$KIT/Dockerfile.spike"
chown -R root:root "$KIT"
chmod -R a+rX "$KIT"
docker build -q -t tade-firecracker-guest:1 -f "$KIT/Dockerfile.guest" "$KIT"
docker build -q -t tade-gvisor-spike:1 -f "$KIT/Dockerfile.spike" "$KIT"
tree=$(mktemp -d)
cid=$(docker create tade-firecracker-guest:1 /bin/true)
docker export "$cid" | tar -x -C "$tree"
docker rm "$cid" >/dev/null
rm -f "$tree/.dockerenv"
: >"$tree/etc/resolv.conf"
install -d -o tade-server -g tade-server -m 0750 "$WORK"
mkfs.ext4 -q -F -L root -d "$tree" "$WORK/bench.ext4" 16G
mkfs.ext4 -q -F -L root -d "$tree" "$FC_LIB/rootfs.ext4.new" 16G
mv "$FC_LIB/rootfs.ext4.new" "$FC_LIB/rootfs.ext4"
rm -rf "$tree"
chown tade-server:tade-server "$WORK/bench.ext4"
chmod 0644 "$FC_LIB/rootfs.ext4"

say "5. The bench's network"
iface=$(out_iface)
[ -n "$iface" ] || { echo "No default route to NAT the bench's VM out of." >&2; exit 1; }
if ! ip link show "$TAP" >/dev/null 2>&1; then
  ip tuntap add dev "$TAP" mode tap user tade-server
  ip addr add 172.31.250.1/30 dev "$TAP"
fi
ip link set "$TAP" up
sysctl -q -w net.ipv4.ip_forward=1
rule nat POSTROUTING -s 172.31.250.0/30 -o "$iface" -j MASQUERADE
rule filter FORWARD -i "$TAP" -o "$iface" -j ACCEPT
rule filter FORWARD -i "$iface" -o "$TAP" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT

say "6. The bench"
install -d -o tade-server -g tade-server -m 0755 "$OUT"
cat >"/etc/systemd/system/$UNIT" <<EOF
[Unit]
Description=Tade Server phase 4: Tade's suite in a Firecracker microVM, against runc in the same window
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=tade-server
Group=tade-server
SupplementaryGroups=docker kvm
Slice=tade-server.slice
WorkingDirectory=/var/lib/tade-server
ExecStart=$KIT/bench.sh
TimeoutStartSec=infinity
EOF
systemctl daemon-reload
systemctl start --no-block "$UNIT"
echo
echo "Started. Progress: tail -f $OUT/progress.log"
echo "When $OUT/DONE is there:  node $KIT/decide.ts $OUT"
