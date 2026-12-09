import { StartCondition, TaskFile } from '@tade/core'
import { TakeSchema } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { askHanding } from '../../src/wire/take-parts.ts'

// Every field of a task is either sent with it to another machine, or left
// behind for a reason written here. A plan's document name was neither: it was
// dropped on the way, so the document was written and nobody was told of it.
// A field added to a task fails this until somebody says which it is.

/** The take's own name for a field that goes. */
const GOES: Readonly<Record<string, keyof typeof TakeSchema.shape>> = {
  intent_spoken: 'intent',
  project: 'project',
  id: 'was',
  title: 'title',
  title_named: 'title',
  links: 'links',
  effort: 'effort',
  done: 'done',
  produces: 'produces',
  start: 'prompt',
  'start.after': 'after',
  'start.at': 'at',
  'start.prompt': 'prompt',
  'start.touches': 'touches',
  'start.from': 'begins',
}

/** Why a field stays. */
const STAYS: Readonly<Record<string, string>> = {
  created: 'it is made there, then',
  base: 'where it begins is that checkout’s own commit',
  parked: 'parked work is refused, and what is sent is set aside here only while it goes',
  lanes: 'a lane is a process on one machine',
  workspace: 'where its agent works is that project’s own answer there',
  race: 'refused: an entrant in a measurement made on this machine',
  replay: 'refused: an entrant in a measurement made on this machine',
  harness: 'what runs it is each machine’s own choice',
  account: 'a sign-in belongs to the machine it was made on',
  by: 'it is the person’s there: they sent it',
  kind: 'refused: operate work is done by the verbs where it was asked, and only a change is sent',
  for: 'whose it is there is the person’s who sent it, as with by',
  setup: 'a worktree’s preparation is read again where it is made',
  'start.model': 'a model is resolved by the harness it runs in, there',
  'start.thinking': 'how hard it thinks goes with a model',
}

describe('a task sent to another machine', () => {
  it('takes every field it has, or leaves one for a reason that is written down', () => {
    const fields = [
      ...Object.keys(TaskFile.shape),
      ...Object.keys(StartCondition.shape).map((field) => `start.${field}`),
    ]
    const said = { ...GOES, ...STAYS }
    expect(fields.filter((field) => said[field] === undefined)).toEqual([])
    expect(Object.keys(said).filter((field) => !fields.includes(field))).toEqual([])
    for (const [field, as] of Object.entries(GOES)) {
      expect(Object.keys(TakeSchema.shape), `${field} goes as ${as}`).toContain(as)
    }
  })
})

describe('a task sent to a machine whose Tade is older', () => {
  const take = TakeSchema.parse({
    from: 'mac',
    was: 'app/audit',
    project: 'app',
    name: 'audit',
    intent: 'audit it',
    produces: 'AUDIT.md',
    effort: 'landing',
    start: true,
    handOver: 'abcdef0123456789',
  })
  /** A link to one that reads its body strictly, and knows only these fields. */
  const reachTo = (knows: readonly string[]) => {
    const asked: Record<string, unknown>[] = []
    return {
      asked,
      reach: {
        remote: { name: 'vps' } as never,
        link: {
          call: async (_remote: unknown, _path: string, body: Record<string, unknown>) => {
            asked.push(body)
            return Object.keys(body).every((field) => knows.includes(field))
              ? {
                  status: 200,
                  body: {
                    took: true,
                    task: 'app/audit',
                    said: 'app/audit is queued.',
                    pushes: null,
                  },
                }
              : { status: 400, body: { error: 'malformed' } }
          },
        } as never,
      },
    }
  }
  const OLD = ['from', 'was', 'project', 'name', 'intent', 'prompt', 'context', 'links', 'check']

  it('goes without what that Tade does not know, and says what did not go', async () => {
    const { reach, asked } = reachTo([...OLD, 'handOver'])
    const { answer, readId } = await askHanding(reach, 'vps', take)
    expect(readId).toBe(true)
    expect(asked).toHaveLength(2)
    expect(answer.took).toBe(true)
    expect(answer.said).toContain('the document it produces (AUDIT.md)')
    expect(answer.said).toContain('its effort (landing)')
    expect(answer.said).toContain('that it is to start now')
    expect(answer.said).toContain('update Tade on vps')
  })

  it('goes without its id too, of one older still', async () => {
    const { reach, asked } = reachTo(OLD)
    const { answer, readId } = await askHanding(reach, 'vps', take)
    expect(readId).toBe(false)
    expect(asked).toHaveLength(3)
    expect(answer.took).toBe(true)
  })
})
