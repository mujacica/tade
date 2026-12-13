import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// The bench setup's steps 1 and 2 (`bench/fetch.sh`), run for real in bash against a fake `curl` that serves
// files from a folder and writes down every URL it was asked for. No network, no root, no KVM: what is proved
// is that Firecracker is the pinned release and never "the latest", and that the guest kernel is held to the
// pinned sha256 and never trusted on first download.

const FETCH = join(import.meta.dirname, '../bench/fetch.sh')
const RELEASES = 'https://github.com/firecracker-microvm/firecracker/releases'
const BUCKET = 'https://s3.amazonaws.com/spec.ccfc.min'
const KEY = 'firecracker-ci/v1.18/x86_64/vmlinux-6.1.999'

const FAKE_CURL = `#!/bin/bash
out= url=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
echo "$url" >>"$FAKE_WEB/asked"
file="$FAKE_WEB/$(printf '%s' "$url" | tr -c 'A-Za-z0-9._-' '_')"
[ -f "$file" ] || exit 22
if [ -n "$out" ]; then cp "$file" "$out"; else cat "$file"; fi
`

let root: string
let web: string
let bin: string
let lib: string

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const serve = (url: string, bytes: string | Buffer) =>
  writeFileSync(join(web, url.replace(/[^A-Za-z0-9._-]/g, '_')), bytes)
const asked = () =>
  existsSync(join(web, 'asked')) ? readFileSync(join(web, 'asked'), 'utf8').trim().split('\n') : []

const run = (step: string, env: Record<string, string> = {}) =>
  spawnSync('bash', ['-c', `set -euo pipefail; . "$FETCH"; ${step}`], {
    encoding: 'utf8',
    env: {
      ...process.env,
      FETCH,
      FAKE_WEB: web,
      LIB_ROOT: lib,
      PATH: `${bin}:${process.env.PATH}`,
      ...env,
    },
  })

/** A release tarball shaped as Firecracker publishes one, and its sum beside it. */
const publishRelease = (version: string) => {
  const stage = join(root, 'stage')
  const inner = join(stage, `release-${version}-x86_64`)
  mkdirSync(inner, { recursive: true })
  writeFileSync(
    join(inner, `firecracker-${version}-x86_64`),
    `#!/bin/sh\necho Firecracker ${version}\n`,
  )
  const tgz = `firecracker-${version}-x86_64.tgz`
  const made = spawnSync('tar', ['-czf', join(root, tgz), '-C', stage, `release-${version}-x86_64`])
  expect(made.status).toBe(0)
  const bytes = readFileSync(join(root, tgz))
  serve(`${RELEASES}/download/${version}/${tgz}`, bytes)
  serve(`${RELEASES}/download/${version}/${tgz}.sha256.txt`, `${sha256(bytes)}  ${tgz}\n`)
}

/** The value fetch.sh pins for one of its constants, read out of the file itself. */
const pinned = (name: string) =>
  readFileSync(FETCH, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tade-fc-fetch-'))
  web = join(root, 'web')
  bin = join(root, 'bin')
  lib = join(root, 'lib')
  for (const dir of [web, bin, lib]) mkdirSync(dir)
  writeFileSync(join(bin, 'curl'), FAKE_CURL)
  chmodSync(join(bin, 'curl'), 0o755)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.skipIf(process.platform === 'win32')('the Firecracker bench’s setup', () => {
  it('installs the pinned release, checked against its published sum, and never asks for the latest', () => {
    const version = pinned('FIRECRACKER_RELEASE')
    expect(version).toMatch(/^v\d+\.\d+\.\d+$/)
    publishRelease(version as string)
    serve(`${RELEASES}/latest`, 'a newer one')

    const ran = run('install_firecracker; "$FC_LIB/firecracker"')
    expect(ran.stderr).not.toMatch(/did not/)
    expect(ran.status).toBe(0)
    expect(ran.stdout).toContain(`Firecracker ${version}`)
    expect(asked().some((url) => url.includes('/latest'))).toBe(false)
    expect(asked().every((url) => url.startsWith(`${RELEASES}/download/${version}/`))).toBe(true)
  })

  it('refuses a release whose tarball is not the one its sum names', () => {
    publishRelease('v1.18.0')
    serve(`${RELEASES}/download/v1.18.0/firecracker-v1.18.0-x86_64.tgz`, 'tampered')

    const ran = run('install_firecracker', { FIRECRACKER_VERSION: 'v1.18.0' })
    expect(ran.status).not.toBe(0)
    expect(existsSync(join(lib, 'firecracker-v1.18.0/firecracker'))).toBe(false)
  })

  it('pins one guest kernel by its key in the CI bucket and its sha256', () => {
    expect(pinned('GUEST_KERNEL_KEY')).toMatch(
      /^firecracker-ci\/v\d+\.\d+\/x86_64\/vmlinux-6\.1\.\d+$/,
    )
    expect(pinned('GUEST_KERNEL_SHA256')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('installs no guest kernel while none is pinned, rather than trusting the first download', () => {
    serve(`${BUCKET}/${KEY}`, 'a kernel')

    // As fetch.sh was before anybody checked one: nothing pinned.
    const ran = run('GUEST_KERNEL_KEY= GUEST_KERNEL_SHA256=; install_kernel', { KERNEL_KEY: KEY })
    expect(ran.status).not.toBe(0)
    expect(ran.stderr).toContain('No guest kernel is pinned')
    expect(asked()).toEqual([])
    expect(existsSync(join(lib, 'tade-firecracker/vmlinux'))).toBe(false)
  })

  it('installs the pinned kernel only when its sha256 is the pinned one', () => {
    serve(`${BUCKET}/${KEY}`, 'the kernel somebody checked')
    const good = run('install_kernel', {
      KERNEL_KEY: KEY,
      KERNEL_SHA256: sha256('the kernel somebody checked'),
    })
    expect(good.status).toBe(0)
    expect(readFileSync(join(lib, 'tade-firecracker/vmlinux'), 'utf8')).toBe(
      'the kernel somebody checked',
    )
    expect(asked()).toEqual([`${BUCKET}/${KEY}`])

    rmSync(join(lib, 'tade-firecracker/vmlinux'))
    serve(`${BUCKET}/${KEY}`, 'swapped in the bucket')
    const bad = run('install_kernel', {
      KERNEL_KEY: KEY,
      KERNEL_SHA256: sha256('the kernel somebody checked'),
    })
    expect(bad.status).not.toBe(0)
    expect(bad.stderr).toContain('not the pinned')
    expect(existsSync(join(lib, 'tade-firecracker/vmlinux'))).toBe(false)
    expect(existsSync(join(lib, 'tade-firecracker/vmlinux.new'))).toBe(false)
  })

  it('holds a kernel an older setup trusted on first download to the pin, and forgets what it trusted', () => {
    const fc = join(lib, 'tade-firecracker')
    mkdirSync(fc)
    writeFileSync(join(fc, 'vmlinux'), 'trusted on first download')
    writeFileSync(join(fc, 'PINNED'), `vmlinux ${sha256('trusted on first download')}\n`)
    serve(`${BUCKET}/${KEY}`, 'the kernel somebody checked')

    const ran = run('install_kernel', {
      KERNEL_KEY: KEY,
      KERNEL_SHA256: sha256('the kernel somebody checked'),
    })
    expect(ran.status).toBe(0)
    expect(readFileSync(join(fc, 'vmlinux'), 'utf8')).toBe('the kernel somebody checked')
    expect(existsSync(join(fc, 'PINNED'))).toBe(false)
  })
})
