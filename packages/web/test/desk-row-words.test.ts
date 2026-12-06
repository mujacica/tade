// What an Inbox row says of an agent: a question in its lane is answered, a
// harness's own yes/no is permission, and what an agent is doing is a short
// verb, never the call it made (a command, a heredoc, JSON).

import { describe, expect, it } from 'vitest'
import { agentDoing, doingSaid, laneAsked } from '../src/assets/next/words.js'

const asking = (reason: string, doing: unknown = null) => ({ approval: null, reason, doing })

describe('what is up in an agent’s lane', () => {
  it('reads a question as one to answer, and a yes/no as permission', () => {
    const question = asking('wants approval: a question in its lane: Where is the key?')
    expect(agentDoing(question, null, 'need')).toBe('Answer: Where is the key?')
    const yesNo = asking(
      'wants approval: a yes/no in its lane: Claude needs your permission to use Bash',
    )
    expect(agentDoing(yesNo, null, 'need')).toBe('Wants permission to use Bash')
    const bare = asking('wants approval: a yes/no in its lane: a yes/no in its lane')
    expect(agentDoing(bare, null, 'need')).toBe('Wants permission at its own screen')
    const other = asking('wants approval: a yes/no in its lane: Run the migration?')
    expect(agentDoing(other, null, 'need')).toBe('Wants permission: Run the migration?')
  })

  it('reads the row’s own inLane first, and its reason in today’s words', () => {
    const up = (kind: string, says: string) => ({
      approval: null,
      reason: 'asks you: something else',
      doing: null,
      inLane: { id: 'x', kind, says, tool: 'Bash', questions: [], pressable: true, why: null },
    })
    expect(agentDoing(up('question', 'Which colour?'), null, 'need')).toBe('Answer: Which colour?')
    expect(agentDoing(up('plan', 'a plan to approve'), null, 'need')).toBe(
      'Answer: a plan to approve',
    )
    expect(agentDoing(up('permission', 'Bash: cat ~/notes.txt'), null, 'need')).toBe(
      'Wants permission: Bash: cat ~/notes.txt',
    )
    // Never a piece of a command: a long one is named by its length.
    const long = `Bash: ${'x'.repeat(300)}`
    expect(agentDoing(up('permission', long), null, 'need')).toBe(
      'Wants permission: a command of 306 characters',
    )
    expect(agentDoing(asking('asks you: Where is the key?'), null, 'need')).toBe(
      'Answer: Where is the key?',
    )
    expect(agentDoing(asking('wants permission: Bash'), null, 'need')).toBe(
      'Wants permission: Bash',
    )
    expect(agentDoing(asking('wants permission'), null, 'need')).toBe(
      'Wants permission at its own screen',
    )
  })

  it('leaves out how many more there are', () => {
    const two = asking('wants approval: a question in its lane: Which one? (+1 more)')
    expect(laneAsked(two)).toEqual({ form: true, what: 'Which one?' })
  })

  it('tells an older Tade’s question by the form being what the agent is doing', () => {
    const doing = { tool: 'AskUserQuestion', about: 'Where is the key?' }
    const older = asking('wants approval: in its lane: Where is the key?', doing)
    expect(agentDoing(older, null, 'need')).toBe('Answer: Where is the key?')
    const prompt = asking('wants approval: in its lane: Claude needs your permission to use Bash', {
      tool: 'Bash',
      about: 'rm -rf dist',
    })
    expect(agentDoing(prompt, null, 'need')).toBe('Wants permission to use Bash')
  })

  it('is nothing about any other reason', () => {
    expect(laneAsked(asking('wants approval: npm i stripe'))).toBeNull()
    expect(laneAsked({})).toBeNull()
  })
})

describe('what an agent is doing', () => {
  it('says a verb and the file, never the command or its JSON', () => {
    const heredoc = "cd .; python3 - <<'EOF' p='crates/rules/content/heroes.toml' s=open(p).read()"
    expect(doingSaid({ tool: 'Bash', about: heredoc })).toBe('Running a command')
    expect(doingSaid({ tool: 'Bash', about: 'pnpm vitest run packages/web' })).toBe(
      'Running the tests',
    )
    expect(doingSaid({ tool: 'Bash', about: 'git commit --only -m x -- a.ts' })).toBe('Committing')
    expect(doingSaid({ tool: 'Edit', about: 'crates/rules/content/heroes.toml' })).toBe(
      'Editing heroes.toml',
    )
    expect(doingSaid({ tool: 'Read', about: '/Users/x/tade/README.md' })).toBe('Reading README.md')
    expect(doingSaid({ tool: 'Grep', about: 'TODO' })).toBe('Searching the files')
    expect(doingSaid({ tool: 'tade_jev_account', about: '{"finding":"z:b60e5a48"}' })).toBe(
      'Jev account',
    )
    expect(doingSaid({ tool: 'AskUserQuestion', about: 'Which one?' })).toBe(
      'Asking you: Which one?',
    )
    expect(doingSaid({ tool: 'AskUserQuestion', about: '{"questions":[]}' })).toBe('Asking you')
    expect(doingSaid({ tool: 'mystery', about: 'short words' })).toBe('Mystery: short words')
    expect(doingSaid(null)).toBe('')
  })

  it('is what a working row says', () => {
    const task = { approval: null, doing: { tool: 'Write', about: 'src/a.ts' } }
    expect(agentDoing(task, null, 'work')).toBe('Editing a.ts')
  })
})
