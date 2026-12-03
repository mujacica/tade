// What was recorded, as the clip the machine reads (`voice.ts`): one channel,
// sixteen bits, sixteen thousand times a second, as base64.

export const RATE = 16_000
/** The longest that is recorded. */
export const MOST_MS = 120_000
const HEADER = 44

/** Samples between -1 and 1 as a clip. */
export function wavOf(samples) {
  const bytes = new DataView(new ArrayBuffer(HEADER + samples.length * 2))
  const words = (at, text) => {
    for (let n = 0; n < text.length; n++) bytes.setUint8(at + n, text.charCodeAt(n))
  }
  words(0, 'RIFF')
  bytes.setUint32(4, 36 + samples.length * 2, true)
  words(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 1, true)
  bytes.setUint32(24, RATE, true)
  bytes.setUint32(28, RATE * 2, true)
  bytes.setUint16(32, 2, true)
  bytes.setUint16(34, 16, true)
  words(36, 'data')
  bytes.setUint32(40, samples.length * 2, true)
  for (let n = 0; n < samples.length; n++) {
    const one = Math.max(-1, Math.min(1, samples[n]))
    bytes.setInt16(HEADER + n * 2, Math.round(one * 0x7fff), true)
  }
  return new Uint8Array(bytes.buffer)
}

/** Bytes as base64, a piece at a time: a whole clip is too many arguments for one call. */
export function base64Of(bytes) {
  const PIECE = 0x7ffe
  let out = ''
  for (let at = 0; at < bytes.length; at += PIECE) {
    out += btoa(String.fromCharCode(...bytes.subarray(at, at + PIECE)))
  }
  return out
}

/** Why this browser did not let the page listen, in words. */
export function micSaid(err) {
  const name = err?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The browser did not allow the microphone. Allow it for this page in the browser’s settings.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'This device has no microphone.'
  }
  if (name === 'NotReadableError') return 'Another app is using the microphone.'
  return 'The microphone could not be used.'
}

/** Why a page cannot listen at all, or `''`. */
export function cannotRecord(world) {
  if (world.isSecureContext !== true) {
    return 'The browser allows the microphone only on a secure page. Open this page over https.'
  }
  const has =
    typeof world.navigator?.mediaDevices?.getUserMedia === 'function' &&
    typeof world.MediaRecorder === 'function' &&
    typeof world.OfflineAudioContext === 'function'
  return has ? '' : 'This browser cannot record.'
}
