import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

// What the Install press runs, in a terminal in front of somebody:
// `install.mjs <folder> <version>`. Everything goes in that one folder, pinned
// by digest, and `ready` is written last. Run again, it carries on.

const PINNED = fileURLToPath(new URL('../install/', import.meta.url))
const PATCH = fileURLToPath(new URL('./patch.py', import.meta.url))
const FROM = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0'
const MODEL = {
  name: 'kokoro-v1.0.onnx',
  size: '326 MB',
  sha256: '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5',
}
const VOICES = {
  name: 'voices-v1.0.bin',
  size: '28 MB',
  sha256: 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
}

const say = (line) => process.stdout.write(`${line}\n`)
function run(command, args, cwd) {
  say(`\n$ ${command} ${args.join(' ')}`)
  const ran = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (ran.error) throw ran.error
  if (ran.status !== 0) throw new Error(`${command} ended with ${ran.status ?? ran.signal}`)
}
/** Whether a program is here and answers. */
const has = (command, args) => spawnSync(command, args, { stdio: 'ignore' }).status === 0

async function digestOf(path) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/** A file kept under its name only once it is the one pinned: until then it is `.part`. */
export async function fetched(one, to, get = fetch) {
  if (existsSync(to) && (await digestOf(to)) === one.sha256) return
  say(`\nDownloading ${one.name}, ${one.size}`)
  const answer = await get(`${FROM}/${one.name}`)
  if (!answer.ok || !answer.body)
    throw new Error(`${one.name} could not be downloaded: ${answer.status}`)
  const part = `${to}.part`
  await pipeline(Readable.fromWeb(answer.body), createWriteStream(part))
  const digest = await digestOf(part)
  if (digest !== one.sha256) {
    rmSync(part)
    throw new Error(`${one.name} is not the file it should be: its digest is ${digest}`)
  }
  renameSync(part, to)
}

/** The npm that came with this Node where there is one: a Windows `npm.cmd` is not a program. */
function npm(run, args, cwd) {
  const bin = dirname(process.execPath)
  const own = [join(bin, 'node_modules'), join(bin, '..', 'lib', 'node_modules')]
    .map((one) => join(one, 'npm', 'bin', 'npm-cli.js'))
    .find((path) => existsSync(path))
  if (own) run(process.execPath, [own, ...args], cwd)
  else run('npm', args, cwd)
}

const REAL = { run, has, get: fetch, model: MODEL, voices: VOICES }

/** All of it. `on` is what a test stands in for: the programs run, and what is downloaded. */
export async function install(folder, version, on = {}) {
  const { run, has, get, model: pinnedModel, voices } = { ...REAL, ...on }
  say('The tools films are made with, about 900 MB, each from its makers:')
  say('  HyperFrames (Apache-2.0) draws the pages; GSAP (its own free licence) moves them.')
  say('  Kokoro (Apache-2.0) is the voice, on this machine: nothing said is sent anywhere.')
  say('  It reads words with eSpeak NG and phonemizer (GPL-3.0), which are fetched with it.')
  mkdirSync(folder, { recursive: true })
  rmSync(join(folder, 'ready'), { force: true })
  copyFileSync(join(PINNED, 'tools.json'), join(folder, 'package.json'))
  copyFileSync(join(PINNED, 'tools-lock.json'), join(folder, 'package-lock.json'))
  npm(run, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], folder)

  const env = join(folder, 'python')
  const python =
    process.platform === 'win32' ? join(env, 'Scripts', 'python.exe') : join(env, 'bin', 'python')
  const uv = has('uv', ['--version'])
  if (!existsSync(python)) {
    const right = ['-c', 'import sys; sys.exit(sys.version_info[:2] != (3, 13))']
    const own = ['python3.13', 'python3', 'python'].find((one) => has(one, right))
    if (uv) run('uv', ['venv', '--python', '3.13', env], folder)
    else if (own) run(own, ['-m', 'venv', env], folder)
    else
      throw new Error('the voice needs uv, or Python 3.13: install either, then press this again')
  }
  const pinned = ['--require-hashes', '-r', join(PINNED, 'voice.txt')]
  if (uv) run('uv', ['pip', 'install', '--python', python, ...pinned], folder)
  else run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', ...pinned], folder)

  const timed = join(folder, 'kokoro-timed.onnx')
  const model = join(folder, pinnedModel.name)
  await fetched(voices, join(folder, 'voices.bin'), get)
  if (!existsSync(timed)) {
    await fetched(pinnedModel, model, get)
    say('\nAsking the voice for the second of every word')
    run(python, [PATCH, model, `${timed}.part`], folder)
    renameSync(`${timed}.part`, timed)
  }
  rmSync(model, { force: true })
  writeFileSync(join(folder, 'ready'), `${version}\n`)
  say('\nDone: films can be made here.')
}

// By its real name, as `make.mjs` is: read by a test, it installs nothing.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const [, , folder, version] = process.argv
  if (!folder || !version) {
    say('install.mjs <folder> <version>')
    process.exitCode = 2
  } else {
    await install(folder, version).catch((err) => {
      process.stderr.write(`\nNot installed: ${err instanceof Error ? err.message : String(err)}\n`)
      process.exitCode = 1
    })
  }
}
