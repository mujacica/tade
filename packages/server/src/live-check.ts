import { LinearApi } from '@tade/integrations-linear'

// The live check (`server-setup-simple.md` §2.2): a key that was accepted is
// not an app that works, so a connection is asked something the moment its
// keys are kept, and the answer is said under the press — what it proved, or
// why not. A check that cannot run says why; it is never a pass by default.

/** What one check proved: a line, and whether it worked. */
export interface Checked {
  ok: boolean
  said: string
}

export interface CheckOptions {
  fetch?: typeof fetch
  /** Linear's GraphQL and token addresses, where a test points them at a fake. */
  linear?: { graphql: string; token: string }
  /** Notion's API, where a test points it at a fake. */
  notion?: string
}

const why = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** Linear: a token minted for the app (or the one kept), and the workspace it is in read back. */
export async function checkLinear(
  auth: { clientId: string; clientSecret: string } | { token: string },
  opts: CheckOptions = {},
): Promise<Checked> {
  try {
    const api = new LinearApi(auth, {
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.linear ?? {}),
    })
    const got = await api.call('Viewer', 'query Viewer { viewer { id organization { id name } } }')
    const viewer = got.viewer as { organization?: { name?: string } } | undefined
    const org = viewer?.organization?.name
    return { ok: true, said: `Linear took it: Tade is the app${org ? ` in ${org}` : ''}.` }
  } catch (cause) {
    return { ok: false, said: `Linear did not take it: ${why(cause)}` }
  }
}

/** Notion: what the integration can read, counted. */
export async function checkNotion(token: string, opts: CheckOptions = {}): Promise<Checked> {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  try {
    const answer = await doFetch(`${opts.notion ?? 'https://api.notion.com'}/v1/search`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'notion-version': '2022-06-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ page_size: 100 }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await answer.json()) as {
      results?: unknown[]
      has_more?: boolean
      message?: string
    }
    if (!answer.ok)
      return {
        ok: false,
        said: `Notion did not take it (${answer.status}): ${body.message ?? ''}`.trim(),
      }
    const n = body.results?.length ?? 0
    return {
      ok: true,
      said:
        n === 0
          ? 'Notion took it, and nothing is shared with it yet: share pages with it (⋯ › Connections).'
          : `Notion took it: ${n}${body.has_more ? '+' : ''} ${n === 1 ? 'page' : 'pages'} shared.`,
    }
  } catch (cause) {
    return { ok: false, said: `Notion could not be asked: ${why(cause)}` }
  }
}
