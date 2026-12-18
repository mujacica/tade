import { describe, expect, it } from 'vitest'
import { kindOf } from '../src/draw.ts'
import { bareName, base, callWords, chatter, commandWords, short } from '../src/words.ts'

// A tool call in words, and which of an agent's words only announce the next call: the lane's
// folded view says these, never a raw command line or a tool's arguments as JSON.

const did = (tool: string, input: Record<string, unknown>, path = '') =>
  callWords(tool, input, kindOf(tool), path).did

describe('a command in words', () => {
  it.each([
    ['find src -name "*.ts"', 'Looked for "*.ts" in src'],
    ['ls -la packages/core', 'Listed core'],
    ['cat README.md', 'Read README.md'],
    ['head -20 a.ts', 'Read a.ts'],
    ["sed -i '' 's/a/b/' a.ts", 'Edited a.ts with sed'],
    ['git diff HEAD~1', 'Read the diff of HEAD~1'],
    ['git log --oneline -5', 'Read the git log'],
    ['git show abc123', 'Read commit abc123'],
    ['git grep -n Trouble', 'Searched for "Trouble"'],
    ['git add a.ts b.ts', 'Staged a.ts and b.ts'],
    ['git commit --only -m x -- a.ts', 'Committed'],
    ['git push', 'Pushed'],
    ['git fetch origin', 'Ran git fetch'],
    ['pnpm exec tsc --noEmit -p .', 'Type-checked'],
    ['pnpm exec biome check --write .', 'Ran pnpm biome check'],
    ['npx vitest run', 'Ran the tests'],
    ['node scripts/x.ts', 'Ran x.ts'],
    ['python3 -c "print(1)"', 'Ran a python3 snippet'],
    ['curl -s https://example.com/a', 'Fetched example.com'],
    ['mkdir -p a/b', 'Made b'],
    ['rm -f a.ts', 'Removed a.ts'],
    ['mv a.ts b.ts', 'Moved a.ts'],
    ['cp a.ts b.ts', 'Copied a.ts'],
    ['FOO=1 sudo make build', 'Ran make build'],
    ['timeout 5 rg -e foo -g "*.ts" src', 'Searched for "foo" in src'],
    ['echo hi > out.txt', 'Wrote out.txt'],
    ['grep a x; grep b y; grep c z', 'Searched for "a" in x and 2 more'],
    ['cd /w && export A=1', 'Ran a command'],
  ])('%s', (command, words) => {
    expect(commandWords(command).did).toBe(words)
  })
})

describe('Tade’s tools and the extensions’ in words', () => {
  it.each([
    ['tade_document_ready', { ask: 'Which design?' }, 'Handed over the document: Which design?'],
    ['checks_run', { only: ['types'] }, 'Ran the types checks'],
    ['checks_run', {}, 'Ran the checks'],
    ['checks_list', {}, 'Read how the checks stand'],
    ['checks_log', { check: 'tests' }, 'Read the tests log'],
    ['checks_override', { reason: 'flaky' }, 'Overruled the checks: flaky'],
    ['jev_review', { task: 't' }, 'Read t against the review pack'],
    ['jev_findings', {}, 'Read what was flagged'],
    ['jev_account', { finding: 'f', did: 'fixed' }, 'Accounted for f: fixed'],
    ['jev_ask', { questions: [{}] }, 'Asked the judge 1 question'],
    ['jev_grep', { question: 'where' }, 'Looked for: where'],
    ['sentry_issues', { query: 'is:unresolved' }, 'Listed Sentry issues (is:unresolved)'],
    ['sentry_events', { dataset: 'spans' }, 'Queried Sentry spans'],
    ['sentry_trace', { trace: 'abc' }, 'Read trace abc'],
    ['sentry_stats', { y_axis: 'count()' }, 'Read how count() moved'],
    ['review_list', {}, 'Listed the reviews'],
    ['review_show', { review: '#4' }, 'Read review #4'],
    ['review_open', { title: 'Fix it' }, 'Opened a review: Fix it'],
    ['review_push', {}, 'Pushed to its review'],
    ['review_findings', {}, 'Read what the watches found'],
    ['deps_check', {}, 'Checked the dependencies'],
    ['deps_update', { level: 'patch' }, 'Updated the dependencies (patch)'],
    ['mcp__pi__review_say', { review: '#4' }, 'Commented on review #4'],
  ])('%s', (tool, input, words) => {
    expect(did(tool, input)).toBe(words)
  })

  it('says pi’s own tools by the file and what of it', () => {
    expect(did('read', { path: 'a.ts', offset: 10, limit: 5 }, 'a.ts')).toBe(
      'Read a.ts (lines 10–14)',
    )
    expect(did('edit', { path: 'a.ts' }, 'a.ts')).toBe('Edited a.ts')
    expect(did('grep', { pattern: 'x', path: 'src' }, 'src')).toBe('Searched for "x" in src')
    expect(did('ls', {}, '')).toBe('Listed the folder')
    expect(did('fetch', { url: 'https://a.b/c' })).toBe('Fetched https://a.b/c')
    expect(did('mystery', {})).toBe('Used mystery')
  })

  it('cuts names and words short where a line has no room', () => {
    expect(bareName('mcp__tade_tools__checks_run')).toBe('checks_run')
    expect(base('a/b/c.ts')).toBe('c.ts')
    expect(base('.')).toBe('.')
    expect(short('one two three four five six seven eight nine ten', 20)).toBe(
      'one two three four…',
    )
  })
})

describe('what only announces the next call', () => {
  it.each([
    ['Let me check the tests.', true],
    ['Now let me look at the port. Then the adapter.', false],
    ["OK. I'll read the adapter.", true],
    ['Checking the slug rules.', true],
    ['The design is settled.', false],
    ['', false],
    ['```\nlet me\n```', false],
    [`Let me ${'check '.repeat(80)}`, false],
  ])('%s', (text, folded) => {
    expect(chatter(text)).toBe(folded)
  })
})
