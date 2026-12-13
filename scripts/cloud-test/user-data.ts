import { gzipSync } from 'node:zlib'

// What the borrowed machine is told when it first boots: the one-line install
// as cloud-init (design §10.3), with the script from this checkout rather than
// tade.sh's, so what is proved is what is about to be released.
//
// Two ways to say what to install. **A tarball** (`pnpm release --dry-run`'s
// `dist/tade-sh-X.tgz`, the default): the machine waits for it to arrive over
// ssh — written, then a `.done` beside it, so a half-copied file is never
// installed — and then installs. **A version** from npm: installed at once,
// for proving a release that is already out.
//
// The install's output goes to `INSTALL_LOG` and its exit status to
// `INSTALL_STATUS`, which is what the test waits for; the setup link goes to
// the serial console too, as §10.3 says a cloud install's does.

export const TARBALL = '/root/tade-sh.tgz'
export const TARBALL_DONE = `${TARBALL}.done`
export const SCRIPT = '/root/server-install.sh'
export const INSTALL_LOG = '/var/log/tade-install.log'
export const INSTALL_STATUS = '/var/log/tade-install.status'
/** How long the machine waits for the tarball, s: past any upload. */
export const TARBALL_WAIT_S = 1800

export type Install = { tarball: true } | { version: string }

/** Hetzner, and most clouds, take at most 32 KiB of user-data. */
export const USER_DATA_MOST = 32 * 1024

export function userData(script: string, install: Install): string {
  const packed = gzipSync(Buffer.from(script, 'utf8'), { level: 9 }).toString('base64')
  const from =
    'tarball' in install ? `--from ${TARBALL}` : `--version ${shellWord(install.version)}`
  const wait =
    'tarball' in install
      ? `i=0; while [ ! -e ${TARBALL_DONE} ] && [ $i -lt ${TARBALL_WAIT_S} ]; do i=$((i+5)); sleep 5; done; ` +
        `[ -e ${TARBALL_DONE} ] || { echo 'tade cloud test: no tarball came' >${INSTALL_LOG}; echo 97 >${INSTALL_STATUS}; exit 1; }; `
      : ''
  const run =
    `${wait}sh ${SCRIPT} ${from} >${INSTALL_LOG} 2>&1; echo $? >${INSTALL_STATUS}; ` +
    'cat /var/lib/tade-server/setup-url >/dev/console 2>/dev/null || true'
  const text = [
    '#cloud-config',
    'write_files:',
    `  - path: ${SCRIPT}`,
    '    permissions: "0700"',
    '    encoding: gz+b64',
    `    content: ${packed}`,
    'runcmd:',
    `  - [sh, -c, ${JSON.stringify(run)}]`,
    '',
  ].join('\n')
  if (Buffer.byteLength(text) > USER_DATA_MOST)
    throw new Error(
      `the user-data is ${Buffer.byteLength(text)} bytes, past the ${USER_DATA_MOST} a cloud takes`,
    )
  return text
}

/** A version as one shell word, or a refusal: it goes on a command line. */
function shellWord(version: string): string {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version))
    throw new Error(`${version} is not a version`)
  return version
}
