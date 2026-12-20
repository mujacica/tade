import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunOptions, RunResult } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { CLOUDFLARED_DIR, TunnelLogin } from '../src/tunnel-login.ts'

// Signing in to Cloudflare with `cloudflared tunnel login` (`tunnel-login.ts`):
// its link handed to the desk as cloudflared prints it, its certificate kept
// in the server's home, and the zone's API token read out of it for
// `makeTunnel`. cloudflared is a stand-in that prints and writes what the real
// one does; never a real account.

/** The certificate as cloudflared writes it: a PEM block of base64 JSON. */
const certOf = (apiToken: string) =>
  [
    '-----BEGIN PRIVATE KEY-----',
    'FAKE',
    '-----END PRIVATE KEY-----',
    '-----BEGIN ARGO TUNNEL TOKEN-----',
    Buffer.from(JSON.stringify({ zoneID: 'z1', accountID: 'a1', apiToken })).toString('base64'),
    '-----END ARGO TUNNEL TOKEN-----',
    '',
  ].join('\n')

/** cloudflared: prints its link, then — once `authorise` is called — writes the certificate and ends. */
function standIn(home: string) {
  let authorise: () => void = () => {}
  const asked: string[][] = []
  const run = (
    command: string,
    args: readonly string[],
    options: RunOptions,
  ): Promise<RunResult> => {
    asked.push([command, ...args])
    options.onOutput?.(
      'Please open the following URL and log in with your Cloudflare account:\n\nhttps://dash.cloudflare.com/argotunnel?aud=&callback=https%3A%2F%2Flogin.cloudflareaccess.org%2Fabc\n\nLeave cloudflared running to download the cert automatically.\n',
    )
    return new Promise((done) => {
      authorise = () => {
        writeFileSync(
          join(home, CLOUDFLARED_DIR, 'cert.pem'),
          certOf('cf-zone-token-FAKE-0123456789abcdef'),
        )
        done({ code: 0, stdout: '', stderr: '', missing: false, timedOut: false })
      }
    })
  }
  return { run, asked, authorise: () => authorise() }
}

describe('signing in to Cloudflare', () => {
  it('hands on the link cloudflared prints, keeps its certificate in the home, and reads the zone’s token from it', async () => {
    const home = tmp('tade-tunnel-login-')
    const cf = standIn(home)
    const login = new TunnelLogin({ home, run: cf.run })
    expect(login.state()).toBeNull()
    const started = await login.start()
    expect(started).toMatchObject({
      state: 'waiting',
      open: expect.stringMatching(/^https:\/\/dash\.cloudflare\.com\/argotunnel\?/),
    })
    expect(cf.asked[0]).toEqual([
      'cloudflared',
      'tunnel',
      '--origincert',
      join(home, CLOUDFLARED_DIR, 'cert.pem'),
      'login',
    ])
    // Its folder is the server's alone.
    expect(statSync(join(home, CLOUDFLARED_DIR)).mode & 0o777).toBe(0o700)
    cf.authorise()
    await new Promise((done) => setImmediate(done))
    expect(login.state()).toMatchObject({ state: 'done' })
    expect(login.token()).toBe('cf-zone-token-FAKE-0123456789abcdef')
    // A server started again knows it is signed in, from the certificate it kept.
    expect(new TunnelLogin({ home, run: cf.run }).state()).toMatchObject({ state: 'done' })
  })

  it('says why where cloudflared is not on the machine, and where nothing is kept yet', async () => {
    const home = tmp('tade-tunnel-login-')
    const login = new TunnelLogin({
      home,
      run: async () => ({
        code: 127,
        stdout: '',
        stderr: 'not found',
        missing: true,
        timedOut: false,
      }),
    })
    const started = await login.start()
    expect(started).toMatchObject({
      state: 'failed',
      why: expect.stringContaining('install the server with --tunnel'),
    })
    expect(() => login.token()).toThrow('sign in to Cloudflare first')
    mkdirSync(join(home, CLOUDFLARED_DIR), { recursive: true })
    writeFileSync(
      join(home, CLOUDFLARED_DIR, 'cert.pem'),
      '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n',
    )
    expect(() => login.token()).toThrow('carries no tunnel token')
  })
})
