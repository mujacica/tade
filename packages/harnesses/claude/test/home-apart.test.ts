import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FIRST_CONVERSATION, nextConversation } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { filedName, homeApart, sessionIdFor } from '../src/transcript.ts'

// Claude Code's folder is one per machine, and the orchestrator's conversation
// has the same name in every Tade home. A scratch window started with a fresh
// `TADE_HOME` found the person's real record, resumed it, and measured it for
// a fresh start.

describe('a Tade home other than the default keeps its orchestrator apart', () => {
  it('is the default home unless TADE_HOME names another', () => {
    expect(homeApart({}, '/u/me')).toBeNull()
    expect(homeApart({ TADE_HOME: '' }, '/u/me')).toBeNull()
    expect(homeApart({ TADE_HOME: '/u/me/.tade' }, '/u/me')).toBeNull()
    expect(homeApart({ TADE_HOME: '/u/me/.tade/' }, '/u/me')).toBeNull()
    expect(homeApart({ TADE_HOME: '/tmp/scratch' }, '/u/me')).toBe('/tmp/scratch')
  })

  it("files only the orchestrator's conversations under the home, never an agent's", () => {
    const later = nextConversation(FIRST_CONVERSATION)
    expect(filedName(FIRST_CONVERSATION, null)).toBe(FIRST_CONVERSATION)
    expect(filedName(FIRST_CONVERSATION, '/tmp/s')).toBe(`${FIRST_CONVERSATION}@/tmp/s`)
    expect(filedName(later, '/tmp/s')).toBe(`${later}@/tmp/s`)
    expect(filedName('tade/orchestrator-reply', '/tmp/s')).toBe('tade/orchestrator-reply')
    expect(filedName('app/refunds', '/tmp/s')).toBe('app/refunds')
  })

  it("never finds or resumes the default home's orchestrator record from a scratch home", async () => {
    const home = tmp('tade-claude-home-')
    const folder = join(home, '.claude', 'projects', '-somewhere')
    mkdirSync(folder, { recursive: true })
    // The person's real conversation, and one of their agents'.
    writeFileSync(join(folder, `${sessionIdFor(FIRST_CONVERSATION)}.jsonl`), '{}\n')
    writeFileSync(join(folder, `${sessionIdFor('app/refunds')}.jsonl`), '{}\n')
    const adapter = (env: NodeJS.ProcessEnv) =>
      new ClaudeAdapter({ runDir: tmp('tcc-'), home, env })

    const theirs = adapter({ TADE_HOME: join(home, '.tade') })
    expect(theirs.conversationKey(FIRST_CONVERSATION)).toBe(sessionIdFor(FIRST_CONVERSATION))
    expect(await theirs.hasConversation(FIRST_CONVERSATION, '/somewhere')).toBe(true)

    const scratch = adapter({ TADE_HOME: tmp('tade-scratch-home-') })
    expect(scratch.conversationKey(FIRST_CONVERSATION)).not.toBe(sessionIdFor(FIRST_CONVERSATION))
    expect(await scratch.hasConversation(FIRST_CONVERSATION, '/somewhere')).toBe(false)
    // Where it would write its own record is not the person's either.
    expect(await scratch.conversation.recordFor(FIRST_CONVERSATION, '/somewhere')).not.toContain(
      sessionIdFor(FIRST_CONVERSATION),
    )
    // An agent's conversation is a project's task, named the same as before.
    expect(scratch.conversationKey('app/refunds')).toBe(sessionIdFor('app/refunds'))
  })
})
