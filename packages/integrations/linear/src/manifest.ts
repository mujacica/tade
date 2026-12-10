import { AGENT_SCOPES } from './api.ts'

// The Linear app a Tade Server is an agent as (design §8.2, §10): a private
// OAuth app of the owner's own workspace, made on Linear's page with this
// manifest filled in (schema `1.0.0`, as intake's read-only app is made), and
// installed once **as the app** (`actor=app`), which is what makes it somebody
// an issue can be delegated to and a comment can mention.
//
// It asks to read and write and for the two agent scopes (`AGENT_SCOPES`), and
// its webhook delivers **agent session events** to the server's one door
// (`/hooks/<name>`), signed with the webhook's secret (`HOOK_SECRETS.linear`).
// It allows the client-credentials grant, which is how the server holds the
// app's token without a refresh token that replaces itself (`api.ts`).
//
// **Unproven, because only Linear can show it**: that the manifest accepts
// `client_credentials` among its grants and `AgentSessionEvent` as a webhook
// resource type (`ASSUMED`, from the names the agent documentation and the
// webhook schema use), and that a client-credentials token answers as the app
// an `actor=app` install made.

export interface LinearAgentWant {
  /** Its name in the workspace: who people delegate to and mention. */
  name: string
  /** The server's public address: `https://next.tade.mujacic.com`. */
  home: string
}

/** Where installing the app sends the browser back: the desk, which ignores the code. */
export function linearAgentRedirect(home: string): string {
  return `${home.replace(/\/+$/, '')}/`
}

/** The manifest the app is made from. */
export function linearAgentManifest(want: LinearAgentWant): Record<string, unknown> {
  const home = want.home.replace(/\/+$/, '')
  return {
    $schema: 'https://linear.app/.well-known/oauth-app-manifest.schema.json',
    schemaVersion: '1.0.0',
    distribution: 'private',
    display: {
      description:
        'Your Tade Server, as an agent: delegate an issue or mention it, and it answers in the session, asks when it needs to, and links its pull request.',
    },
    developer: { name: 'Tade' },
    oauth: {
      client_name: clientNameOf(want.name),
      redirect_uris: [linearAgentRedirect(home)],
      grant_types: ['authorization_code', 'client_credentials'],
    },
    webhook: {
      enabled: true,
      url: `${home}/hooks/linear`,
      resourceTypes: ['AgentSessionEvent'],
    },
  }
}

/** Where a browser goes to make the app: Linear's own page, with the manifest filled in. */
export function linearAgentMakeUrl(want: LinearAgentWant): string {
  const manifest = encodeURIComponent(JSON.stringify(linearAgentManifest(want)))
  return `https://linear.app/settings/api/applications/new?manifest=${manifest}`
}

/**
 * Where a browser goes to install the app in the workspace, as the app
 * (`actor=app`) — once, by an admin of it. The code it comes back with is not
 * needed: the server holds the app's token by its client credentials.
 */
export function linearAgentInstallUrl(want: { clientId: string; home: string }): string {
  const query = new URLSearchParams({
    client_id: want.clientId,
    redirect_uri: linearAgentRedirect(want.home),
    response_type: 'code',
    scope: AGENT_SCOPES.join(','),
    actor: 'app',
  })
  return `https://linear.app/oauth/authorize?${query.toString()}`
}

/**
 * The app's name as Linear takes one: two to eighty characters, and never the
 * word "Linear" or an address in it, which its schema refuses.
 */
function clientNameOf(name: string): string {
  const named = name
    .replace(/https?:\/\/\S*/gi, '')
    .replace(/linear/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim()
  return named.length >= 2 ? named : 'Tade'
}
