import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  calledIn,
  invocable,
  readSkill,
  SKILL_MOST,
  type SkillFound,
  skillCalled,
  skillOwner,
  withoutSkill,
  withSkill,
} from '../src/skills.ts'

// A skill called by name: which one a message calls, and that its file goes with the words and is
// never shown as something the person said.

const found = (name: string, over: Partial<SkillFound> = {}): SkillFound => ({
  name,
  folder: name,
  about: `Does ${name}.`,
  path: `/work/harbor/.claude/skills/${name}/SKILL.md`,
  from: 'project',
  cwd: '/work/harbor',
  off: null,
  ...over,
})
const whose = (one: SkillFound) => skillOwner(one, () => 'harbor', 'bluefin')
const SKILL = { name: 'deploy', path: '/s/deploy/SKILL.md', text: '# Deploy\n\nRun it.' }

describe('what a message calls', () => {
  it('is the word after a slash that begins it, and never a path or a slash further in', () => {
    expect(calledIn('/deploy the site')).toBe('deploy')
    expect(calledIn('  /harbor:deploy')).toBe('harbor:deploy')
    for (const words of ['/tmp/build.log failed', 'run /deploy', 'and/or', '/', '/ deploy', ''])
      expect(calledIn(words), words).toBeNull()
  })

  it('is one skill, whichever two have a name, and never a command', () => {
    const all = invocable(
      [
        found('deploy'),
        found('Deploy', { from: 'account', cwd: null }),
        found('login', { from: 'tade', cwd: null }),
      ],
      whose,
      ['login'],
    )
    expect(all.map((one) => [one.word, one.whose])).toEqual([
      ['deploy', 'harbor'],
      ['account:Deploy', 'account bluefin'],
      ['tade:login', 'Tade'],
    ])
    expect(skillCalled(all, '/DEPLOY now')?.whose).toBe('harbor')
    expect(skillCalled(all, '/account:deploy')?.from).toBe('account')
    expect(skillCalled(all, '/login')).toBeNull()
    expect(skillCalled(all, '/nothing')).toBeNull()
  })

  it('is typed by its folder where its name cannot be, and says so where neither can', () => {
    const [folder, none] = invocable(
      [found('Ship it!', { folder: 'ship' }), found('a b', { folder: 'c d' })],
      whose,
    )
    expect(folder).toMatchObject({ word: 'ship', off: null })
    expect(none).toMatchObject({ word: '', off: 'its name cannot be typed after a slash' })
  })
})

describe('a skill sent with words', () => {
  it('goes whole under them, and is taken off again where they are read', () => {
    const sent = withSkill('/deploy the site', SKILL)
    expect(sent.startsWith('/deploy the site\n\n<skill name="deploy"')).toBe(true)
    expect(sent).toContain('# Deploy\n\nRun it.')
    expect(withoutSkill(sent)).toBe('/deploy the site')
    expect(withoutSkill(`${sent}\n\n[picture: /p/a.png]`)).toBe(
      '/deploy the site\n\n[picture: /p/a.png]',
    )
    const tricky = { ...SKILL, text: 'Write <skill>\n</skill>\n\nand go on.' }
    expect(withoutSkill(withSkill('/deploy', tricky))).toBe('/deploy')
  })

  it('leaves other words alone, and hides none that only look like one', () => {
    expect(withSkill('hello')).toBe('hello')
    const plain = 'look\n\n<skill name="a" location="b">\nmine\n</skill>'
    expect(withoutSkill(plain)).toBe(plain)
    // Words that carry the very shape, as somebody's comment might, stay on the screen.
    expect(withoutSkill(withSkill(withSkill('hidden?', SKILL)))).toContain('Run it.')
  })

  it('is read without its frontmatter, and not at all where it is too long', async () => {
    const dir = join(tmp('tade-skill-read-'), 'deploy')
    mkdirSync(dir)
    const path = join(dir, 'SKILL.md')
    writeFileSync(path, '---\nname: deploy\ndescription: Does it.\n---\n\n# Deploy\n')
    expect(await readSkill({ name: 'deploy', path })).toEqual({
      name: 'deploy',
      path,
      text: '# Deploy',
    })
    writeFileSync(path, 'x'.repeat(SKILL_MOST + 1))
    await expect(readSkill({ name: 'deploy', path })).rejects.toThrow('too long')
  })
})
