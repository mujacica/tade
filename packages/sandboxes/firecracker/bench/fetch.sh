#!/bin/bash
# Steps 1 and 2 of setup-firecracker.sh, sourced by it: Firecracker and its guest kernel, both pinned here.
# Apart so `test/fetch.test.ts` can run them against a fake `curl` and a scratch LIB_ROOT, without root or KVM.
#
# Nothing is "the latest" and nothing is trusted on first download: the release is the one named below, checked
# against the sha256 it publishes beside it, and the guest kernel is the one key below, held to the sha256 below.
# Firecracker's CI bucket publishes no sum for its kernels, so the sum is written here by whoever checked it, and
# until it is, setup refuses rather than install a kernel nobody vouched for. To move either one, change it here,
# in a commit, after checking it; FIRECRACKER_VERSION, KERNEL_KEY and KERNEL_SHA256 override them for one run.

FIRECRACKER_RELEASE=v1.18.0
# The guest kernel in Firecracker's CI bucket (s3://spec.ccfc.min), as firecracker-ci/<v1.N>/x86_64/vmlinux-6.1.<patch>,
# and the sha256 of that object. The bucket has no folder past v1.15 (13 Dec 2026), so it is v1.15's 6.1 kernel:
# checked on ipax against the MD5 the bucket gives as its ETag (44d1aea84475e5bed0dd4f27ddfca550, one part), and
# booted there by Firecracker v1.18.0 through the whole sandbox conformance suite. Its config has vsock, ext4,
# virtio-blk, devpts and cgroup pids, and neither FUSE nor 9p (a folder bridge would need a kernel of its own).
GUEST_KERNEL_KEY=firecracker-ci/v1.15/x86_64/vmlinux-6.1.155
GUEST_KERNEL_SHA256=e20e46d0c36c55c0d1014eb20576171b3f3d922260d9f792017aeff53af3d4f2

LIB_ROOT=${LIB_ROOT:-/usr/local/lib}
FC_LIB=${FC_LIB:-$LIB_ROOT/tade-firecracker}

install_firecracker() {
  local version=${FIRECRACKER_VERSION:-$FIRECRACKER_RELEASE}
  case "$version" in v[0-9]*) ;; *) echo "Not a Firecracker release: $version" >&2; return 1 ;; esac
  local dir=$LIB_ROOT/firecracker-$version
  if [ ! -x "$dir/firecracker" ]; then
    local tmp base tgz
    tmp=$(mktemp -d)
    base=https://github.com/firecracker-microvm/firecracker/releases/download/$version
    tgz=firecracker-$version-x86_64.tgz
    curl -fsSL -o "$tmp/$tgz" "$base/$tgz" &&
      curl -fsSL -o "$tmp/$tgz.sha256.txt" "$base/$tgz.sha256.txt" &&
      (cd "$tmp" && sha256sum -c "$tgz.sha256.txt") &&
      tar -xzf "$tmp/$tgz" -C "$tmp" --no-same-owner &&
      mkdir -p "$dir" &&
      install -m 0755 "$tmp/release-$version-x86_64/firecracker-$version-x86_64" "$dir/firecracker" ||
      {
        rm -rf "$tmp"
        echo "Firecracker $version did not download, or did not match its published sha256." >&2
        return 1
      }
    rm -rf "$tmp"
  fi
  mkdir -p "$FC_LIB"
  ln -sfn "$dir/firecracker" "$FC_LIB/firecracker"
}

install_kernel() {
  local key=${KERNEL_KEY:-$GUEST_KERNEL_KEY} want=${KERNEL_SHA256:-$GUEST_KERNEL_SHA256} got
  if [ -z "$key" ] || [ -z "$want" ]; then
    echo "No guest kernel is pinned: set GUEST_KERNEL_KEY and GUEST_KERNEL_SHA256 in fetch.sh to one you" >&2
    echo "checked (or KERNEL_KEY and KERNEL_SHA256 for this run). Nothing is trusted on first download." >&2
    return 1
  fi
  mkdir -p "$FC_LIB"
  rm -f "$FC_LIB/PINNED" # what an older setup trusted on first download; the pin is above now
  # One installed before, by an older setup that trusted its first download, is held to the pin too.
  if [ -f "$FC_LIB/vmlinux" ]; then
    got=$(sha256sum "$FC_LIB/vmlinux" | cut -d' ' -f1)
    [ "$got" = "$want" ] && return 0
    echo "The installed guest kernel's sha256 is $got, not the pinned $want: fetching the pinned one." >&2
  fi
  curl -fsSL -o "$FC_LIB/vmlinux.new" "https://s3.amazonaws.com/spec.ccfc.min/$key" || {
    rm -f "$FC_LIB/vmlinux.new"
    echo "The guest kernel $key did not download." >&2
    return 1
  }
  got=$(sha256sum "$FC_LIB/vmlinux.new" | cut -d' ' -f1)
  if [ "$got" != "$want" ]; then
    rm -f "$FC_LIB/vmlinux.new"
    echo "The guest kernel's sha256 is $got, not the pinned $want." >&2
    return 1
  fi
  mv "$FC_LIB/vmlinux.new" "$FC_LIB/vmlinux"
  chmod 0644 "$FC_LIB/vmlinux"
  echo "kernel: $key ($got)"
}
