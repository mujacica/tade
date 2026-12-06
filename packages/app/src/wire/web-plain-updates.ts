import {
  type PlainPage,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
} from '@tade/web'
import type { UpdateLook } from '@tade/workbench/programs'
import { behindIn } from '../updates.ts'

// What Tade runs and whether it is current, for a page. Asking what is current
// asks the network, so it is a press and never a read; running an update is
// typed into a terminal at the machine, where somebody can watch it.

export interface UpdatesShown {
  look: UpdateLook | null
  busy: boolean
  running: { done: number; of: number } | null
  /** Whether this window can type an update into a terminal somebody watches. */
  runs: boolean
}

/** The look a press was made against. */
export const updatesRev = (shown: UpdatesShown): string => `u${shown.look?.at ?? 0}`

export function updatesPage(
  shown: UpdatesShown,
  wanted: PlainWanted,
  when: (at: number) => string,
): PlainPage {
  const { look, busy, running } = shown
  // Never read: the press that reads it, rather than a sentence with no way on.
  if (look === null) {
    return {
      ...plainNone('updates', null),
      said: busy ? 'Reading this machine…' : 'Not checked yet.',
      ...plainPaged(
        busy
          ? []
          : [
              partOf('presses', '', {
                presses: [
                  pressOf('update', 'Check what is current', updatesRev(shown), {
                    typed: { what: 'check' },
                  }),
                ],
              }),
            ],
        wanted.from,
      ),
    }
  }
  const was = updatesRev(shown)
  const behind = behindIn(look)
  const tade = look.tade
  const runAll = pressOf('update', 'Update all', was, {
    typed: { what: 'all' },
    sure: 'Update everything that is behind? Press again',
    off: shown.runs
      ? ''
      : 'An update runs in a terminal at the machine, and nobody is in front of one here.',
    tade: shown.runs ? '' : 'update everything that is behind on this machine',
  })
  return {
    ...plainNone('updates', null),
    said:
      running !== null
        ? `Updating: ${running.done} of ${running.of} done.`
        : look.asked
          ? `Checked ${when(look.at)}.`
          : 'Not checked yet.',
    ...plainPaged(
      [
        partOf('presses', '', {
          presses: [
            pressOf('update', 'Check what is current', was, {
              typed: { what: 'check' },
              off: busy ? 'It is being read now.' : '',
            }),
            ...(behind.length === 0 || running !== null ? [] : [runAll]),
          ],
        }),
        partOf('tade', 'Tade', {
          rows: [
            rowOf('tade', 'Tade', {
              said: tade.newer ?? (look.asked ? 'Current' : 'Not known'),
              tone: tade.newer === null ? '' : 'warn',
              facts: [
                {
                  name: 'Version',
                  words: [tade.version, tade.branch, tade.commit].filter(Boolean).join(', '),
                  tone: '',
                },
                {
                  name: 'From',
                  words:
                    tade.from === 'checkout'
                      ? 'a git checkout'
                      : (tade.install?.said ?? tade.where),
                  tone: '',
                },
                ...(tade.cannotTell === null
                  ? []
                  : [{ name: 'Why', words: tade.cannotTell, tone: '' as const }]),
              ],
              long: 'command' in tade.update ? tade.update.command : tade.update.cannot,
              presses:
                tade.newer === null || !('command' in tade.update) || running !== null
                  ? []
                  : [runOne('tade', was, shown.runs)],
            }),
          ],
        }),
        partOf('programs', 'Programs', {
          rows: look.programs.map((one) =>
            rowOf(one.need.command, one.need.title, {
              // Here and saying no version (a Mac's own `ps`) is not missing, as the window says.
              said: one.behind
                ? `${one.latest ?? 'A newer one'} is out`
                : one.install === null
                  ? 'Not here'
                  : (one.version ?? 'Here, says no version'),
              tone:
                one.behind || one.tooOld === true ? 'warn' : one.install === null ? 'quiet' : '',
              facts: [
                ...(one.version === null
                  ? []
                  : [{ name: 'Here', words: one.version, tone: '' as const }]),
                ...(one.tooOld === true
                  ? [{ name: 'Too old', words: `needs ${one.need.oldest}`, tone: 'bad' as const }]
                  : []),
                ...(one.caution === undefined
                  ? []
                  : [{ name: 'Read first', words: one.caution, tone: 'warn' as const }]),
                ...(one.latest === null && one.cannotTell !== null
                  ? [{ name: 'Why', words: one.cannotTell, tone: '' as const }]
                  : []),
              ],
              long: 'command' in one.update ? one.update.command : one.update.cannot,
              presses:
                'command' in one.update && one.behind && running === null
                  ? [runOne(one.need.command, was, shown.runs)]
                  : [],
            }),
          ),
        }),
      ],
      wanted.from,
    ),
  }
}

function runOne(name: string, was: string, runs: boolean) {
  return pressOf('update', 'Update it', was, {
    typed: { what: name },
    sure: 'Update it? Press again',
    off: runs
      ? ''
      : 'An update runs in a terminal at the machine, and nobody is in front of one here.',
    tade: runs ? '' : `update ${name} on this machine`,
  })
}
