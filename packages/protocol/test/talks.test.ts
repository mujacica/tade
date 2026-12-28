import { describe, expect, it } from 'vitest'
import {
  ConversationId,
  orchestratorConversation,
  orchestratorOf,
  StreamName,
  streamFor,
  streamOf,
} from '../src/frames.ts'
import { fitGlance, Glance, glanceFor } from '../src/glance.ts'

// A company orchestrator's conversation (`orchestrator:u_1~acme`) and a glance's orchestrators and
// tokens by model: one string a stream reads as it always did, and fields only a hello that reads
// them is sent.

describe('a company orchestrator’s conversation', () => {
  it('is one string a stream reads, and Tade’s own is spelled as it always was', () => {
    expect(orchestratorConversation('u_1')).toBe('orchestrator:u_1')
    const company = orchestratorConversation('u_1', 'acme')
    expect(company).toBe('orchestrator:u_1~acme')
    expect(ConversationId.safeParse(company).success).toBe(true)
    expect(streamFor(company)).toBe('conversation/orchestrator:u_1~acme')
    expect(streamOf(streamFor(company))).toEqual({ kind: 'conversation', conversation: company })
  })

  it('says whose it is, and is none where the id is not a company’s', () => {
    expect(orchestratorOf('orchestrator:u_1')).toEqual({ user: 'u_1', talk: null })
    expect(orchestratorOf('orchestrator:u_1~acme-web')).toEqual({ user: 'u_1', talk: 'acme-web' })
    for (const bad of ['orchestrator:u_1~', 'orchestrator:u_1~Acme', 'orchestrator:u_1~../x']) {
      expect(orchestratorOf(bad), bad).toBeNull()
      expect(StreamName.safeParse(`conversation/${bad}`).success, bad).toBe(false)
    }
    expect(orchestratorOf('agent:a/b')).toBeNull()
  })
})

describe('a glance’s orchestrators and tokens by model', () => {
  const glance: Glance = {
    projects: [],
    projectsMore: 0,
    tasks: [],
    tasksMore: 0,
    queue: [],
    queueMore: 0,
    talks: [
      { id: null, name: 'Tade', busy: false, fresh: false, projects: ['app'], projectsMore: 0 },
      {
        id: 'acme',
        name: 'Acme',
        busy: true,
        fresh: true,
        projects: ['acme-web'],
        projectsMore: 0,
      },
    ],
    models: { rows: [{ model: 'claude-opus-5-5', tokens: 1_200 }], others: null },
  }

  it('go only to a hello that reads them, and absent is not none', () => {
    expect(Glance.safeParse(glance).success).toBe(true)
    const older = glanceFor(glance, { asks: true, documents: true, vitals: true })
    expect(older.talks).toBeUndefined()
    expect(older.models).toBeUndefined()
    const newer = glanceFor(glance, {
      asks: true,
      documents: true,
      vitals: true,
      talks: true,
      models: true,
    })
    expect(newer.talks).toEqual(glance.talks)
    expect(newer.models).toEqual(glance.models)
  })

  it('are kept whole by a fit, as the jobs are', () => {
    const fitted = fitGlance(glance, 4_000)
    expect(fitted.talks).toEqual(glance.talks)
    expect(fitted.models).toEqual(glance.models)
  })
})
