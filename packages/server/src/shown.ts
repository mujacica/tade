import { createReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { bodyOf, send } from '@tade/protocol/serve'
import type { Previews } from './previews.ts'
import type { Recordings } from './recordings.ts'

// What a task's box showed, on the desk (design §14.3 #9, §14.2): its
// previews and its recordings, listed on the task's page, a preview entered
// from there and a recording played there. Every route is a device's session
// as `Authorization: Bearer`, as the desk's own are, and answers only about a
// task the person may read — another's is answered as one with nothing shown,
// so its existence is not told either.

/** A task's id, as a route names one. */
const TASK = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,99}$/i

export interface ShownDeps {
  /** The person a request's bearer session is, while they use the server; null otherwise. */
  userOf(req: IncomingMessage): string | null
  mayRead(user: string, task: string): Promise<boolean>
  previews: Previews
  recordings: Recordings
}

/** Answer one of the routes about what a task's box showed; false where it is none of them. */
export async function shownRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: ShownDeps,
): Promise<boolean> {
  const path = url.pathname
  const get = req.method === 'GET'
  const post = req.method === 'POST'
  const listing = get && path === '/v1/shown'
  const entering = post && path === '/v1/previews/enter'
  const closing = post && path === '/v1/previews/close'
  const playing = get && path.startsWith('/v1/recordings/')
  if (!listing && !entering && !closing && !playing) return false
  const user = deps.userOf(req)
  if (user === null) {
    send(res, 401, { why: 'not signed in' })
    return true
  }
  if (listing) {
    const task = url.searchParams.get('task') ?? ''
    if (!TASK.test(task) || !(await deps.mayRead(user, task))) {
      send(res, 200, { previews: [], recordings: [] })
      return true
    }
    const [previews, recordings] = await Promise.all([
      deps.previews.of(task),
      deps.recordings.of(task),
    ])
    send(res, 200, {
      previews: previews.map(({ id, port, label, url: at, opened }) => ({
        id,
        port,
        label,
        url: at,
        opened,
      })),
      recordings: recordings.map(({ id, label, files, kept }) => ({ id, label, files, kept })),
    })
    return true
  }
  if (entering || closing) {
    const body = await bodyOf(req)
    const id = typeof body?.preview === 'string' ? body.preview : ''
    if (entering) {
      try {
        send(res, 200, { at: await deps.previews.enter(user, id) })
      } catch (cause) {
        send(res, 404, { why: (cause as Error).message })
      }
      return true
    }
    const one = (await deps.previews.open()).get(id)
    if (!one || !(await deps.mayRead(user, one.task))) {
      send(res, 404, { why: `there is no preview ${id} of yours open` })
      return true
    }
    await deps.previews.close(id, `closed by ${user} on the desk`)
    send(res, 200, { closed: id })
    return true
  }
  // `/v1/recordings/<id>/<name>?task=<project>/<task>`: one file, played in the page.
  const [id = '', name = '', ...more] = path.slice('/v1/recordings/'.length).split('/')
  const task = url.searchParams.get('task') ?? ''
  const file =
    more.length === 0 && TASK.test(task) && (await deps.mayRead(user, task))
      ? await deps.recordings.file(task, id, decodeURIComponent(name))
      : null
  if (!file) {
    send(res, 404, { why: 'there is no such recording of yours' })
    return true
  }
  res.writeHead(200, {
    'content-type': file.type,
    'content-length': String(file.bytes),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    // Played or saved, never a page of the desk's origin.
    'content-security-policy': "default-src 'none'; sandbox",
    'content-disposition': file.type.startsWith('application/') ? 'attachment' : 'inline',
  })
  createReadStream(file.path).pipe(res)
  return true
}
