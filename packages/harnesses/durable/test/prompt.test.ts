import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableLaunch, readLaunch } from '../src/launch.ts'
import { guideIn, promptParts, skillOf, skillsIn, skillsText, skillsToCall } from '../src/prompt.ts'

// What a durable agent is told before anything else: the project's own guide and its skills, as
// Claude Code would have loaded them — and the launch file that carries the rest.

function skill(root: string, folder: string, head: string): string {
  const dir = join(root, folder)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), `---\n${head}\n---\n\n# body\n`)
  return dir
}

describe('the project’s guide', () => {
  it('is AGENTS.md before CLAUDE.md, and nothing where there is neither', () => {
    const cwd = tmp('tade-durable-guide-')
    expect(guideIn(cwd)).toBeNull()
    writeFileSync(join(cwd, 'CLAUDE.md'), '# Claude\n')
    expect(guideIn(cwd)).toEqual({ file: 'CLAUDE.md', text: '# Claude' })
    writeFileSync(join(cwd, 'AGENTS.md'), '# Agents\n')
    expect(guideIn(cwd)).toEqual({ file: 'AGENTS.md', text: '# Agents' })
  })
})

describe('skills', () => {
  it('are read off their frontmatter, quoted or not, named by their folder when unnamed', () => {
    expect(skillOf('---\nname: a\ndescription: "Does a."\n---\n', '/p', 'f')).toEqual({
      name: 'a',
      description: 'Does a.',
      path: '/p',
    })
    expect(skillOf('---\ndescription: Does b.\n---\n', '/p', 'folder')?.name).toBe('folder')
    expect(skillOf('---\nname: c\n---\n', '/p', 'f')).toBeNull()
    expect(skillOf('# no frontmatter', '/p', 'f')).toBeNull()
  })

  it('are found in the project’s folders and those an extension gives, each once', () => {
    const cwd = tmp('tade-durable-skills-')
    const root = join(cwd, '.claude', 'skills')
    skill(root, 'add-thing', 'name: add-thing\ndescription: Add a thing.')
    skill(root, 'not-one', 'title: nothing')
    const lent = skill(tmp('tade-durable-lent-'), 'lent', 'name: lent\ndescription: Lent by one.')
    const twice = skill(
      tmp('tade-durable-twice-'),
      'add-thing',
      'name: add-thing\ndescription: Again.',
    )
    const found = promptParts(cwd, [lent, twice]).skills
    expect(found.map((one) => [one.name, one.description])).toEqual([
      ['add-thing', 'Add a thing.'],
      ['lent', 'Lent by one.'],
    ])
    expect(skillsIn([join(cwd, 'nowhere')])).toEqual([])
  })

  it('say what they do in one line where it is folded over several, whatever ends its lines', () => {
    const folded = '---\nname: a\ndescription: >-\n  Does a\n  and b.\nmore: x\n---\n'
    expect(skillOf(folded, '/p', 'f')?.description).toBe('Does a and b.')
    expect(skillOf(folded.replace(/\n/g, '\r\n'), '/p', 'f')?.description).toBe('Does a and b.')
  })

  it('that may be called by name say why one may not, and are an account’s once', async () => {
    const cwd = tmp('tade-durable-call-')
    const root = join(cwd, '.claude', 'skills')
    skill(root, 'plain', 'name: plain\ndescription: Plain.')
    const long = skill(root, 'long', 'name: long\ndescription: Long.')
    writeFileSync(join(long, 'SKILL.md'), `---\ndescription: Long.\n---\n${'x'.repeat(300_000)}`)
    const account = tmp('tade-durable-call-account-')
    const troubles: string[] = []
    const where = { cwds: [cwd], tade: [], account, trouble: (why: string) => troubles.push(why) }
    expect((await skillsToCall(where)).map((one) => [one.name, one.from, one.off])).toEqual([
      ['long', 'project', 'its file is too long to send with a message'],
      ['plain', 'project', null],
    ])
    // The home folder as a project: what is in it is the account's, and listed once.
    const same = await skillsToCall({ ...where, account: root })
    expect(same.map((one) => one.from)).toEqual(['account', 'account'])
    // A folder that is not there is no trouble.
    await skillsToCall({ ...where, account: join(account, 'nowhere') })
    expect(troubles).toEqual([])
  })

  it('are listed with where to read each, or not at all', () => {
    expect(skillsText([])).toBeUndefined()
    expect(skillsText([{ name: 'a', description: 'Does a.', path: '/s/a/SKILL.md' }])).toContain(
      '- a: Does a. (/s/a/SKILL.md)',
    )
  })
})

describe('a launch file', () => {
  it('is read back as it was written, with what it left out filled in', () => {
    const file = join(tmp('tade-durable-launch-'), 'launch.json')
    writeFileSync(
      file,
      JSON.stringify({
        store: '/r/s.sqlite',
        record: '/r/s.jsonl',
        limits: '/r/plan.json',
        model: { provider: 'claude-code', modelId: 'claude-opus-5-5' },
      }),
    )
    expect(readLaunch(file)).toEqual(
      DurableLaunch.parse({
        store: '/r/s.sqlite',
        record: '/r/s.jsonl',
        limits: '/r/plan.json',
        model: { provider: 'claude-code', modelId: 'claude-opus-5-5' },
        family: null,
        thinking: null,
        instructions: '',
        skills: [],
        auth: null,
      }),
    )
  })

  it('says what is wrong with one Tade did not write, or cannot read', () => {
    const dir = tmp('tade-durable-launch-')
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, JSON.stringify({ store: '' }))
    expect(() => readLaunch(bad)).toThrow('is not a launch Tade wrote')
    expect(() => readLaunch(join(dir, 'missing.json'))).toThrow('could not read')
  })
})
