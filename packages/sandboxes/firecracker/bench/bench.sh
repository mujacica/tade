#!/bin/bash
# The measurements: the gVisor spike's work (`work.sh`: npm ci cold and warm, git, pnpm cold and warm, tsc, Tade's
# whole suite) in a Firecracker microVM, and in runc in the same window as the reference. Runs as tade-server in
# tade-server.slice (tade-firecracker-bench.service). Writes, readable by anyone on the machine, in the spike's shape
# so its summarize.ts gains a column:
#   /var/tmp/tade-firecracker-bench/progress.log   what it is doing
#   /var/tmp/tade-firecracker-bench/env.txt        versions and the machine
#   /var/tmp/tade-firecracker-bench/results.jsonl  one line per step per run
#   /var/tmp/tade-firecracker-bench/runs/<run>/    each step's log, vitest.json, the VM's console
#   /var/tmp/tade-firecracker-bench/DONE           when it has finished
#
# What differs from the spike's containers, said here once: the VM has VCPUS vCPUs and MEM_MIB of memory (4 and
# 8 GiB unless said), where a container could use every thread of the machine, so the reference that decides is
# runc held to the same (`runc-4cpu`: --cpus and --memory alike); plain runc, as the spike ran it, is measured
# once beside it so the two days can be compared. The VM's disk is an ext4 image file on the host's XFS, where a
# container's is overlayfs; its network is a tap NATed out, where a container's is Docker's bridge. Both run as
# tade-server's uid with no passwd entry, as the spike's did, so `own-home.test.ts` fails in both alike.
#
# Where everything is may be said in the environment (KIT, OUT, WORK, FC, KERNEL, IMG, TAP, QUIET_USER), so a trial
# by a user of its own — not tade-server, whose home it would otherwise write in — runs the same script.
set -u
KIT=${KIT:-/opt/tade-firecracker-bench}
OUT=${OUT:-/var/tmp/tade-firecracker-bench}
WORK=${WORK:-/var/lib/tade-server/fc-bench}
FC=${FC:-/usr/local/lib/tade-firecracker/firecracker}
KERNEL=${KERNEL:-/usr/local/lib/tade-firecracker/vmlinux}
IMG=${IMG:-tade-gvisor-spike:1}
TAP=${TAP:-tap-tadefc}
QUIET_USER=${QUIET_USER:-tade}
REPS=${REPS:-2}
VCPUS=${VCPUS:-4}
MEM_MIB=${MEM_MIB:-8192}
mkdir -p "$OUT/runs" "$WORK"
rm -f "$OUT/DONE"

log() { echo "$(date -Is) $*" | tee -a "$OUT/progress.log"; }

# Today's Tade has priority, and its suites are timing-sensitive: never start a measurement while it is running a
# suite or a typecheck. Waits up to 20 minutes, and records how long it waited (the spike's rule).
quiet() {
  local waited=0
  while pgrep -u "$QUIET_USER" -f '(^|/)node[^ ]* .*(vitest|scripts/coverage\.ts|tsc -p)' >/dev/null && [ "$waited" -lt 1200 ]; do
    sleep 15
    waited=$((waited + 15))
  done
  echo "$waited"
}

record() { # record <runtime> <place> <rep> <waited> <load> <file holding RESULT lines>
  local j
  tr -d '\r' <"$6" | grep '^RESULT ' | sed 's/^RESULT {//' | while IFS= read -r j; do
    printf '{"runtime":"%s","place":"%s","rep":%s,"waited":%s,"load":"%s",%s\n' "$1" "$2" "$3" "$4" "$5" "$j" \
      >>"$OUT/results.jsonl"
  done
}

container() { # container <runtime label> <rep> <docker run args...>
  local label=$1 rep=$2
  shift 2
  local name="$label-rootfs-$rep" d waited load s rc
  d="$OUT/runs/$name"
  rm -rf "$d"
  mkdir -p "$d"
  waited=$(quiet)
  load=$(cut -d' ' -f1-3 /proc/loadavg)
  log "run $name (waited ${waited}s for quiet; load $load)"
  s=$(date +%s)
  docker run --rm --runtime runc --user "$(id -u):$(id -g)" -v "$d:/out" "$@" "$IMG" /work >"$d/stdout" 2>"$d/stderr"
  rc=$?
  log "run $name finished in $(($(date +%s) - s))s, docker rc $rc"
  record "$label" rootfs "$rep" "$waited" "$load" "$d/stdout"
}

vm() { # vm <rep>: work.sh in a Firecracker microVM, its own copy of the image, a disk for /out
  local rep=$1
  local name="firecracker-rootfs-$rep" d waited load s rc
  d="$OUT/runs/$name"
  rm -rf "$d" "$WORK/run"
  mkdir -p "$d" "$WORK/run"
  cp --reflink=auto "$WORK/bench.ext4" "$WORK/run/root.ext4"
  truncate -s 4G "$WORK/run/out.ext4"
  mkfs.ext4 -q -F "$WORK/run/out.ext4"
  cat >"$WORK/run/vm.json" <<EOF
{
  "boot-source": {
    "kernel_image_path": "$KERNEL",
    "boot_args": "console=ttyS0 reboot=k panic=1 pci=off quiet init=/kit/fc-init.sh tade.uid=$(id -u)"
  },
  "drives": [
    { "drive_id": "root", "path_on_host": "$WORK/run/root.ext4", "is_root_device": true, "is_read_only": false },
    { "drive_id": "out", "path_on_host": "$WORK/run/out.ext4", "is_root_device": false, "is_read_only": false }
  ],
  "machine-config": { "vcpu_count": $VCPUS, "mem_size_mib": $MEM_MIB, "smt": false },
  "network-interfaces": [ { "iface_id": "eth0", "host_dev_name": "$TAP" } ]
}
EOF
  waited=$(quiet)
  load=$(cut -d' ' -f1-3 /proc/loadavg)
  log "run $name (waited ${waited}s for quiet; load $load)"
  s=$(date +%s)
  timeout 9000 "$FC" --no-api --config-file "$WORK/run/vm.json" --level Warning >"$d/console" 2>"$d/stderr" </dev/null
  rc=$?
  log "run $name finished in $(($(date +%s) - s))s, firecracker rc $rc"
  record firecracker rootfs "$rep" "$waited" "$load" "$d/console"
  # What work.sh wrote to /out — each step's log and vitest.json — read off the disk without mounting it.
  local file
  for file in $(debugfs -R 'ls -p /' "$WORK/run/out.ext4" 2>/dev/null | awk -F/ '$6 ~ /\.(log|json)$/ { print $6 }'); do
    debugfs -R "dump /$file $d/$file" "$WORK/run/out.ext4" 2>>"$d/dump.err" >/dev/null
  done
  [ -f "$d/vitest.json" ] || log "no vitest.json came out of $name: see its console"
  rm -rf "$WORK/run"
}

log "start; reps: $REPS; vm: $VCPUS vCPUs, $MEM_MIB MiB"
{
  echo "date: $(date -Is)"
  echo "host: $(hostname) $(uname -r)"
  grep -m1 'model name' /proc/cpuinfo
  grep MemTotal /proc/meminfo
  "$FC" --version | head -1
  echo "kernel: $(sha256sum "$KERNEL" | cut -d' ' -f1)"
  docker version --format 'docker: {{.Server.Version}}'
  echo "slice: $(cat /proc/self/cgroup)"
  echo "tade at: $(cat "$KIT/tade.sha")"
  echo "vm: $VCPUS vCPUs, $MEM_MIB MiB; runc-4cpu: --cpus $VCPUS --memory ${MEM_MIB}m"
} >"$OUT/env.txt" 2>&1

# Interleaved within each repetition, so a busy hour does not land on one runtime alone; plain runc once.
for rep in $(seq "$REPS"); do
  container runc-4cpu "$rep" --cpus "$VCPUS" --memory "${MEM_MIB}m"
  vm "$rep"
  [ "$rep" = 1 ] && container runc 1
done

log "done"
date -Is >"$OUT/DONE"
