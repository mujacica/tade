import { crc32, deflateSync } from 'node:zlib'

// A PNG a test draws, as a browser would write one.

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const size = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([size, body, sum])
}

/** An RGB picture, each row written with the next of PNG's five filters. */
export function png(width: number, height: number, at: (x: number, y: number) => number): Buffer {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  head[9] = 2
  const line = width * 3
  const value = (x: number, y: number) => (x < 0 || y < 0 ? 0 : at(Math.floor(x / 3), y) + (x % 3))
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(line + 1)
    const filter = y % 5
    row[0] = filter
    for (let x = 0; x < line; x++) {
      const [a, b, c] = [value(x - 3, y), value(x, y - 1), x < 3 ? 0 : value(x - 3, y - 1)]
      const p = a + b - c
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      row[x + 1] = value(x, y) - ([0, a, b, (a + b) >> 1, paeth][filter] ?? 0)
    }
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
