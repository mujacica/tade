// Hold to talk: the press in the box that says something to Tade. While it is
// held the page records; let go, and the machine's own transcriber turns it
// into words, which go in the box to be read. Nothing is sent by it.
//
// The microphone is opened by the press and closed by letting go, and is never
// open otherwise.

import { classOn } from '../dom.js'
import { button } from './make.js'
import { base64Of, cannotRecord, MOST_MS, micSaid, RATE, wavOf } from './wav.js'

/** Shorter than this is a tap, which says what to do instead. */
const TAP_MS = 350
/** How long what the machine said of its transcriber is taken as still so. */
const STANDING_MS = 30_000

export const HOLD = 'Hold it while you talk, and let go when you are done.'
export const READ_IT = 'Read it, change it if you like, then send it.'

/**
 * `on`: `put(words)` into the box, `say(words, bad)` under it. For the tests
 * `world` is the page's own globals and `now()` the clock.
 */
export function micOf(ctx, on) {
  const world = on.world ?? globalThis
  const now = on.now ?? (() => performance.now())
  let state = 'off'
  let standing = null
  let standingAt = 0
  let holding = false
  let began = 0
  let recorder = null
  let stream = null
  let ticks = null
  /** Counts up at each press, so what an earlier one ends in changes nothing. */
  let era = 0

  const node = button('', { kind: 'bare talk-mic', icon: 'mic', label: 'Hold to talk' })

  const to = (next) => {
    state = next
    classOn(node, 'is-on', next === 'on')
    node.disabled = next === 'hearing'
    node.setAttribute('aria-pressed', next === 'on' ? 'true' : 'false')
  }
  const bad = (words) => {
    to('off')
    on.say(words, true)
  }
  const release = () => {
    clearInterval(ticks)
    for (const track of stream?.getTracks() ?? []) track.stop()
    stream = null
    recorder = null
  }

  /** Whether the machine can hear, asked before the microphone is. */
  async function ready() {
    if (standing !== null && now() - standingAt < STANDING_MS) return standing
    const answer = await ctx.ask('GET', '/api/voice')
    if (answer.status !== 200) return { ready: false, why: ctx.sentence(answer) }
    standing = answer.body
    standingAt = now()
    return standing
  }

  async function start() {
    if (state !== 'off') return
    holding = true
    began = now()
    era += 1
    const mine = era
    const no = cannotRecord(world)
    if (no !== '') return bad(no)
    to('asking')
    const can = await ready()
    if (mine !== era) return
    if (!can.ready) return bad(can.why)
    if (!holding) return tapped()
    let got = null
    try {
      got = await world.navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
    } catch (err) {
      if (mine === era) bad(micSaid(err))
      return
    }
    stream = got
    if (mine !== era || !holding) {
      release()
      // The browser asked first, and the press was let go to answer it.
      if (mine === era) tapped()
      return
    }
    try {
      record(mine)
    } catch (err) {
      release()
      bad(micSaid(err))
    }
  }

  function record(mine) {
    const parts = []
    const made = new world.MediaRecorder(stream)
    recorder = made
    made.addEventListener('dataavailable', (event) => parts.push(event.data))
    made.addEventListener('stop', () => {
      const type = made.mimeType
      // Dropped, and perhaps pressed again since: what is open now is not this one's.
      if (mine !== era) return
      release()
      void heard(new world.Blob(parts, { type }), mine)
    })
    made.start()
    began = now()
    to('on')
    const said = () => {
      const gone = now() - began
      if (gone >= MOST_MS) return stop()
      on.say(`Listening, ${Math.floor(gone / 1_000)} s. Let go when you are done.`)
    }
    said()
    ticks = setInterval(said, 500)
  }

  const tapped = () => {
    to('off')
    on.say(HOLD)
  }

  function stop() {
    holding = false
    if (state !== 'on') return
    if (now() - began < TAP_MS) {
      drop()
      on.say(HOLD)
      return
    }
    to('hearing')
    on.say('Turning it into words…')
    recorder.stop()
  }

  /** Thrown away: nothing is turned into words. */
  function drop() {
    holding = false
    if (state !== 'on' && state !== 'asking') return
    era += 1
    recorder?.stop()
    release()
    to('off')
    on.say('')
  }

  async function heard(blob, mine) {
    let data = null
    try {
      const sound = await blob.arrayBuffer()
      const read = await new world.OfflineAudioContext(1, 1, RATE).decodeAudioData(sound)
      data = base64Of(wavOf(oneChannel(read)))
    } catch (err) {
      if (mine === era) bad(`This browser could not read what it recorded (${err?.name ?? err}).`)
      return
    }
    const answer = await ctx.ask('POST', '/api/ask/voice', { data })
    if (mine !== era) return
    if (answer.status !== 200) return bad(ctx.sentence(answer))
    to('off')
    if (answer.body.words === '') return on.say(answer.body.why, true)
    on.put(answer.body.words)
    on.say(READ_IT)
  }

  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    // Where the finger goes now is this press's, so letting go anywhere ends it.
    node.setPointerCapture?.(event.pointerId)
    void start()
  })
  node.addEventListener('pointerup', stop)
  node.addEventListener('pointercancel', drop)
  node.addEventListener('contextmenu', (event) => event.preventDefault())
  node.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') drop()
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (!event.repeat) void start()
  })
  node.addEventListener('keyup', (event) => {
    if (event.key === ' ' || event.key === 'Enter') stop()
  })
  node.addEventListener('blur', drop)
  world.document?.addEventListener('visibilitychange', () => {
    if (world.document.visibilityState !== 'visible') drop()
  })

  return { node, start, stop, drop, state: () => state }
}

/** Every channel as one. At most what is kept of a clip. */
function oneChannel(read) {
  const most = Math.min(read.length, (MOST_MS / 1_000) * RATE)
  const out = new Float32Array(most)
  for (let one = 0; one < read.numberOfChannels; one++) {
    const from = read.getChannelData(one)
    for (let n = 0; n < most; n++) out[n] += from[n] / read.numberOfChannels
  }
  return out
}
