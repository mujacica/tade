import { isIPv4, isIPv6, type Socket, connect as tcp } from 'node:net'

// Where a tunnel may go, and how it gets there.
//
// **Every address a name resolves to must be public**, and the one dialled is
// one of those checked — never a second lookup, which is how a name that
// rebinds to 127.0.0.1 or the metadata address between the check and the dial
// gets in.
//
// **Happy eyeballs** (RFC 8305): the egress spike dialled a name's first
// address, which on ipax was IPv6, so a node with no IPv6 route would have
// failed every tunnel. Addresses are tried alternating families, the first
// at once and each next one 250 ms after the one before unless it has
// already failed; the first to connect wins and the rest are closed.

/** Not loopback, private, link-local (the metadata address), CGNAT, multicast, reserved or unspecified. */
export function isPublic(address: string): boolean {
  if (isIPv4(address)) {
    const [a, b] = address.split('.').map(Number) as [number, number]
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 100 && b >= 64 && b <= 127) return false
    // Benchmarking and the documentation ranges are nobody's server.
    if (a === 198 && (b === 18 || b === 19)) return false
    return true
  }
  if (!isIPv6(address)) return false
  const x = address.toLowerCase()
  if (x === '::' || x === '::1') return false
  if (/^::ffff:/.test(x)) {
    const v4 = x.slice(7)
    return isIPv4(v4) ? isPublic(v4) : false
  }
  // Unique local, link-local, multicast, the documentation range, and NAT64's
  // well-known prefix, which reaches IPv4 addresses nobody here checked.
  if (/^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff')) return false
  if (x.startsWith('2001:db8:') || x.startsWith('64:ff9b:')) return false
  return true
}

/** RFC 8305 §4: alternate the families, starting with the one the resolver put first. */
export function interleave(addresses: readonly { address: string; family: number }[]): string[] {
  const first = addresses[0]?.family
  const a = addresses.filter((one) => one.family === first).map((one) => one.address)
  const b = addresses.filter((one) => one.family !== first).map((one) => one.address)
  const out: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== undefined) out.push(a[i] as string)
    if (b[i] !== undefined) out.push(b[i] as string)
  }
  return out
}

/** How long to give an address before trying the next one beside it. */
export const ATTEMPT_DELAY_MS = 250

export interface Dialled {
  socket: Socket
  address: string
}

/**
 * The first of `addresses` to connect, the others abandoned. Rejects with
 * every address's failure where none does, or when `timeoutMs` passes first.
 */
export function happyEyeballs(
  addresses: readonly string[],
  port: number,
  options: { timeoutMs?: number; delayMs?: number; connect?: typeof tcp } = {},
): Promise<Dialled> {
  const connect = options.connect ?? tcp
  const delay = options.delayMs ?? ATTEMPT_DELAY_MS
  return new Promise((resolve, reject) => {
    if (addresses.length === 0) {
      reject(new Error('there is no address to dial'))
      return
    }
    const trying = new Set<Socket>()
    const failed: string[] = []
    let next = 0
    let done = false
    let timer: NodeJS.Timeout | null = null
    const overall = setTimeout(
      () => finish(null, new Error(`no address answered in ${options.timeoutMs ?? 10_000} ms`)),
      options.timeoutMs ?? 10_000,
    )
    const finish = (won: Dialled | null, cause?: Error) => {
      if (done) return
      done = true
      clearTimeout(overall)
      if (timer) clearTimeout(timer)
      for (const one of trying) if (one !== won?.socket) one.destroy()
      if (won) resolve(won)
      else reject(cause)
    }
    const attempt = () => {
      if (done || next >= addresses.length) return
      const address = addresses[next++] as string
      const socket = connect({ host: address, port })
      trying.add(socket)
      socket.once('connect', () => finish({ socket, address }))
      socket.once('error', (cause) => {
        trying.delete(socket)
        failed.push(`${address}: ${cause.message}`)
        if (done) return
        if (next < addresses.length) {
          // A failure starts the next one at once rather than after the delay.
          if (timer) clearTimeout(timer)
          attempt()
        } else if (trying.size === 0) {
          finish(null, new Error(`every address failed: ${failed.join('; ')}`))
        }
      })
      if (next < addresses.length) {
        if (timer) clearTimeout(timer)
        timer = setTimeout(attempt, delay)
      }
    }
    attempt()
  })
}
