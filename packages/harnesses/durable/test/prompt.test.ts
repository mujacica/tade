import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableLaunch, readLaunch } from '../src/launch.ts'
import {
  folderTold,
  guideIn,
  MEMORY_LINES,
  memoryFile,
  memoryText,
  promptExtension,
  promptParts,
  skillOf,
  skillsIn,
  skillsText,
  skillsToCall,
} from '../src/prompt.ts'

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

describe('what is remembered about the project', () => {
  const trouble = (said: string) => {
    throw new Error(said)
  }
  const remember = (dir: string, cwd: string, text: string) => {
    const file = memoryFile(dir, cwd)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, text)
    return file
  }

  it('is the account’s own index for that project, told with where its files are', () => {
    const dir = tmp('tade-durable-own-')
    const cwd = tmp('tade-durable-cwd-')
    const file = remember(dir, cwd, '- [Protos](protos.md) — the fix on macOS\n')
    const parts = promptParts(cwd, [], folderTold(dir, trouble, cwd))
    expect(parts.memory).toEqual({ file, text: '- [Protos](protos.md) — the fix on macOS' })
    expect(memoryText(parts.memory)).toContain(file)
    expect(memoryText(parts.memory)).toContain('protos.md')
  })

  it('is the project’s where the agent works in a worktree of it', () => {
    const repo = mkrepo()
    const tree = join(tmp('tade-durable-trees-'), 'one')
    repo.git('worktree', 'add', '-q', '-b', 'one', tree)
    const dir = tmp('tade-durable-own-')
    remember(dir, repo.root, '- known')
    expect(folderTold(dir, trouble, tree).memory?.text).toBe('- known')
  })

  it('is never another project’s, and nothing where nothing is remembered', () => {
    const dir = tmp('tade-durable-own-')
    remember(dir, tmp('tade-durable-other-'), '- another’s')
    const told = folderTold(dir, trouble, tmp('tade-durable-cwd-'))
    expect(told.memory).toBeUndefined()
    expect(memoryText(told.memory)).toBeUndefined()
  })

  it('is cut on a line where it is long, and says how much is left', () => {
    const dir = tmp('tade-durable-own-')
    const cwd = tmp('tade-durable-cwd-')
    remember(dir, cwd, Array.from({ length: MEMORY_LINES + 7 }, (_, i) => `- ${i}`).join('\n'))
    const lines = folderTold(dir, trouble, cwd).memory?.text.split('\n') ?? []
    expect(lines).toHaveLength(MEMORY_LINES + 1)
    expect(lines.at(-1)).toBe('(7 more lines are in the file)')
  })
})

describe('the project’s own variables', () => {
  it('are told by name after what is remembered, and not at all where there are none', () => {
    const keys = (variables?: string) =>
      promptExtension({ cwd: '/', guide: null, skills: [], ...(variables ? { variables } : {}) })
        .sections?.map((one) => one.render({} as never, {} as never))
        .filter((said) => said !== undefined)
    expect(keys('Set for every command here: A.')).toContain('Set for every command here: A.')
    expect(keys()?.join()).not.toContain('Set for every command')
  })
})
