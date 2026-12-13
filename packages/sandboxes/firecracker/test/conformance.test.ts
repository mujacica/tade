import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testSandboxProvider } from '@tade/sandboxes-core/conformance'
import { afterAll } from 'vitest'
import { FirecrackerProvider, INSTALLED } from '../src/index.ts'

// Real Firecracker, rootless, as a KVM node runs it: its release, guest kernel
// and image where the install script puts them, or in the folder
// `TADE_FIRECRACKER_LIB` names (a trial install by a user of its own, laid out
// as `fetch.sh` lays one out). Its boxes go under `TADE_FIRECRACKER_ROOT` where
// that is said: the suite's own temp root is in `/tmp`, a tmpfs on ipax, and a
// box's disk and a memory snapshot are the size of real ones. Where this
// machine has no KVM or no Firecracker,
// every case that needs a box is skipped with that reason, from the provider's
// own probe.
//
// Its boxes are held to two vCPUs and 1 GiB: the suite runs at most two
// at once (a snapshot and the box made from it), on a machine whose own boxes
// come first, and a memory snapshot is as big as the memory it keeps. The
// Node the suite asks to run is the image's own: no folder of this machine's,
// so not the one running the suite, is in a VM.
const lib = process.env.TADE_FIRECRACKER_LIB || INSTALLED
const root = mkdtempSync(join(process.env.TADE_FIRECRACKER_ROOT || tmpdir(), 'tade-fc-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

testSandboxProvider(
  'firecracker',
  () =>
    new FirecrackerProvider({
      root,
      firecracker: join(lib, 'firecracker'),
      kernel: join(lib, 'vmlinux'),
      rootfs: join(lib, 'rootfs.ext4'),
      limits: { cpus: 2, memoryBytes: 1024 ** 3 },
    }),
  { kept: [root], node: 'node' },
)
