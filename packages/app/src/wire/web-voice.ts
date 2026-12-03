import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Transcriber } from '@tade/voice-core'
import { inTime, VOICE_RATE, type WebVoice } from '@tade/web'
import { why } from './context.ts'

// Something said on the Desk, heard by this machine's own transcriber: one clip
// at a time, kept in a folder of its own for as long as that takes, and only
// its words handed back. Who may ask is the door's (`@tade/web`'s `voice.ts`).

/** A clip is two minutes at most: past this it is stuck, and the page is told so. */
const HEAR_MS = 90_000
const LOOK_MS = 5_000

export interface VoiceDoors {
  transcriber: Transcriber | undefined
  /** The words somebody here is likely to say. */
  vocabulary(): string[]
  /** Keys and credentials taken out of what was heard. */
  scrub(text: string): string
  trouble(err: Error): void
}

const NONE = 'Voice is not set up on this machine. Run `tade voice` there to see what is missing.'

export function webVoice(doors: VoiceDoors): WebVoice {
  let hearing = false
  const standing = async () => {
    const { transcriber } = doors
    if (transcriber === undefined) return { ready: false, why: NONE }
    try {
      const can = await inTime(transcriber.available(), LOOK_MS, null)
      if (can === null) return { ready: false, why: 'This machine’s transcriber does not answer.' }
      return can.ok
        ? { ready: true, why: '' }
        : { ready: false, why: `${NONE} It says: ${doors.scrub(can.reason)}` }
    } catch (err) {
      return { ready: false, why: `${NONE} It says: ${doors.scrub(why(err))}` }
    }
  }
  return {
    standing,
    async hear(clip, _from, signal) {
      const { transcriber } = doors
      const now = await standing()
      if (transcriber === undefined || !now.ready) return { words: '', why: now.why }
      if (hearing) {
        return { words: '', why: 'This machine is still listening to something else. Try again.' }
      }
      hearing = true
      let folder: string | null = null
      const late = new AbortController()
      const over = AbortSignal.any([signal, late.signal])
      try {
        folder = await mkdtemp(join(tmpdir(), 'tade-said-'))
        const path = join(folder, 'said.wav')
        await writeFile(path, clip.bytes, { mode: 0o600 })
        const heard = transcriber.transcribe(
          { path, sampleRate: VOICE_RATE, durationMs: clip.durationMs, folder },
          { vocabulary: doors.vocabulary(), signal: over },
        )
        const said = await inTime(heard, HEAR_MS, null)
        if (said === null) {
          doors.trouble(new Error('hearing the away view: it did not finish in time'))
          return { words: '', why: 'This machine did not finish listening.' }
        }
        const words = doors.scrub(said.text.trim())
        return { words, why: words === '' ? 'Nothing was heard.' : '' }
      } catch (err) {
        if (!signal.aborted) doors.trouble(new Error(`hearing the away view: ${why(err)}`))
        return { words: '', why: 'This machine could not hear it.' }
      } finally {
        late.abort()
        hearing = false
        if (folder !== null) {
          await rm(folder, { recursive: true, force: true }).catch((err: unknown) =>
            doors.trouble(new Error(`a clip from the away view was not deleted: ${why(err)}`)),
          )
        }
      }
    },
  }
}
