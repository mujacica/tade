#!/bin/sh
# The guest's first process in a Firecracker box (the kernel's `init=`). It sets
# up what a container runtime would — /proc, /sys, /dev, a /tmp and /run of the
# guest's own, loopback, a cgroup capping its processes — and then listens for
# the node: on vsock port `tade.agent`, one guest agent per connection
# (`agent.mjs`), and, where the box has a way out, a Unix socket at
# `tade.egress` whose every connection goes to vsock port `tade.egress_port`
# on the host, which Firecracker hands to the egress socket the node linked
# beside its vsock socket. There is no network device: that socket is the
# box's one way out.
#
# It stays the guest's PID 1, reaping what is orphaned, until the VM is
# stopped from outside.
set -u
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH

mount -t proc proc /proc 2>/dev/null
mount -t sysfs sysfs /sys 2>/dev/null
mount -t devtmpfs devtmpfs /dev 2>/dev/null
mkdir -p /dev/pts /dev/shm
mount -t devpts -o newinstance,ptmxmode=0666 devpts /dev/pts 2>/dev/null
mount -t tmpfs tmpfs /dev/shm 2>/dev/null
mount -t tmpfs -o mode=1777 tmpfs /tmp 2>/dev/null
mount -t tmpfs -o mode=0755 tmpfs /run 2>/dev/null
mount -t cgroup2 cgroup2 /sys/fs/cgroup 2>/dev/null
ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null
hostname box 2>/dev/null

arg() { # arg <name>: a `tade.<name>=` from the kernel's command line, or nothing
  for word in $(cat /proc/cmdline); do
    case "$word" in "tade.$1="*) echo "${word#*=}" ;; esac
  done
}

AGENT=$(arg agent)
EGRESS=$(arg egress)
EGRESS_PORT=$(arg egress_port)
PIDS=$(arg pids)

# Its process ceiling: everything the agent starts is in this cgroup.
if [ -n "$PIDS" ] && [ -d /sys/fs/cgroup ]; then
  echo +pids > /sys/fs/cgroup/cgroup.subtree_control 2>/dev/null
  mkdir -p /sys/fs/cgroup/box
  echo "$PIDS" > /sys/fs/cgroup/box/pids.max 2>/dev/null
  echo $$ > /sys/fs/cgroup/box/cgroup.procs 2>/dev/null
fi

mkdir -p /work /root

if [ -n "$EGRESS" ] && [ -n "$EGRESS_PORT" ]; then
  mkdir -p "$(dirname "$EGRESS")"
  socat "UNIX-LISTEN:$EGRESS,fork,unlink-early,mode=0666" "VSOCK-CONNECT:2:$EGRESS_PORT" &
fi

socat "VSOCK-LISTEN:${AGENT:-52},fork,reuseaddr" "EXEC:node /opt/tade/agent.mjs" &

# PID 1 reaps whatever is orphaned, for as long as the VM runs.
while :; do
  wait
  sleep 1
done
