import { randomBytes } from 'node:crypto'

// Jira with one paste and two words typed (`server-setup-simple.md` §2.3): the
// site and the account's email typed, its API token pasted. The account's id
// is read from `/rest/api/3/myself`, never copied out of a profile's address;
// and where the account administers the site, the server registers its own
// webhook (`POST /rest/webhooks/1.0/webhook`) with a secret it makes itself,
// so nothing is made by hand in Jira's settings. Where it does not, the row
// says what an admin presses there and keeps the secret for them to paste.

/** A refusal in a person's words, for under the press. */
export class JiraRefused extends Error {}

/** What connecting the account leaves to keep. */
export interface JiraConnected {
  site: string
  email: string
  token: string
  account: string
  /** The secret the webhook signs with: the server's own where it registered it. */
  secret: string
  /** Whether the server registered the webhook itself; false where an admin must. */
  registered: boolean
  /** What the account is called on the site, for the row. */
  name: string
}

/** The events the webhook is for: what the integration reads (`JiraIntegration`). */
export const JIRA_EVENTS = ['comment_created', 'jira:issue_updated'] as const

export interface JiraConnectingOptions {
  origin: () => string
  fetch?: typeof fetch
}

/** A site as Jira's API is reached at: https, the host alone. */
function siteOf(said: string): string {
  const withScheme = /^https?:\/\//.test(said) ? said : `https://${said}`
  if (!URL.canParse(withScheme)) throw new JiraRefused(`"${said}" is not a Jira site`)
  const url = new URL(withScheme)
  if (url.protocol !== 'https:') throw new JiraRefused('a Jira site is reached over https')
  return `https://${url.host}`
}

/**
 * Connect the account Tade is on a Jira site: its id read, and its webhook
 * registered where it may. Throws `JiraRefused` in words.
 */
export async function connectJira(
  opts: JiraConnectingOptions,
  said: { site: string; email: string; token: string },
): Promise<JiraConnected> {
  const origin = opts.origin()
  if (!origin.startsWith('https://'))
    throw new JiraRefused(
      'Jira sends its webhooks to a public https address: give this server a name first (Address)',
    )
  const site = siteOf(said.site.trim())
  const email = said.email.trim()
  const token = said.token.trim()
  if (!/^[^\s@]{1,128}@[^\s@]{1,253}$/.test(email))
    throw new JiraRefused('that is not an email address')
  if (!/^\S{16,512}$/.test(token))
    throw new JiraRefused('that is not the shape of a Jira API token')
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`
  const ask = async <T>(
    what: string,
    path: string,
    init?: RequestInit,
  ): Promise<{ status: number; body: T | null }> => {
    let answer: Response
    try {
      answer = await doFetch(`${site}${path}`, {
        ...init,
        headers: {
          authorization: auth,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        signal: AbortSignal.timeout(20_000),
      })
    } catch (cause) {
      throw new JiraRefused(
        `${new URL(site).host} could not be reached to ${what}: ${(cause as Error).message}`,
      )
    }
    const text = await answer.text()
    let body: T | null = null
    try {
      body = text.trim() === '' ? null : (JSON.parse(text) as T)
    } catch (cause) {
      throw new JiraRefused(
        `Jira's answer to ${what} was not JSON (${answer.status}): ${(cause as Error).message}`,
      )
    }
    return { status: answer.status, body }
  }
  const me = await ask<{ accountId?: unknown; displayName?: unknown; accountType?: unknown }>(
    'read who the account is',
    '/rest/api/3/myself',
  )
  if (me.status === 401 || me.status === 403)
    throw new JiraRefused(
      'Jira did not take that email and token: the token must be one the account itself made',
    )
  const account = typeof me.body?.accountId === 'string' ? me.body.accountId : ''
  if (me.status !== 200 || !account)
    throw new JiraRefused(`Jira did not say who the account is (${me.status})`)
  const name = typeof me.body?.displayName === 'string' ? me.body.displayName : account
  const secret = randomBytes(24).toString('hex')
  const may = await ask<{ permissions?: { ADMINISTER?: { havePermission?: unknown } } }>(
    'read whether the account administers the site',
    '/rest/api/3/mypermissions?permissions=ADMINISTER',
  )
  const admin = may.status === 200 && may.body?.permissions?.ADMINISTER?.havePermission === true
  if (!admin) return { site, email, token, account, secret, registered: false, name }
  const made = await ask('register the webhook', '/rest/webhooks/1.0/webhook', {
    method: 'POST',
    body: JSON.stringify({
      name: `Tade (${new URL(origin).hostname})`,
      url: `${origin}/hooks/jira`,
      events: [...JIRA_EVENTS],
      secret,
      excludeBody: false,
    }),
  })
  if (made.status !== 201 && made.status !== 200)
    throw new JiraRefused(
      `Jira would not register the webhook (${made.status}): an admin can make it by hand below`,
    )
  return { site, email, token, account, secret, registered: true, name }
}
