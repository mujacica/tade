import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { VM_DEFAULTS } from '../scripts/cloud-test/providers.ts'
import { USER_DATA_MOST } from '../scripts/cloud-test/user-data.ts'

// The cloud install examples (design §10.3, phase 7): the cloud-init a person
// pastes into their own cloud, and the Terraform that hands it over. What can
// be held without a cloud is held here: the line it runs is the install
// script's, with flags the script takes, and it passes the script's own
// refusals on the smallest machine the examples make — run as a dry run against
// a folder standing for `/`, as `server-install.test.ts` runs it. No cloud is
// reached and Terraform is not run: what only a real cloud shows is the cloud
// install test's (`scripts/cloud-test`, before every release), on Hetzner.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/server-install.sh')
const CLOUD_INIT = join(ROOT, 'examples/cloud/cloud-init.yaml')
const TERRAFORM = ['hetzner', 'aws'].map((cloud) => ({
  cloud,
  text: readFileSync(join(ROOT, `examples/cloud/terraform/${cloud}/main.tf`), 'utf8'),
}))
const userData = readFileSync(CLOUD_INIT, 'utf8')

const scratch = mkdtempSync(join(tmpdir(), 'tade-cloud-examples-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** The arguments the cloud-init hands the install, read out of its one runcmd. */
function installArgs(): string[] {
  const line = /curl -fsSL (\S+) \| sh -s -- ([^>]+?) >/.exec(userData)
  if (!line) throw new Error('the cloud-init runs no install')
  expect(line[1]).toBe('https://tade.sh/server')
  return (line[2] as string).trim().split(/\s+/)
}

/** A machine as small as the examples make: 2 CPUs, 4 GB as a cloud counts it, its disk. */
function smallMachine() {
  const root = mkdtempSync(join(scratch, 'machine-'))
  mkdirSync(join(root, 'run/systemd/system'), { recursive: true })
  mkdirSync(join(root, 'proc'))
  mkdirSync(join(root, 'var/lib'), { recursive: true })
  writeFileSync(join(root, 'proc/cpuinfo'), 'processor\t: 0\n\nprocessor\t: 1\n')
  // A 4 GB VM reports a little under 4 GiB: what Hetzner's cx22 says.
  writeFileSync(join(root, 'proc/meminfo'), 'MemTotal:        3911996 kB\n')
  const bin = join(root, 'fake-bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'df'),
    `#!/bin/sh\necho 'Filesystem 1024-blocks Used Available Capacity Mounted on'\necho "/dev/sda1 39000000 2000000 37000000 6% /"\n`,
  )
  writeFileSync(
    join(bin, 'uname'),
    '#!/bin/sh\ncase "$1" in -m) echo x86_64 ;; *) echo Linux ;; esac\n',
  )
  writeFileSync(join(bin, 'getent'), '#!/bin/sh\nexit 2\n')
  for (const one of ['df', 'uname', 'getent']) chmodSync(join(bin, one), 0o755)
  return { root, bin }
}

describe('the cloud-init example', () => {
  it('is cloud-config a cloud takes, and runs the install once, writing where it went', () => {
    expect(userData.split('\n')[0]).toBe('#cloud-config')
    expect(Buffer.byteLength(userData)).toBeLessThan(USER_DATA_MOST)
    expect(userData.match(/curl -fsSL/g)).toHaveLength(1)
    // Where the cloud install test reads them, so both say the same places.
    expect(userData).toContain('>/var/log/tade-install.log 2>&1')
    expect(userData).toContain('>/var/log/tade-install.status')
    expect(userData).toContain('cat /var/lib/tade-server/setup-url >/dev/console')
  })

  it('says the initial setup link’s lifetime the same way in the cloud example and installer', () => {
    // The desk spends this secret on the owner's first passkey, not on a clock.
    const install = readFileSync(SCRIPT, 'utf8')
    for (const [where, text] of [
      ['cloud-init', userData],
      ['installer', install],
    ] as const) {
      expect(text, where).toContain('single-use, with no time limit')
      expect(text, where).not.toMatch(/single-use, thirty minutes|once, within the hour/)
    }
  })

  it('hands the install only flags it takes, and none that are the dev channel’s', () => {
    const usage = readFileSync(SCRIPT, 'utf8')
    for (const flag of installArgs().filter((one) => one.startsWith('--')))
      expect(usage, flag).toContain(`    ${flag})`)
    expect(installArgs()).not.toContain('--beside')
    expect(installArgs()).not.toContain('--channel')
  })

  it('passes the install’s refusals on the smallest machine the examples make, opening no port', () => {
    const on = smallMachine()
    const ran = spawnSync('/bin/sh', [SCRIPT, ...installArgs(), '--dry-run'], {
      encoding: 'utf8',
      env: { ...process.env, TADE_SERVER_ROOT: on.root, PATH: `${on.bin}:${process.env.PATH}` },
      timeout: 30_000,
    })
    expect(ran.stderr).toBe('')
    expect(ran.status).toBe(0)
    expect(ran.stdout).toContain(
      "for a quick tunnel's trycloudflare.com name (listening on 127.0.0.1:7480)",
    )
    expect(ran.stdout).toContain('It runs a quick tunnel as the unit tade-tunnel')
    expect(ran.stdout).not.toContain('Caddy')
    expect(ran.stdout.trimEnd().split('\n').at(-1)).toBe('Dry run: nothing was changed.')
  })
})

describe('the Terraform examples', () => {
  it('each hand the machine that cloud-init as it is', () => {
    for (const { cloud, text } of TERRAFORM)
      expect(text, cloud).toMatch(
        /user_data\s*=\s*file\("\$\{path\.module\}\/\.\.\/\.\.\/cloud-init\.yaml"\)/,
      )
  })

  it('let in ssh from where the person says and nothing else, with no default for where', () => {
    for (const { cloud, text } of TERRAFORM) {
      const ports = [...text.matchAll(/\b(?:port|from_port|to_port)\s*=\s*"?(\d+)"?/g)].map(
        (one) => one[1],
      )
      expect(new Set(ports.filter((one) => one !== '0')), cloud).toEqual(new Set(['22']))
      const from = /variable "ssh_from" \{[^}]*\}/s.exec(text)?.[0] ?? ''
      expect(from, cloud).not.toMatch(/default\s*=/)
      // Inbound is ssh alone: everything open to the world is outbound.
      const inbound = [...text.matchAll(/(?:ingress|direction\s*=\s*"in")[\s\S]*?\}/g)].map(
        (one) => one[0],
      )
      for (const rule of inbound) expect(rule, cloud).not.toContain('0.0.0.0/0')
    }
  })

  it('keep no credential: the provider’s own variables, never a variable here', () => {
    for (const { cloud, text } of TERRAFORM) {
      expect(text, cloud).not.toMatch(
        /variable "[^"]*(token|secret|password|key_id|access_key)[^"]*"/i,
      )
      expect(text, cloud).not.toMatch(/sensitive\s*=/)
    }
  })

  it('make Hetzner’s machine the one the cloud install test borrows, on the image it proves', () => {
    const hetzner = TERRAFORM.find((one) => one.cloud === 'hetzner')?.text ?? ''
    const type = /variable "server_type" \{[^}]*default\s*=\s*"([^"]+)"/s.exec(hetzner)?.[1]
    expect(type).toBe(VM_DEFAULTS.hetzner?.size)
    expect(hetzner).toContain(`image        = "${VM_DEFAULTS.hetzner?.image}"`)
  })

  it('give AWS’s machine more disk than the install takes, encrypted, and its metadata behind a token', () => {
    const aws = TERRAFORM.find((one) => one.cloud === 'aws')?.text ?? ''
    const size = Number(/volume_size\s*=\s*(\d+)/.exec(aws)?.[1])
    // The install refuses under 10 GiB free under /var/lib; the system takes a few of its own.
    expect(size).toBeGreaterThanOrEqual(20)
    expect(aws).toMatch(/encrypted\s*=\s*true/)
    expect(aws).toMatch(/http_tokens\s*=\s*"required"/)
  })
})
