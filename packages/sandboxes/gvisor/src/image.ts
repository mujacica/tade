import { existsSync, lstatSync, mkdirSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isInside } from '@tade/core'
import { isMissing } from '@tade/sandboxes-core'
import { type Bind, EGRESS_DIR_INSIDE } from './runsc.ts'

// The image a box starts from, on a machine with no image built yet: a root
// folder of its own holding a few files, with the machine's programs bound in
// read-only and nothing else of the machine's.
//
// Phase 1's image. Built images — a project's environment, its dependencies
// installed once, snapshots — are phase 4's (design §14.2, and the gVisor
// spike moved Firecracker there). What a box gets here is `/usr` (every
// program and library the machine has, and `/usr/local`), the folder Node is
// in where it is not under `/usr`, the CA certificates its HTTPS needs through
// the egress proxy's tunnels, and the `alternatives` links Debian's programs
// are reached through. **Never a home, never `/etc` whole, never `/var`**:
// whatever the node's user can read that is not one of those, a box cannot.
//
// The root always has a passwd entry for the user work runs as (root, which
// is the node's own user outside — see `ociSpec`). Without one, Node's
// `os.userInfo()` fails with `uv_os_get_passwd ENOENT`, which is how the
// spike's container failed Tade's `own-home.test.ts`.

export interface HostImage {
  /** The root folder: the image itself. */
  root: string
  /** What is bound into every box from it, read-only. */
  binds: Bind[]
}

const PASSWD = 'root:x:0:0:root:/root:/bin/sh\n'
const GROUP = 'root:x:0:\n'
/** The usrmerge links every Debian and Ubuntu root has since 12 and 22.04. */
const MERGED = ['bin', 'sbin', 'lib', 'lib64', 'lib32', 'libx32'] as const

/**
 * The image at `root`, made if it is not there yet. Safe to call again: it
 * only adds what is missing, and never writes into what a box has changed,
 * which lives in that box's overlay, not here.
 */
/** The image's own folders, made in every image. */
const FOLDERS = ['etc', 'tmp', 'root', 'work', 'run/tade', 'proc', 'dev', 'sys', 'usr', 'home']

export function hostImage(root: string, extra: { node?: string } = {}): HostImage {
  for (const dir of FOLDERS) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  for (const name of MERGED) {
    const at = join(root, name)
    if (!existsSync(`/usr/${name}`) || isThere(at)) continue
    symlinkSync(`usr/${name}`, at)
  }
  const files: Record<string, string> = {
    'etc/passwd': PASSWD,
    'etc/group': GROUP,
    'etc/hosts': '127.0.0.1 localhost\n::1 localhost\n',
    'etc/nsswitch.conf': 'passwd: files\ngroup: files\nhosts: files dns\n',
  }
  for (const [path, body] of Object.entries(files)) {
    const at = join(root, path)
    if (!existsSync(at)) writeFileSync(at, body)
  }
  // The egress folder's mount point, here rather than made by runsc (`EGRESS_DIR_INSIDE`).
  mkdirSync(join(root, EGRESS_DIR_INSIDE), { recursive: true })
  const binds: Bind[] = [{ source: '/usr' }]
  for (const etc of ['/etc/ssl', '/etc/alternatives', '/etc/ca-certificates']) {
    if (existsSync(etc)) {
      mkdirSync(join(root, etc), { recursive: true })
      binds.push({ source: etc })
    }
  }
  // Node where it is not under /usr: a user's own install, as on ipax.
  const node = extra.node ?? dirname(dirname(process.execPath))
  if (!node.startsWith('/usr/')) {
    mkdirSync(join(root, node), { recursive: true })
    binds.push({ source: node })
  }
  return { root, binds }
}

function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (cause) {
    if (isMissing(cause)) return false
    throw cause
  }
}

/**
 * Where a folder the node shares with a box (`SandboxSpec.shared`) is mounted
 * in the image. Made as the image's own are, since a box's root is never
 * where a mount point is made.
 */
export function makeMountPoint(root: string, path: string): void {
  mkdirSync(join(root, path), { recursive: true })
}

/**
 * A box's mount point taken out of the image when it is gone, and every
 * folder above it left empty by that — never one of the image's own, nor one
 * above them, nor a mount point another box still has (`kept`). A folder that
 * is not empty holds something somebody else made, and stops it there.
 */
export function dropMountPoint(image: HostImage, path: string, kept: ReadonlySet<string>): void {
  const own = [
    ...FOLDERS.map((dir) => `/${dir}`),
    EGRESS_DIR_INSIDE,
    ...image.binds.map((bind) => bind.destination ?? bind.source),
  ]
  const imageNeeds = (at: string) => own.some((one) => isInside(one, at, 'posix'))
  // Never a folder at the top of the root: those are the image's shape.
  for (let at = path; dirname(at) !== '/' && at !== '/'; at = dirname(at)) {
    if (kept.has(at) || imageNeeds(at)) return
    try {
      rmdirSync(join(image.root, at))
    } catch (cause) {
      if (isMissing(cause)) continue
      if ((cause as NodeJS.ErrnoException).code === 'ENOTEMPTY') return
      throw cause
    }
  }
}
