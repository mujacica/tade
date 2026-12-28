import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { ConfigSchema, type Setting, settingsOf } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { drawPanel, type PanelContext } from '../src/panels/context.ts'
import { modelClick, modelKey, modelPanel } from '../src/panels/models/state.ts'
import { settingsDropdown } from '../src/panels/settings/control.ts'
import { type Choice, choicesFor, settingsPanel } from '../src/panels/settings/state.ts'
import { COLOUR } from '../src/skin.ts'

// A model picker is one harness's, and says whose.
//
// A model is chosen per harness and never handed across, so every list here
// is the models of the harness it is choosing for — asked of that harness.
// Where it had none to offer there is no list at all, and the harness's own
// sentence stands in its place: another harness's model is a name that fails
// at the next launch, which is the thing this is here to stop.

const context = (over: Partial<PanelContext> = {}): PanelContext =>
  ({
    width: 110,
    height: 30,
    skin: COLOUR,
    pointer: { hover: null, pressed: null },
    models: [],
    modelsFrom: null,
    modelTarget: 'the orchestrator',
    currentModel: null,
    ...over,
  }) as PanelContext

const drawn = (over: Partial<PanelContext>, query = '') =>
  drawPanel({ ...modelPanel('orchestrator'), query }, context(over)).panel.rows.map((row) =>
    stripTerminalSequences(row),
  )

const setting = (path: string, config: Record<string, unknown> = {}): Setting => {
  const found = settingsOf(ConfigSchema.parse(config))
    .flatMap((group) => group.settings)
    .find((one) => one.path === path)
  if (!found) throw new Error(`no setting called ${path}`)
  return found
}

const choice = (value: string, harness?: string): Choice => ({
  value,
  label: value,
  group: 'anthropic',
  ...(harness ? { harness } : {}),
})

describe('a setting that chooses a model', () => {
  // Pi Durable is the one harness a config can name, so what another harness
  // offered is a choice filed under a name no setting is for — what a model
  // list remembered from a harness Tade no longer has looks like.
  const offered = [
    choice('anthropic/claude-opus-5', 'durable'),
    choice('anthropic/claude-sonnet-5', 'durable'),
    choice('openrouter/moonshotai/kimi-k2.6', 'pi'),
  ]

  it('offers only what the harness it is for runs', () => {
    // The route runs Pi Durable, so a model filed under another harness is not
    // a choice here: it would be a name Pi Durable never offered.
    const agent = setting('workers.routes.default.model', {
      workers: { routes: { default: { harness: 'durable' } } },
    })
    expect(choicesFor(agent, offered).map((one) => one.value)).toEqual([
      'anthropic/claude-opus-5',
      'anthropic/claude-sonnet-5',
    ])
  })

  it('asks the same question of the orchestrator, which chooses its own', () => {
    const thinker = setting('orchestrator.model', { orchestrator: { harness: 'durable' } })
    expect(choicesFor(thinker, offered).map((one) => one.value)).toEqual([
      'anthropic/claude-opus-5',
      'anthropic/claude-sonnet-5',
    ])
  })

  it('leaves in a model that came back before anybody asked whose it was', () => {
    const thinker = setting('orchestrator.model', { orchestrator: { harness: 'durable' } })
    expect(choicesFor(thinker, [choice('anthropic/claude-opus-5')])).toHaveLength(1)
  })

  it('offers nothing for a harness nobody has asked, and says which it is', () => {
    // A harness nothing has been asked about yet, and a model of another
    // harness is no model at all here — so the list is empty, and the box has
    // to say *why*. "Nothing matches that" was what it said, which sent
    // somebody looking for a model they had typed correctly: the query matched
    // nothing because there was nothing to match.
    const elsewhere = [choice('openrouter/moonshotai/kimi-k2.6', 'pi')]
    const thinker = setting('orchestrator.model', { orchestrator: { harness: 'durable' } })
    expect(choicesFor(thinker, elsewhere)).toEqual([])
    const box = settingsDropdown(
      { ...settingsPanel('orchestrator'), dropdown: { path: thinker.path, query: '', index: 0 } },
      thinker,
      context({ choices: elsewhere }),
    ).rows.map((row) => stripTerminalSequences(row))
    expect(box.join('\n')).toContain('No models yet')

    // And where there *are* models, a query that matches none of them is the
    // query's own answer and still says so.
    const searched = settingsDropdown(
      {
        ...settingsPanel('orchestrator'),
        dropdown: { path: thinker.path, query: 'zzz', index: 0 },
      },
      thinker,
      context({ choices: offered }),
    ).rows.map((row) => stripTerminalSequences(row))
    expect(searched.join('\n')).toContain('Nothing matches that')
  })
})

describe('the model picker', () => {
  const pi = {
    models: [{ id: 'openrouter/moonshotai/kimi-k2.6', provider: 'openrouter', name: 'Kimi K2.6' }],
    modelsFrom: { harness: 'pi', why: null },
  }

  it('says what it is on now, and never by the harness', () => {
    const rows = drawn({ ...pi, currentModel: 'kimi-k2.6' }).join('\n')
    expect(rows).toContain('the orchestrator is on kimi-k2.6')
    expect(rows).toContain('1 of 1')
    expect(rows).not.toMatch(/\bin pi\b/)
  })

  it('says the harness’s own words where it had none to offer, and shows no list', () => {
    const rows = drawn({
      models: [],
      modelsFrom: {
        harness: 'codex',
        why: 'names its own models, and the codex on this machine did not answer',
      },
    }).join('\n')
    expect(rows).toContain('Names its own models, and the codex on this machine did not')
    // Nothing else's catalog stands in for it.
    expect(rows).not.toContain('moonshotai')
    expect(rows).toContain('0 of 0')
  })

  it('says it is the harness’s list that has nothing like what was typed', () => {
    // Which is a different thing from a harness that could not say at all.
    const rows = drawn(pi, 'opus').join('\n')
    expect(rows).toContain('No model like that.')
  })

  // Opened at once on what the harness said last, while it is asked again: a
  // list that changes under you a moment later is one you were told about.
  it('says it is asking, under what the harness said last', () => {
    const rows = drawn({ ...pi, modelsFrom: { harness: 'pi', why: null, asking: true } })
    expect(rows.join('\n')).toContain('kimi-k2.6')
    expect(rows.some((row) => row.includes('asking what it runs…'))).toBe(true)
  })

  it('says it is asking where it has nothing yet, rather than that nothing matched', () => {
    const rows = drawn({ models: [], modelsFrom: { harness: 'codex', why: null, asking: true } })
    const shown = rows.join('\n')
    expect(shown).toContain('asking what it runs…')
    expect(shown).not.toContain('No model like that')
  })

  it('keeps its height while it asks, and when the answer comes', () => {
    const asking = drawn({ ...pi, modelsFrom: { harness: 'pi', why: null, asking: true } })
    expect(asking.length).toBe(drawn(pi).length)
  })
})

describe('the models of a project with links', () => {
  const ID = 'claude-code/claude-opus-5-6'
  const linked = (account: string, use: string, here: boolean) => ({
    id: ID,
    provider: 'claude-code',
    name: 'Claude Opus 5.6',
    link: { account, use, here, ...(here ? {} : { off: 'on another account than it runs on' }) },
  })
  const models = [linked('bluefin-pro', 'heavy', false), linked('bluefin-team', 'normal', true)]
  const panel = { ...modelPanel('tides/fix'), index: 0 }

  it('are listed under their accounts with the work they are for, the agent’s own marked', () => {
    const rows = drawn({ models, currentModel: ID })
    const at = (words: string) => rows.findIndex((row) => row.includes(words))
    expect(at('bluefin-pro')).toBeGreaterThan(-1)
    expect(rows[at('heavy')]).not.toContain('●')
    expect(at('heavy')).toBeLessThan(at('normal'))
    expect(rows[at('normal')]).toContain('●')
  })

  it('are chosen on the agent’s own account, and another’s says why not', () => {
    const other = modelKey(panel, 'enter', '\r', models)
    expect(other).toMatchObject({ panel: { error: expect.stringContaining('another account') } })
    expect(other).not.toHaveProperty('submit', true)
    expect(modelClick(panel, 'row:0', models)).not.toHaveProperty('submit', true)
    expect(modelKey({ ...panel, index: 1 }, 'enter', '\r', models)).toMatchObject({
      submit: true,
      choice: ID,
    })
  })
})
