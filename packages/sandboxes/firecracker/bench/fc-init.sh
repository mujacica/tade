#!/bin/sh
# The bench's guest init: what Docker gives the spike's containers, given by
# hand — /proc, /sys, /dev, a /tmp, a network to the registry (the tap the
# setup made, NATed out), the second disk at /out for the logs and vitest's
# report — and then the spike's own `work.sh`, as the same uid the containers
# ran as (tade-server's, with no passwd entry, as there), its RESULT lines on
# the serial console the bench reads. Then the VM is ended.
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev
mkdir -p /dev/pts /dev/shm
mount -t devpts -o newinstance,ptmxmode=0666 devpts /dev/pts
mount -t tmpfs tmpfs /dev/shm
mount -t tmpfs -o mode=1777 tmpfs /tmp
mount -t cgroup2 cgroup2 /sys/fs/cgroup 2>/dev/null
hostname spike
ip link set lo up
ip addr add 172.31.250.2/30 dev eth0
ip link set eth0 up
ip route add default via 172.31.250.1
echo 'nameserver 1.1.1.1' > /etc/resolv.conf
mount /dev/vdb /out
chmod 1777 /out
uid=$(sed -n 's/.*tade.uid=\([0-9]*\).*/\1/p' /proc/cmdline)
echo "BENCH vcpus=$(nproc) mem=$(grep MemTotal /proc/meminfo | tr -s ' ') kernel=$(uname -r)"
setpriv --reuid="${uid:-995}" --regid="${uid:-995}" --clear-groups /kit/work.sh /work
sync
umount /out
echo "BENCH done"
reboot -f
