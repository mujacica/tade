import { deflateSync } from 'node:zlib'

// A real PNG of any size, made here: a Retina screenshot is 3000 px and more wide, and a test
// about pictures too large for a model needs one that decodes, not bytes that only start like one.

/** A `width` x `height` PNG, every pixel the colour `rgb`, with a stripe so it is not blank. */
export function png(width: number, height: number, rgb: [number, number, number] = [40, 44, 52]) {
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) {
    const stripe = x % 100 < 4
    row[1 + x * 3] = stripe ? 255 : rgb[0]
    row[2 + x * 3] = stripe ? 120 : rgb[1]
    row[3 + x * 3] = stripe ? 80 : rgb[2]
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // truecolour
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function crc32(bytes: Buffer): number {
  let crc = ~0
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

/** The width and height a PNG's header says. */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}
