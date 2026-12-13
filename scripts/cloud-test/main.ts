import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CLOUD, git, ROOT } from '../release/repo.ts'
import { VM_DEFAULTS, VM_PROVIDERS } from './providers.ts'
import { cloudTest } from './run.ts'
import { runKey, sshReach } from './ssh.ts'
import type { Install } from './user-data.ts'

// `pnpm cloud-test [--provider hetzner] [--tarball dist/tade-sh-X.tgz | --version X.Y.Z]
//                  [--image …] [--size …] [--region …]`
//
// Borrows a machine, installs Tade Server on it with the one line, becomes its
// owner, gives it back, and writes the receipt `pnpm release` reads
// (`CLOUD`, `cloudTrouble`). Costs a few cents of the cloud's and no model's:
// nothing on the machine is given a key. The tarball is what
// `pnpm release X.Y.Z --dry-run` left in `dist/`, the newest by default.

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}

function newestTarball(): string {
  const dist = join(ROOT, 'dist')
  let names: string[]
  try {
    names = readdirSync(dist)
  } catch (cause) {
    throw new Error(
      `no dist/ (${(cause as Error).message}): run pnpm release X.Y.Z --dry-run first`,
    )
  }
  const found = names.filter((name) => /^tade-sh-.+\.tgz$/.test(name)).sort()
  const last = found.at(-1)
  if (!last) throw new Error('no tade-sh tarball in dist/: run pnpm release X.Y.Z --dry-run first')
  return join(dist, last)
}

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const provider = option(args, '--provider') ?? 'hetzner'
  const make = VM_PROVIDERS[provider]
  const defaults = VM_DEFAULTS[provider]
  if (!make || !defaults) {
    process.stderr.write(`no provider ${provider}: ${Object.keys(VM_PROVIDERS).join(', ')}\n`)
    return 2
  }
  const version = option(args, '--version')
  const install: Install = version ? { version } : { tarball: true }
  const tarball = version ? undefined : (option(args, '--tarball') ?? newestTarball())
  const commit = git(['rev-parse', 'HEAD'])
  const key = await runKey()
  try {
    const outcome = await cloudTest({
      vm: make(process.env),
      reach: (machine) => sshReach(machine, key),
      sshKey: key.publicKey,
      script: readFileSync(join(ROOT, 'scripts', 'server-install.sh'), 'utf8'),
      install,
      ...(tarball ? { tarball } : {}),
      name: `tade-cloud-test-${commit.slice(0, 8)}-${Date.now().toString(36)}`,
      image: option(args, '--image') ?? defaults.image,
      size: option(args, '--size') ?? defaults.size,
      region: option(args, '--region') ?? defaults.region,
      say: (line) => process.stdout.write(`${line}\n`),
    })
    mkdirSync(dirname(CLOUD), { recursive: true })
    writeFileSync(
      CLOUD,
      `${JSON.stringify(
        {
          commit,
          ok: outcome.ok,
          at: new Date().toISOString(),
          provider,
          installed: version ?? tarball,
          returned: outcome.returned,
          steps: outcome.steps,
        },
        null,
        2,
      )}\n`,
    )
    process.stdout.write(
      outcome.ok
        ? `\nThe cloud install test passed against ${commit.slice(0, 8)}; the receipt is ${CLOUD}.\n`
        : `\nThe cloud install test failed; its steps are in ${CLOUD}.\n`,
    )
    if (!outcome.returned)
      process.stderr.write(`A machine is still lent at ${provider}: give it back by hand.\n`)
    return outcome.ok ? 0 : 1
  } finally {
    key.remove()
  }
}

process.exitCode = await main()
