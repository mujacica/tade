import { spawn } from 'node:child_process'
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { setPriority } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// One step of a film: `make.mjs voice|look|render <job.json>`. A voice and a
// render are jobs their agent left running, so what this prints is what is
// read: the last line is how far it is, and the end of it is what the agent is
// told. It does nothing it is not asked: no download, no telemetry, no update.

const HERE = dirname(fileURLToPath(import.meta.url))

const say = (line) => process.stdout.write(`${line}\n`)

/** HyperFrames' own folders under the tools, and everything it might do unasked off. */
export function quietEnv(job) {
  const cache = join(job.tools, 'cache')
  return {
    ...process.env,
    HYPERFRAMES_NO_TELEMETRY: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_NO_AUTO_INSTALL: '1',
    HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
    DO_NOT_TRACK: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    ORT_DISABLE_TELEMETRY: '1',
    HYPERFRAMES_CONFIG_DIR: join(cache, 'config'),
    HYPERFRAMES_CACHE_DIR: cache,
    HYPERFRAMES_EXTRACT_CACHE_DIR: join(cache, 'frames'),
    HYPERFRAMES_FONT_CACHE_DIR: join(cache, 'fonts'),
    HYPERFRAMES_BROWSER_PATH: job.browser ?? '',
    HYPERFRAMES_PYTHON: job.python,
    NODE_COMPILE_CACHE: join(cache, 'node'),
  }
}

/** A program run to its end: its code and what it said, each line told as it comes. */
function run(command, args, { env, line } = {}) {
  return new Promise((done, failed) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const said = { stdout: '', stderr: '' }
    for (const from of ['stdout', 'stderr']) {
      let part = ''
      child[from].setEncoding('utf8')
      child[from].on('data', (text) => {
        said[from] += text
        if (!line) return
        const rows = (part + text).split(/[\r\n]+/)
        part = rows.pop() ?? ''
        for (const row of rows) line(row)
      })
    }
    child.on('error', failed)
    child.on('close', (code, signal) => done({ code: code ?? signal, ...said }))
  })
}

/** What a program printed last, without its progress, for a failure to be read by. */
const tailOf = (ran) =>
  `${ran.stdout}\n${ran.stderr}`
    .split(/[\r\n]+/)
    .filter((row) => row.trim() !== '' && !row.startsWith('@hf-progress') && !/[█░]/.test(row))
    .slice(-25)
    .join('\n')
    .slice(-2500)

async function must(what, command, args, more) {
  const ran = await run(command, args, more)
  if (ran.code !== 0) throw new Error(`${what} (${ran.code}):\n${tailOf(ran)}`)
  return ran
}

const hyperframes = (job, args, line) => [
  process.execPath,
  [join(job.tools, 'node_modules', 'hyperframes', 'dist', 'cli.js'), ...args],
  { env: quietEnv(job), line },
]

/** The page made as long as its voice, in the two places that say it. */
export function asLong(page, long) {
  let found = 0
  const out = page.replace(/<(div|audio)\b[^>]*>/g, (tag) => {
    if (!/\bid="(root|voice)"/.test(tag) || !/\bdata-duration="/.test(tag)) return tag
    found++
    return tag.replace(/(\bdata-duration=")[^"]*/, (_, before) => before + long)
  })
  if (found !== 2)
    throw new Error(
      'index.html needs <div id="root" data-duration="1"> and <audio id="voice" data-duration="1">, as the starter has them',
    )
  return out
}

const norm = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

/**
 * Each recording put where its words are: `<video data-cue="save: Press Save">` starts as scene
 * `save` says it. A page is read for its clips before it is run, so the page's own script cannot.
 */
export function onCue(page, words) {
  return page.replace(/<video\b[^>]*>/g, (tag) => {
    const cue = /\bdata-cue="([^":]+):\s*([^"]+)"/.exec(tag)
    if (!cue) return tag
    const [, id, phrase] = cue
    const said = words[id]
    if (!said) throw new Error(`data-cue: no scene is called "${id}"`)
    const want = phrase.trim().split(/\s+/).map(norm)
    const at = said.findIndex((_, n) =>
      want.every((one, k) => norm(said[n + k]?.[0] ?? '') === one),
    )
    if (at < 0) throw new Error(`data-cue: scene ${id} never says "${phrase}"`)
    const rest = tag.replace(/\s*\bdata-start="[^"]*"/, '')
    return rest.replace(/^<video\b/, `<video data-start="${said[at][1]}"`)
  })
}

function voiceOf(job) {
  const spoken = JSON.parse(readFileSync(join(job.folder, 'voice.json'), 'utf8'))
  const page = join(job.folder, 'index.html')
  const was = readFileSync(page, 'utf8')
  const now = onCue(asLong(was, spoken.long), spoken.words)
  if (now !== was) writeFileSync(page, now)
  return spoken
}

/** Where a film is looked at: just after each scene is in, in its middle, and at its last word. */
export function stillsAt({ long, scenes }) {
  const at = Object.values(scenes).flatMap(([from, to]) => [from + 0.1, (from + to) / 2, to])
  return [...new Set([...at, long - 0.1].map((one) => Number(one.toFixed(2))))]
}

/** What HyperFrames' check found that is worth an agent's time, one line each. */
export function findingsOf(report) {
  return Object.entries(report).flatMap(([part, one]) =>
    (one?.findings ?? [])
      .filter((found) => found.severity === 'error' || found.severity === 'warning')
      .map((found) => {
        const at = typeof found.time === 'number' ? ` at ${found.time.toFixed(1)} s` : ''
        const where = found.selector ? `, ${found.selector}` : ''
        const fix = found.fixHint ? ` ${found.fixHint}` : ''
        return `- ${found.severity}, ${part}${at}${where}: ${found.message}${fix}`
      }),
  )
}

async function look(job) {
  const spoken = voiceOf(job)
  const at = (job.at?.length ? job.at : stillsAt(spoken)).join(',')
  const stills = join(job.work, 'stills')
  rmSync(stills, { recursive: true, force: true })
  await must(
    'the stills could not be taken',
    ...hyperframes(job, ['snapshot', job.folder, '--at', at, '--no-end', '-o', stills]),
  )
  // It answers with a code where it found anything, so its words are what is read.
  const ran = await run(...hyperframes(job, ['check', job.folder, '--json', '--at', at]))
  let report
  try {
    report = JSON.parse(ran.stdout.slice(ran.stdout.indexOf('{')))
  } catch (err) {
    throw new Error(`the check said nothing that could be read: ${err.message}\n${tailOf(ran)}`)
  }
  const found = findingsOf(report)
  say(`Stills at ${at} s: ${stills}`)
  say(`All of them together: ${join(stills, 'contact-sheet.jpg')}`)
  say(found.length === 0 ? 'The check found nothing.' : 'The check found:')
  for (const one of found.slice(0, 20)) say(one)
  if (found.length > 20) say(`- and ${found.length - 20} more`)
}

/** HyperFrames' own progress as a line somebody reads, or null for what is not one. */
export function progressOf(row) {
  const said = /^@hf-progress (\{.*\})$/.exec(row.trim())
  if (!said) return null
  const { code, done, total, pct } = JSON.parse(said[1])
  if (code === 'capture')
    return total > 0 ? `Drawing the film, ${Math.floor((100 * (done ?? 0)) / total)}%` : null
  if (code === 'assemble') return 'Putting the film together'
  return pct < 25 ? 'Getting the film ready' : 'Starting the browser'
}

/** Whether a film's index is before its picture, so it plays while it downloads. */
export function indexFirst(path) {
  const file = openSync(path, 'r')
  try {
    const head = Buffer.alloc(16)
    for (let at = 0; readSync(file, head, 0, 16, at) >= 8; ) {
      const name = head.toString('latin1', 4, 8)
      if (name === 'moov') return true
      if (name === 'mdat') return false
      const size = head.readUInt32BE(0)
      const whole = size === 1 ? Number(head.readBigUInt64BE(8)) : size
      if (whole < 8) return false
      at += whole
    }
    return false
  } finally {
    closeSync(file)
  }
}

const clock = (at) => `${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, '0')}`

/** What ffmpeg said of a finished film, judged: `wrong` is a film nobody may be given. */
export function judged(said, { long, first }) {
  const wrong = []
  const look = []
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(said) ?? []
  const lasts = Number(h) * 3600 + Number(m) * 60 + Number(s)
  if (!(Math.abs(lasts - long) < 0.2)) wrong.push(`it lasts ${lasts} s and its voice ${long} s`)
  if (!/Video: h264/.test(said)) wrong.push('its picture is not H.264')
  if (!/yuv420p/.test(said)) wrong.push('its picture is in colours a phone may not play')
  if (!/Audio: aac/.test(said)) wrong.push('it has no AAC sound')
  if (!first) wrong.push('its index is at the end, so it would not play while it downloads')
  const level = Number(/\bI:\s+(-?[\d.]+) LUFS/.exec(said)?.[1] ?? Number.NaN)
  const peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(said)?.[1] ?? Number.NaN)
  if (!(Math.abs(level + 16) <= 1.5)) look.push(`it is ${level} LUFS loud, and -16 is meant`)
  if (!(peak <= -1)) look.push(`its loudest moment is ${peak} dBFS, and -1 is the most`)
  const spans = (name) =>
    [...said.matchAll(new RegExp(`${name}_start:\\s*([\\d.]+)`, 'g'))].map((one) => Number(one[1]))
  for (const at of spans('black')) look.push(`it is black at ${clock(at)}`)
  for (const at of spans('freeze')) look.push(`nothing moves for 4 seconds from ${clock(at)}`)
  for (const at of spans('silence'))
    if (at < long - 3) look.push(`nothing is said for 2 seconds from ${clock(at)}`)
  return { wrong, look, lasts, level }
}

async function render(job) {
  const spoken = voiceOf(job)
  const at = (name) => join(job.work, name)
  const raw = at('raw.mp4')
  const made = at('film.mp4')
  let told = ''
  let when = 0
  const args = ['render', job.folder, '-o', raw]
  args.push('--quality', 'high', '--fps', '30', '--workers', '1')
  await must(
    'the film could not be drawn',
    ...hyperframes(job, args, (row) => {
      const now = progressOf(row)
      if (now === null || now === told || Date.now() - when < 2000) return
      told = now
      when = Date.now()
      say(now)
    }),
  )
  say('Making the file a phone plays')
  const quiet = ['-hide_banner', '-nostdin', '-y', '-v', 'error']
  const colours = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']
  await must('the film could not be written', job.ffmpeg, [
    ...[...quiet, '-i', raw, '-i', join(job.folder, 'voice.wav')],
    ...['-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20'],
    ...['-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', ...colours, '-g', '60'],
    ...['-c:a', 'aac', '-b:a', '128k', '-t', String(spoken.long)],
    ...['-metadata', `title=${job.film.title}`, '-movflags', '+faststart', made],
  ])
  say('Checking the finished film')
  const { stderr: said } = await must('the film could not be read back', job.ffmpeg, [
    ...['-hide_banner', '-nostdin', '-nostats', '-i', made],
    ...['-vf', 'blackdetect=d=0.2:pix_th=0.02,freezedetect=n=0.0002:d=4'],
    ...['-af', 'ebur128=peak=true:framelog=quiet,silencedetect=n=-50dB:d=2', '-f', 'null', '-'],
  ])
  const found = judged(said, { long: spoken.long, first: indexFirst(made) })
  if (found.wrong.length > 0) throw new Error(`the film is not right: ${found.wrong.join('; ')}`)
  const poster = Math.min(job.film.poster ?? Object.values(spoken.scenes)[0][1], spoken.long - 0.1)
  await must('the poster could not be taken', job.ffmpeg, [
    ...[...quiet, '-ss', String(poster), '-i', made],
    ...['-frames:v', '1', '-q:v', '3', at('poster.jpg')],
  ])
  const every = (spoken.long / 16).toFixed(3)
  await must('its frames could not be taken', job.ffmpeg, [
    ...[...quiet, '-i', made, '-frames:v', '1'],
    ...['-vf', `fps=1/${every},scale=640:-1,tile=4x4`, at('sheet.jpg')],
  ])
  // The poster and the words first: a film seen in a list has both from its first look.
  for (const [from, end] of [
    [at('poster.jpg'), '.jpg'],
    [join(job.folder, 'captions.vtt'), '.vtt'],
    [made, '.mp4'],
  ]) {
    const part = join(job.folder, `made${end}`)
    copyFileSync(from, part)
    renameSync(part, job.stem + end)
  }
  rmSync(raw)
  rmSync(made)
  const size = (statSync(`${job.stem}.mp4`).size / 1e6).toFixed(1)
  say(`The film is made: ${job.stem}.mp4`)
  say(`${clock(found.lasts)}, ${size} MB, ${found.level} LUFS, its poster and captions beside it.`)
  for (const one of found.look) say(`- look at this: ${one}`)
  say(`Sixteen frames of the finished film: ${at('sheet.jpg')}`)
}

const STEPS = {
  voice: (job, written) =>
    must('the voice could not be made', job.python, [join(HERE, 'say.py'), written], {
      env: quietEnv(job),
      line: say,
    }),
  look,
  render,
}

// By its real name: one started through a link would otherwise do nothing, and say it had.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const [, , step, written] = process.argv
  try {
    const job = JSON.parse(readFileSync(written, 'utf8'))
    mkdirSync(job.work, { recursive: true })
    // Minutes of a whole processor: whatever else is done on this machine goes first.
    setPriority(15)
    await STEPS[step](job, written)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  }
}
