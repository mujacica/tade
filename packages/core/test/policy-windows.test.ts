import { describe, expect, it } from 'vitest'
import { answerPrompt, classifyToolCall } from '../src/policy.ts'

// What an agent may touch, as Windows writes a path. By `style`, so macOS and Linux hold it too.
const worktree = 'C:\\Users\\me\\work\\shop'
const write = (path: string) =>
  classifyToolCall({ tool: 'write', input: { path }, worktree, effect: 'write', style: 'windows' })
const read = (path: string) =>
  classifyToolCall({ tool: 'read', input: { path }, worktree, effect: 'read', style: 'windows' })
const command = (line: string) =>
  classifyToolCall({
    tool: 'bash',
    input: { command: line },
    worktree,
    effect: 'exec',
    style: 'windows',
  } as Parameters<typeof classifyToolCall>[0])

describe('writing on Windows', () => {
  it.each([
    'src\\a.ts',
    'src/a.ts',
    `${worktree}\\src\\a.ts`,
    'c:\\users\\ME\\work\\shop\\a.ts',
    'C:/Users/me/work/shop/a.ts',
  ])('is free in its own folder: %s', (path) => expect(write(path).tier).toBe('auto'))

  it.each([
    '..\\bank\\a.ts',
    '../bank/a.ts',
    'C:\\Users\\me\\work\\shop-old\\a.ts',
    'C:\\Users\\me\\.bashrc',
    'D:\\Users\\me\\work\\shop\\a.ts',
    'C:a.ts',
    '\\a.ts',
    '/c/Users/me/work/shop/a.ts',
    '\\\\box\\share\\a.ts',
    '\\\\.\\C:\\Users\\me\\work\\shop\\a.ts',
    'a.ts:hidden',
    'SRC~1\\a.ts',
    '~\\a.ts',
  ])('asks anywhere else: %s', (path) => expect(write(path).tier).toBe('hard'))
})

describe('keys on Windows', () => {
  it.each([
    '.env',
    '.ENV',
    'config\\.env',
    'config\\.Env.local',
    '.env.',
    '.env::$DATA',
    'C:\\Users\\me\\.ssh\\ID_RSA',
  ])('are asked about: %s', (path) => {
    expect(read(path)).toMatchObject({ tier: 'hard', rule: 'credentials' })
    expect(write(path)).toMatchObject({ tier: 'hard', rule: 'credentials' })
  })

  it('are asked about in a command', () => {
    for (const line of ['cat .ENV', 'cat "config\\.env"', "cat 'C:\\Users\\me\\.ssh\\id_rsa'"])
      expect(command(line), line).toMatchObject({ tier: 'hard', rule: 'credentials' })
    expect(command('cat src/environment.ts').tier).not.toBe('hard')
  })
})

describe('credential directories on Windows', () => {
  it.each([
    'C:\\Users\\me\\.ssh\\config',
    'C:\\Users\\me\\.ssh\\known_hosts',
    'C:\\Users\\me\\.aws\\credentials',
    'C:\\Users\\me\\.aws\\config',
  ])('treats %s as credentials by path and in a command', (path) => {
    for (const decision of [read(path), write(path), command(`cat "${path}"`)]) {
      expect(decision).toMatchObject({ tier: 'hard', rule: 'credentials' })
    }
  })

  it.each(['my.ssh\\notes', 'my.aws\\credentials', '.sshconfig', '.awsome\\config'])(
    'does not treat the look-alike %s as credentials',
    (path) => {
      for (const decision of [read(path), write(path), command(`cat ${path}`)]) {
        // A command that names `ssh` is still asked about, as one that reaches the network.
        expect(decision).not.toMatchObject({ rule: 'credentials' })
      }
    },
  )
})

describe('deleting on Windows', () => {
  it('is free in its own folder, in either spelling', () => {
    for (const line of [
      'rm -rf dist',
      'rm -rf C:/Users/me/work/shop/dist',
      'rm -rf /c/Users/me/work/shop/dist',
    ])
      expect(command(line).rule, line).not.toBe('delete-outside-worktree')
    const outside = command('rm -rf /c/Users/me/work/bank')
    expect(outside.tier).toBe('hard')
    for (const line of ['rm -rf D:/x', 'rm -rf ../bank', "rm -rf 'C:\\Users\\me'", 'rm -rf /d/x'])
      expect(command(line), line).toMatchObject({ tier: 'hard', rule: outside.rule })
  })
})
