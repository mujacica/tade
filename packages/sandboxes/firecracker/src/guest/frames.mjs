// The frames the guest agent and the client on the node speak over one vsock
// connection: four bytes of length, big-endian, then that many bytes of JSON.
// Bytes that are not text ride as base64 inside it. Plain JavaScript, with
// nothing imported but Node's own, because it runs in the guest under
// whatever Node the image has and on the node under the node's.

/** The most one frame may be: a whole file read back is sent in one. */
export const FRAME_MOST = 256 * 1024 * 1024

/** One frame, ready to write. */
export function frame(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length, 0)
  return Buffer.concat([head, body])
}

/**
 * A reader of frames off a stream: `onFrame` is called with each message as
 * it is whole, in order. A frame past `FRAME_MOST`, or one that is not JSON,
 * ends the stream with an error rather than being guessed at.
 */
export function readFrames(stream, onFrame) {
  let held = Buffer.alloc(0)
  stream.on('data', (chunk) => {
    held = held.length === 0 ? chunk : Buffer.concat([held, chunk])
    for (;;) {
      if (held.length < 4) return
      const size = held.readUInt32BE(0)
      if (size > FRAME_MOST) {
        stream.destroy(new Error(`a frame of ${size} bytes is past the ${FRAME_MOST} one may be`))
        return
      }
      if (held.length < 4 + size) return
      const body = held.subarray(4, 4 + size)
      held = held.subarray(4 + size)
      let message
      try {
        message = JSON.parse(body.toString('utf8'))
      } catch (cause) {
        stream.destroy(new Error(`a frame that is not JSON: ${cause.message}`))
        return
      }
      onFrame(message)
    }
  })
}
