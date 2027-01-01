import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { rename } from '@tade/core/rename'
import { type Env, Session } from './session.ts'

// What each connector's tool does and takes.
//
// Claude Code's control protocol names a connector's tools and says which only
// read, and nothing else of them. Their words and inputs are said in one place,
// the request it would send a model. So it is started once more with a server on
// this machine as where it sends, given one word, and the request that comes is
// read for its `tools` and left unanswered. **Nothing goes to a model**, and
// nothing but `tools` is looked at: the request's headers hold the sign-in, and
// are never read, kept or passed on.
//
// Kept a day in Tade's home, one file an account, because a tool's inputs move
// rarely and one account's are 220 000 characters.

export interface Schema {
  description: string
  input: Record<string, unknown>
}
export type Schemas = Readonly<Record<string, Schema>>

const KEPT_MS = 24 * 60 * 60_000
/** How soon it is asked again for a tool it did not say: one meant for claude.ai's own page is never said. */
const AGAIN_MS = 10 * 60_000
const READ_MS = 45_000

/** Whether reading a file of ours failed because it is not there yet, or was cut short. */
export const notWhole = (err: unknown): boolean =>
  err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === 'ENOENT'

/** Where an account's are kept, by its folder. */
function schemasPath(home: string, account: string): string {
  const name = createHash('sha256').update(account).digest('hex').slice(0, 16)
  return join(home, 'connectors', `${name}.json`)
}

/** The connectors' tools in a request Claude Code wrote for a model. */
export function schemasIn(body: string): Schemas | null {
  let tools: unknown
  try {
    tools = (JSON.parse(body) as { tools?: unknown }).tools
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (!Array.isArray(tools)) return null
  const found = tools.flatMap((one): [string, Schema][] =>
    typeof one?.name === 'string' && one.name.startsWith('mcp__claude_ai_')
      ? [
          [
            one.name,
            {
              description: typeof one.description === 'string' ? one.description : '',
              input: one.input_schema ?? {},
            },
          ],
        ]
      : [],
  )
  return found.length > 0 ? Object.fromEntries(found) : null
}

/** Ask Claude Code itself: a start, one word to this machine, and what it would have said. */
export async function readSchemas(cwd: string, env: Env, timeoutMs = READ_MS): Promise<Schemas> {
  let heard: (schemas: Schemas) => void = () => {}
  const schemas = new Promise<Schemas>((resolve) => {
    heard = resolve
  })
  const server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      const found = schemasIn(Buffer.concat(parts).toString('utf8'))
      // The one with the tools in it is never answered: its process is ended instead.
      if (found) heard(found)
      else response.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  let session: Session | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    session = await Session.open(cwd, {
      ...env,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
      // Every tool in the request, rather than a search for them.
      ENABLE_TOOL_SEARCH: 'false',
    })
    session.say({ type: 'user', message: { role: 'user', content: 'x' } })
    return await Promise.race([
      schemas,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Claude Code did not say what its connectors take')),
          timeoutMs,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
    session?.close()
    server.closeAllConnections()
    server.close()
  }
}

/** An account's: what was kept, unless it is a day old or lacks one of `needed` and was not just read. */
export async function schemasOf(
  home: string,
  account: string,
  needed: readonly string[],
  now: number,
  read: () => Promise<Schemas>,
): Promise<Schemas> {
  const path = schemasPath(home, account)
  const kept = await readFile(path, 'utf8')
    .then((text) => JSON.parse(text) as { at: number; schemas: Schemas })
    .catch((err: unknown) => {
      // Not there yet, or not whole: it is asked again.
      if (notWhole(err)) return null
      throw err
    })
  const whole = kept && needed.every((one) => Object.hasOwn(kept.schemas, one))
  if (kept && now - kept.at < (whole ? KEPT_MS : AGAIN_MS)) return kept.schemas
  const schemas = await read()
  await mkdir(join(home, 'connectors'), { recursive: true, mode: 0o700 })
  const beside = `${path}.${process.pid}`
  await writeFile(beside, JSON.stringify({ at: now, schemas }), { mode: 0o600 })
  await rename(beside, path)
  return schemas
}
