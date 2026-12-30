import { parseCommand } from '../commands.ts'
import type { ThreadTalk } from './thread-talk.ts'
import type { Threads } from './threads.ts'

// Words a device said in a thread (away's box, a phone over `tade/1`): a thread's own command —
// `/owner northwind`, `/pin`, `/move #ops` — is carried out at the machine as the window's line
// carries it out, and kept in the thread with what it did (`Threads.commandFrom`); anything else
// goes where the person's words typed there go (`ThreadTalk.typed`). One rule for every surface,
// so a command is never words for the model on one of them and an act on another.

/**
 * A command, done; or null where the words are none and go on as words. **Said once**: the
 * person's line is written first under the device's key (`ThreadWords.say`), and a key already
 * written is the same act sent again — answered, never done twice, so a retry of `/pin` never
 * unpins.
 */
export async function commandSaid(
  threads: Pick<Threads, 'commandFrom' | 'isCommand'>,
  talk: Pick<ThreadTalk, 'commandLine' | 'commandAnswer'>,
  said: { thread: string; text: string; key: string; device: string; files: number },
): Promise<string | null> {
  // A line that came with a picture is about the picture: words, whatever its first word.
  if (said.files > 0 || !threads.isCommand(parseCommand(said.text).name)) return null
  const from = { device: said.device, key: said.key }
  if (await talk.commandLine(said.thread, said.text, from)) return 'said already'
  const done = await threads.commandFrom(said.thread, said.text, said.device, said.key)
  await talk.commandAnswer(said.thread, done ?? 'That is no command in a thread.')
  return done ?? ''
}
