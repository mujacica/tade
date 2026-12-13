// How much memory a machine has to spare, read the way its platform means it.
// On macOS `os.freemem()` is only the pages nobody holds at all, which a Mac
// keeps near none on purpose, so a machine with plenty to spare reads as full:
// what it uses is `vm_stat`'s. Shared by the resources strip (`machine.ts`)
// and a node's report (`@tade/node`'s `report.ts`), whose router would
// otherwise refuse every box on a Mac for "too little memory free".

/**
 * Memory used, out of what `vm_stat` prints, as Activity Monitor counts it:
 * what apps hold (anonymous pages, less the purgeable), what the kernel wired
 * down, and what the compressor occupies. Null where the page size or any of
 * those is missing — a macOS that prints something else says nothing rather
 * than a wrong figure.
 */
export function vmStatUsed(text: string): number | null {
  const page = /page size of (\d+) bytes/.exec(text)
  if (!page) return null
  const pages = (label: string): number | null => {
    const found = new RegExp(`^${label}:\\s+(\\d+)\\.?$`, 'm').exec(text)
    return found ? Number(found[1]) : null
  }
  const wired = pages('Pages wired down')
  const compressor = pages('Pages occupied by compressor')
  const anonymous = pages('Anonymous pages')
  const purgeable = pages('Pages purgeable') ?? 0
  if (wired === null || compressor === null || anonymous === null) return null
  return (Math.max(0, anonymous - purgeable) + wired + compressor) * Number(page[1])
}

/**
 * Memory free for a box: on macOS what `vm_stat` says is not in use, and
 * elsewhere `freemem` (Linux's `MemAvailable`). Where macOS's figure cannot be
 * read, `freemem` stands, which can only ever read as less room, never more.
 */
export function memoryFreeOf(
  platform: NodeJS.Platform,
  total: number,
  free: number,
  vmStat: string | null,
): number {
  if (platform !== 'darwin' || vmStat === null) return free
  const used = vmStatUsed(vmStat)
  return used === null ? free : Math.max(free, total - Math.min(used, total))
}
