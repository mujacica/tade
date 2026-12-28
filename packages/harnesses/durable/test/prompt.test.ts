import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableLaunch, readLaunch } from '../src/launch.ts'
import { folderTold, guideIn, promptParts, skillOf, skillsIn, skillsText } from '../src/prompt.ts'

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

describe('the person’s own Claude Code folder', () => {
  const plugin = (dir: string, name: string, scope = 'user') => {
    const at = join(dir, 'plugins', 'cache', name)
    skill(join(at, 'skills'), name, `name: ${name}\ndescription: From ${name}.`)
    return [{ scope, installPath: at }]
  }

  it('tells its guide, its skills and those of the plugins it has on, the project’s first', () => {
    const dir = tmp('tade-durable-own-')
    const cwd = tmp('tade-durable-cwd-')
    writeFileSync(join(dir, 'CLAUDE.md'), 'Say please.\n')
    skill(join(dir, 'skills'), 'mine', 'name: mine\ndescription: Mine.')
    skill(join(dir, 'skills'), 'both', 'name: both\ndescription: The folder’s.')
    skill(join(cwd, '.claude', 'skills'), 'both', 'name: both\ndescription: The project’s.')
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'on@m': true, 'off@m': false, 'local@m': true } }),
    )
    mkdirSync(join(dir, 'plugins'), { recursive: true })
    writeFileSync(
      join(dir, 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'on@m': plugin(dir, 'on'),
          'off@m': plugin(dir, 'off'),
          'local@m': plugin(dir, 'local', 'project'),
        },
      }),
    )
    const trouble: string[] = []
    const parts = promptParts(
      cwd,
      [],
      folderTold(dir, (said) => trouble.push(said)),
    )
    expect(parts.own).toEqual({ file: join(dir, 'CLAUDE.md'), text: 'Say please.' })
    expect(parts.skills.map((one) => [one.name, one.description])).toEqual([
      ['both', 'The project’s.'],
      ['mine', 'Mine.'],
      ['on', 'From on.'],
    ])
    expect(trouble).toEqual([])
  })

  it('is nothing where it is empty, and says what is there and cannot be read', () => {
    const dir = tmp('tade-durable-own-')
    const trouble: string[] = []
    const say = (said: string) => void trouble.push(said)
    expect(folderTold(dir, say)).toEqual({ guide: null, skills: [] })
    expect(trouble).toEqual([])
    writeFileSync(join(dir, 'settings.json'), '{half')
    expect(folderTold(dir, say)).toEqual({ guide: null, skills: [] })
    expect(trouble).toHaveLength(1)
    expect(trouble[0]).toContain('settings.json')
  })
})
