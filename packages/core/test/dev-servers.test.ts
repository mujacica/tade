import { describe, expect, it } from 'vitest'
import { devServerPorts, devServerUrl } from '../src/dev-servers.ts'

describe('devServerPorts', () => {
  it('keeps the ports dev servers are told to use, sorted and each once', () => {
    expect(devServerPorts([5173, 3000, 8080, 3000, 4321, 6006, 8000])).toEqual([
      3000, 4321, 5173, 6006, 8000, 8080,
    ])
  })

  it('names the task’s own PORT first when it is listening', () => {
    expect(devServerPorts([3000, 8080, 5173, 3000], 5173)).toEqual([5173, 3000, 8080])
    expect(devServerPorts([3000, 8080], 5173)).toEqual([3000, 8080])
    // An OS-handed-out port is still a page when Tade explicitly assigned it.
    expect(devServerPorts([3000, 64_853], 64_853)).toEqual([64_853, 3000])
  })

  it('leaves out the system’s ports and the ones an OS hands out', () => {
    expect(devServerPorts([22, 80, 443, 1023, 32_768, 49_152, 60_185, 65_535])).toEqual([])
    expect(devServerPorts([1024, 32_767])).toEqual([1024, 32_767])
  })

  it('leaves out what a dev setup listens on and never serves a page from', () => {
    expect(devServerPorts([5432, 6379, 3306, 27_017, 9229, 24_678, 5173])).toEqual([5173])
  })

  it('is nothing for nothing, and for what is not a port', () => {
    expect(devServerPorts([])).toEqual([])
    expect(devServerPorts([Number.NaN, 3000.5, -1, 65_536], 65_536)).toEqual([])
  })
})

describe('devServerUrl', () => {
  it('is where a browser on this machine finds it', () => {
    expect(devServerUrl(5173)).toBe('http://localhost:5173')
  })
})
