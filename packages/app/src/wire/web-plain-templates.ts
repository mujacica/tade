import { createHash } from 'node:crypto'
import {
  type Persona,
  type Template,
  templateProblems,
  type WorkflowField,
  workflowFields,
} from '@tade/core'
import {
  askOf,
  type PlainPage,
  type PlainPress,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  pressOf,
  rowOf,
} from '@tade/web'
import { type Whole, wholePart } from './web-plain-whole.ts'

// The workflows kept as templates, for a page: what each is and its steps, read
// the way the window's own page reads them. A draft's fields are changed one at
// a time and it is published by a press; what Tade ships, and a version that
// was published, say why they are not changed here.

export interface TemplateShown {
  name: string
  /** The template read, or why it cannot be. */
  template: Template | null
  /** Why it is not changed here, where it is not a draft. */
  snapshot: string | null
  problem: string | null
  versions: readonly number[]
  personas: ReadonlyMap<string, Persona>
}

export interface TemplatesShown {
  names: readonly { name: string; versions: readonly number[] }[]
  open: TemplateShown | null
}

/** A template's own draft, in a word that moves when its file does. */
export const templateRev = (one: Template): string =>
  `t${createHash('sha256').update(JSON.stringify(one)).digest('hex').slice(0, 16)}`

export function templatesPage(shown: TemplatesShown, wanted: PlainWanted): PlainPage {
  const { open } = shown
  const parts =
    open === null
      ? [
          partOf('list', 'Templates', {
            said: shown.names.length === 0 ? 'There are none.' : 'Choose one above.',
          }),
        ]
      : partsOf(open)
  return {
    ...plainNone('templates', null),
    at: wanted.at,
    tabs: shown.names.map((one) => ({
      at: one.name,
      words: one.name,
      on: one.name === open?.name,
    })),
    ...plainPaged(parts, wanted.from),
  }
}

/** Which template a page is asked to show all of, or null where it is asked for none. */
export const publishAt = (at: string): string | null =>
  /^publish\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(at)?.[1] ?? null

/** All of what publishing it would keep, and the press that does. */
export function publishPage(
  name: string,
  whole: Whole,
  wanted: PlainWanted,
  known: readonly string[],
): PlainPage {
  return {
    ...plainNone('templates', null),
    at: wanted.at,
    parts: [
      wholePart(whole, known, {
        verb: 'publish',
        words: 'Publish it',
        typed: { name },
        done: whole.off,
      }),
    ],
  }
}

function partsOf(open: TemplateShown) {
  const { template } = open
  if (template === null)
    return [partOf('bad', open.name, { said: open.problem ?? 'It could not be read.' })]
  const checked = templateProblems(template, { personas: open.personas })
  const was = templateRev(template)
  const says = open.snapshot === null ? 'Draft' : open.snapshot
  const problems = [...checked.problems, ...checked.warnings]
  return [
    partOf('is', template.template, {
      said: [
        `v${template.version}`,
        says,
        open.versions.length === 0 ? '' : `published v${open.versions.join(', v')}`,
      ]
        .filter((one) => one !== '')
        .join('. '),
      rows: problems.map((said, n) => rowOf(`problem:${n}`, said, { tone: 'warn' })),
      presses:
        open.snapshot === null
          ? [
              pressOf('template', 'Add a step', was, {
                typed: { name: open.name, change: 'add', step: -1, field: '', value: '' },
              }),
              pressOf('publish', 'Publish', '', {
                to: { page: 'templates', at: `publish/${open.name}` },
              }),
            ]
          : [],
    }),
    partOf('fields', 'The template', { rows: fieldsOf(open, template, -1, was) }),
    ...template.agents.map((one, at) =>
      partOf(`step:${at}`, one.name, {
        rows: fieldsOf(open, template, at, was),
        presses:
          open.snapshot === null && template.agents.length > 1
            ? [
                pressOf('template', 'Remove this step', was, {
                  typed: { name: open.name, change: 'remove', step: at, field: '', value: '' },
                  sure: 'Remove this step? Press again',
                }),
              ]
            : [],
      }),
    ),
  ]
}

function fieldsOf(open: TemplateShown, template: Template, step: number, was: string): PlainRow[] {
  const scope = step < 0 ? ({ kind: 'template' } as const) : ({ kind: 'step', at: step } as const)
  return workflowFields(template, scope).map((one) => fieldRow(open, one, step, was))
}

function fieldRow(open: TemplateShown, one: WorkflowField, step: number, was: string): PlainRow {
  return rowOf(`${step}:${one.id}`, one.label, {
    said: one.value === '' ? 'Nothing set' : one.value,
    tone: one.value === '' ? 'quiet' : '',
    long: one.means ?? '',
    presses:
      open.snapshot !== null || one.off !== undefined ? [] : [changeField(open, one, step, was)],
    facts: one.off === undefined ? [] : [{ name: 'Changed', words: one.off, tone: '' }],
  })
}

function changeField(
  open: TemplateShown,
  one: WorkflowField,
  step: number,
  was: string,
): PlainPress {
  const typed = { name: open.name, change: 'field', step, field: one.id }
  if (one.kind === 'check') {
    return pressOf('template', one.value === 'true' ? 'Untick' : 'Tick', was, {
      typed: { ...typed, value: '' },
    })
  }
  return pressOf('template', 'Change', was, {
    typed,
    asks: [
      askOf('value', one.label, {
        kind: one.kind === 'choice' ? 'pick' : 'text',
        value: one.value,
        empty: true,
        options: (one.options ?? []).map((value) => ({
          value,
          words: value === '' ? 'Nothing' : value,
          note: '',
        })),
      }),
    ],
  })
}
