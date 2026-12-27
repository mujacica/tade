import { request } from 'node:http'

// Firecracker's API: HTTP/1.1 over the Unix socket a Firecracker process
// listens on (`--api-sock`), JSON in and out. Each box is its own process and
// its own socket, so there is no daemon between the node and the VM.
//
// What is asked of it here is the documented surface and nothing else:
// `PUT /machine-config`, `/boot-source`, `/drives/<id>`, `/vsock`, `/actions`
// to boot; `PATCH /vm` to pause and resume; `PUT /snapshot/create` and
// `/snapshot/load` for memory snapshots; `GET /` for the instance's state.

/** How long one API call may take before it is said to have timed out. */
export const API_MS = 30_000

export interface Answered {
  status: number
  body: unknown
}

/** One call on a Firecracker API socket; thrown, in its words, where it answers with a fault. */
export async function call(
  socket: string,
  method: 'GET' | 'PUT' | 'PATCH',
  path: string,
  body?: unknown,
  ms = API_MS,
): Promise<Answered> {
  const answered = await send(socket, method, path, body, ms)
  if (answered.status >= 300) {
    const fault = (answered.body as { fault_message?: string } | null)?.fault_message
    throw new Error(
      `firecracker refused ${method} ${path}: ${fault ?? `it answered ${answered.status}`}`,
    )
  }
  return answered
}

function send(
  socket: string,
  method: string,
  path: string,
  body: unknown,
  ms: number,
): Promise<Answered> {
  const text = body === undefined ? '' : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(
      {
        // A socket belongs to one Firecracker process: never carry a keep-alive
        // connection across the exit and restart that replace that process.
        agent: false,
        socketPath: socket,
        method,
        path,
        headers: {
          Accept: 'application/json',
          ...(body === undefined
            ? {}
            : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }),
        },
        timeout: ms,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          let parsed: unknown = null
          try {
            parsed = raw === '' ? null : JSON.parse(raw)
          } catch (cause) {
            // Not JSON: what it said is the fault, as it said it.
            parsed = { fault_message: `${raw} (not JSON: ${(cause as Error).message})` }
          }
          resolve({ status: res.statusCode ?? 0, body: parsed })
        })
        res.on('error', reject)
      },
    )
    req.on('timeout', () =>
      req.destroy(
        new Error(`firecracker did not answer ${method} ${path} in ${Math.round(ms / 1000)} s`),
      ),
    )
    req.on('error', reject)
    req.end(text)
  })
}

/** The instance's state as Firecracker says it (`GET /`), or null where nothing answers. */
export async function stateOf(
  socket: string,
): Promise<'Running' | 'Paused' | 'Not started' | null> {
  try {
    const answered = await send(socket, 'GET', '/', undefined, 5_000)
    if (answered.status >= 300) return null
    const state = (answered.body as { state?: string } | null)?.state
    return state === 'Running' || state === 'Paused' || state === 'Not started' ? state : null
  } catch (cause) {
    // Nothing listening on its socket is a Firecracker that is gone; anything else is a look that failed.
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ECONNREFUSED' || code === 'ENOENT') return null
    throw cause
  }
}
