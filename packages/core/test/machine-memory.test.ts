import { describe, expect, it } from 'vitest'
import { memoryFreeOf, vmStatUsed } from '../src/machine-memory.ts'

// A Mac's `freemem` is the pages nobody holds at all — here 5687 of them, about
// 93 MB on a 32 GB machine with gigabytes to spare — and a node reporting it had
// every box refused by its router for "too little memory free".

const PAGE = 16384
const VM_STAT = `Mach Virtual Memory Statistics: (page size of ${PAGE} bytes)
Pages free:                                     5687.
Pages active:                                 447190.
Pages inactive:                               441897.
Pages wired down:                             374072.
Pages purgeable:                                   4.
Anonymous pages:                              561314.
Pages occupied by compressor:                1028222.
`
const TOTAL = 32 * 1024 ** 3
const USED = (561314 - 4 + 374072 + 1028222) * PAGE
const FREEMEM = 5687 * PAGE

describe('memory free for a box', () => {
  it('is what vm_stat says is not in use on a Mac, not the pages nobody holds', () => {
    expect(vmStatUsed(VM_STAT)).toBe(USED)
    expect(memoryFreeOf('darwin', TOTAL, FREEMEM, VM_STAT)).toBe(TOTAL - USED)
    expect(memoryFreeOf('darwin', TOTAL, FREEMEM, VM_STAT)).toBeGreaterThan(FREEMEM * 10)
  })

  it('is freemem on Linux, where it is MemAvailable', () => {
    expect(memoryFreeOf('linux', TOTAL, 4 * 1024 ** 3, VM_STAT)).toBe(4 * 1024 ** 3)
  })

  it('falls back to freemem on a Mac whose vm_stat could not be read or placed, never more room', () => {
    expect(memoryFreeOf('darwin', TOTAL, FREEMEM, null)).toBe(FREEMEM)
    expect(memoryFreeOf('darwin', TOTAL, FREEMEM, 'Pages free: 12.')).toBe(FREEMEM)
  })
})
