import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { promptPanel } from '../../src/panels/small/state.ts'
import { talkTab } from '../../src/talk-tab.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Machine } from '../../src/wire/machine.ts'

// What Tade needs of the machine, and who it runs as.
//
// The rule this subject exists to keep is one sentence: **nothing here
// installs anything**. The exact command is on the page before it runs, and
// running it types that command into a terminal you are looking at — so what
// is asserted here is the *order*: the terminal is in front before a key of it
// is typed, and with nowhere to open one the command is said back rather than
// run somewhere nobody can see it.
//
// Built by hand rather than through the harness, like `checks.test.ts` beside
// it: what these methods do is ask the client for a terminal and ask the deps
// to show it, and a real window would answer that with a real PTY.
//
// What the programs Tade runs are, and running an update, is `updates.test.ts`
// beside this one: the Updates subject, which runs one in a terminal opened
// here.

interface Did {
  what: string
  with: unknown[]
}

/** A window for this subject, and everything it asked of the world. */
function wiring(
  over: {
    project?: string | null
    terminal?: { id: string } | Error
    credentials?: Record<string, 'signed-in' | 'api-key' | 'env-key'>
    /** The accounts each harness reports, with the provider each declares. */
    accounts?: {
      harness: string
      provider: string | null
      signedIn: boolean
      ownName?: string
      name?: string
    }[]
    fails?: string
  } = {},
) {
  const did: Did[] = []
  let state: AppState = initialState()
  const client = {
    terminal(name: string, project: string) {
      did.push({ what: 'terminal', with: [name, project] })
      if (over.terminal instanceof Error) throw over.terminal
      if (!over.terminal) throw new Error('none open under that name')
      return over.terminal
    },
    async openTerminal(spec: Record<string, unknown>) {
      did.push({ what: 'openTerminal', with: [spec] })
      if (over.fails) throw new Error(over.fails)
      return { id: 'term-1' }
    },
    async runInTerminal(id: string, command: string) {
      did.push({ what: 'runInTerminal', with: [id, command] })
    },
    async accounts() {
      did.push({ what: 'accounts', with: [] })
      if (over.fails) throw new Error(over.fails)
      return (over.accounts ?? [{ harness: 'durable', provider: null, signedIn: false }]).map(
        (one) => ({
          harness: one.harness,
          name: one.name ?? null,
          provider: one.provider,
          ownName: one.ownName ?? null,
          status: { signedIn: one.signedIn, who: null, plan: null, problem: null },
        }),
      )
    },
    async signOut(harness: string, name: string | null) {
      did.push({ what: 'signOut', with: [harness, name] })
    },
    async useAccount(harness: string, name: string | null) {
      did.push({ what: 'useAccount', with: [harness, name] })
    },
    async removeAccount(name: string) {
      did.push({ what: 'removeAccount', with: [name] })
    },
  }
  const wire = {
    opts: {
      config: ConfigSchema.parse({ projects: { shop: { root: '/tmp/shop' } } }),
      home: '/tmp/home',
      client,
      credentials: over.credentials ? async () => over.credentials : undefined,
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => 1_000,
    openedAt: 0,
    draw: () => {},
    note: (err: unknown) => {
      state = { ...state, notice: err instanceof Error ? err.message : String(err) } as AppState
    },
  } as unknown as Wiring
  if (over.project !== undefined) state = { ...state, project: over.project } as AppState
  return { wire, did, at: () => state }
}

const deps = (did: Did[]) => ({
  reload: () => did.push({ what: 'reload', with: [] }),
  terminalSize: () => ({ cols: 100, rows: 30 }),
  showTerminal: async (id: string) => {
    did.push({ what: 'showTerminal', with: [id] })
  },
  onScreenWith: async (flow: (ui: never) => Promise<void>) => {
    did.push({ what: 'onScreenWith', with: [] })
    await flow({ say: () => {}, run: async () => 0 } as never)
  },
  useConfig: () => did.push({ what: 'useConfig', with: [] }),
  refreshModels: async () => {
    did.push({ what: 'refreshModels', with: [] })
  },
  writeSetting: async (path: string, value: string) => {
    did.push({ what: 'writeSetting', with: [path, value] })
    if (value === 'work') throw new Error('"work" is already a durable account')
    return 'Saved. It applies now.'
  },
  restartOrchestrator: () => did.push({ what: 'restartOrchestrator', with: [] }),
})

const machine = (world: ReturnType<typeof wiring>) => new Machine(world.wire, deps(world.did))

describe('running something where somebody can watch it', () => {
  it('opens a terminal, puts it in front, and only then types the command', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).watchCommand('updates', 'brew upgrade tmux')

    // The order is the point. A command typed into a terminal nobody has been
    // shown is a command run behind their back, which is exactly what the page
    // promises does not happen.
    expect(world.did.map((one) => one.what)).toEqual([
      'terminal',
      'openTerminal',
      'showTerminal',
      'runInTerminal',
    ])
    expect(world.did.at(-1)?.with).toEqual(['term-1', 'brew upgrade tmux'])
  })

  it('opens it the size of the pane it will be drawn in', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).watchCommand('updates', 'npm i -g tade-sh')
    expect(world.did[1]?.with[0]).toEqual({
      project: 'shop',
      name: 'updates',
      cols: 100,
      rows: 30,
    })
  })

  it('uses the terminal of that name again rather than opening a second', async () => {
    const world = wiring({ project: 'shop', terminal: { id: 'already-here' } })
    await machine(world).watchCommand('updates', 'brew upgrade tmux')
    expect(world.did.map((one) => one.what)).toEqual(['terminal', 'showTerminal', 'runInTerminal'])
    expect(world.did.at(-1)?.with[0]).toBe('already-here')
  })

  it('closes the page it was pressed on, so the terminal is what is in front', async () => {
    const world = wiring({ project: 'shop' })
    world.wire.put({ ...world.at(), panel: { kind: 'settings' } } as AppState)
    await machine(world).watchCommand('updates', 'brew upgrade tmux')
    expect(world.at().panel).toBeNull()
  })

  it('says the command back where there is no folder to open a shell in', async () => {
    const world = wiring({ project: null })
    ;(world.wire.opts as unknown as { config: unknown }).config = ConfigSchema.parse({})
    await machine(world).watchCommand('updates', 'brew upgrade tmux')

    // No project, no folder. The command is the answer — and it is never run
    // somewhere nobody chose.
    expect(world.at().notice).toBe('Run it yourself: brew upgrade tmux')
    expect(world.did).toEqual([])
  })

  it('falls back to the project it has where none is in front', async () => {
    const world = wiring({ project: null })
    await machine(world).watchCommand('updates', 'brew upgrade tmux')
    expect(world.did[0]?.with).toEqual(['updates', 'shop'])
  })

  it('says what went wrong rather than throwing out of a button', async () => {
    const world = wiring({ project: 'shop', fails: 'no room for another terminal' })
    await machine(world).watchCommand('updates', 'brew upgrade tmux')
    expect(world.at().notice).toBe('no room for another terminal')
  })
})

describe('who Tade runs as', () => {
  it('says how a provider is paid for, in the words a page that asked says it in', async () => {
    const world = wiring({
      credentials: { anthropic: 'signed-in', openai: 'api-key', openrouter: 'env-key' },
    })
    const subject = machine(world)
    await subject.loadAccounts()

    expect(subject.credential('anthropic')).toBe('signed in')
    expect(subject.credential('openai')).toBe('API key')
    expect(subject.credential('openrouter')).toBe('env API key')
    // Nothing recorded is nothing said, rather than a guess at how it is paid for.
    expect(subject.credential('mistral')).toBeNull()
    expect(subject.credential(null)).toBeNull()
  })

  it('says nothing is wrong where a credential was found, and nothing before any was read', async () => {
    const world = wiring({ credentials: { anthropic: 'signed-in' } })
    const subject = machine(world)
    // Nobody has looked yet. "Not signed in" and "nobody has looked" are two
    // answers, and a warning drawn before anybody looked is about nothing.
    expect(subject.credentialProblem('anthropic')).toBeNull()
    expect(subject.credentialProblem('mistral')).toBeNull()

    await subject.loadAccounts()
    // That a thing works is not news, and the strip only has room for what
    // needs somebody.
    expect(subject.credentialProblem('anthropic')).toBeNull()
    expect(subject.credentialProblem('mistral')).toBe('not signed in')
    expect(subject.credentialProblem(null)).toBeNull()
  })

  it('counts a signed-in harness as a credential for the provider it declares', async () => {
    // A Claude subscription is not a key and is in no `auth.json`: it is
    // Claude Code being signed in, and Claude Code declares that it talks to
    // `anthropic`. Only keys were read, so the orchestrator on that very
    // subscription said "not signed in" while agents on it worked — which is
    // the whole of what "that should be connected" was.
    const world = wiring({
      credentials: { openrouter: 'env-key' },
      accounts: [
        { harness: 'pi', provider: null, signedIn: true },
        { harness: 'claude-code', provider: 'anthropic', signedIn: true },
        { harness: 'codex', provider: 'openai', signedIn: false },
      ],
    })
    const subject = machine(world)
    await subject.loadAccounts()
    expect(subject.paidBy('anthropic')).toBe('signed-in')
    expect(subject.credentialProblem('anthropic')).toBeNull()
    expect(subject.credential('anthropic')).not.toBeNull()
    // A harness that is *not* signed in pays for nothing, and one that
    // declares no provider — pi, whose providers are its own `auth.json`'s to
    // say, one per model — speaks for none of them either.
    expect(subject.credentialProblem('openai')).toBe('not signed in')
    // And a key still wins where there is one: that is the order the harness
    // itself asks in.
    expect(subject.paidBy('openrouter')).toBe('env-key')
  })

  it('never calls a subscription the orchestrator is answering on "not signed in"', async () => {
    // The orchestrator on `claude-code/claude-opus-5-5`, as the account
    // `personal`: a Claude subscription Claude Code is signed in to. No key is
    // for `claude-code`, and Pi Durable declares no provider, so asking only
    // the keys and the declared providers drew it red while it answered fine.
    const world = wiring({
      credentials: { anthropic: 'signed-in', openrouter: 'env-key' },
      accounts: [
        { harness: 'durable', provider: null, signedIn: false },
        { harness: 'durable', name: 'personal', provider: null, signedIn: true },
      ],
    })
    const subject = machine(world)
    await subject.loadAccounts()
    const personal = { harness: 'durable', account: 'personal' }
    expect(subject.credentialProblem('claude-code', personal)).toBeNull()
    // It is the sign-in it runs as that says: the own sign-in here is signed out.
    expect(subject.credentialProblem('claude-code', { harness: 'durable', account: null })).toBe(
      'not signed in',
    )
    // A sign-in nobody has read is nobody having looked, never "not signed in".
    expect(
      subject.credentialProblem('claude-code', { harness: 'durable', account: 'work' }),
    ).toBeNull()
    // And a provider a key pays for still needs one.
    expect(subject.credentialProblem('mistral', personal)).toBe('not signed in')
    expect(subject.credentialProblem('openrouter', personal)).toBeNull()
  })

  it('keeps what it read when the credentials cannot be read again, and says so', async () => {
    const world = wiring({ credentials: { anthropic: 'signed-in' } })
    const subject = machine(world)
    await subject.loadAccounts()
    ;(world.wire.opts as unknown as { credentials: () => Promise<never> }).credentials =
      async () => {
        throw new Error('the keys could not be read')
      }
    await subject.loadAccounts()
    // A look that failed is not a look that found nothing. An empty answer here
    // would tell somebody they are signed out of the provider they are talking
    // through, which is the one thing worse than saying nothing.
    expect(subject.credential('anthropic')).toBe('signed in')
    expect(subject.credentialProblem('anthropic')).toBeNull()
    // And the failure itself reaches the strip in words: nothing else in the
    // window would notice, since what is drawn is the last good read.
    expect(world.at().notice).toBe('the keys could not be read')
  })

  it('reads the models again after signing in, because signing in changes them', async () => {
    const world = wiring({ credentials: { anthropic: 'signed-in' } })
    await machine(world).loadAccounts()
    // The accounts are read with the keys, because a sign-in *is* a credential
    // for the provider its harness declares and the two halves of "paid by"
    // must never be read apart — side by side, so the one beat this is read on
    // is no slower than it was when it read half the answer.
    expect([...world.did.map((one) => one.what)].sort()).toEqual(['accounts', 'refreshModels'])
  })

  it('keeps the accounts it had when the workbench cannot be asked', async () => {
    const world = wiring({ project: 'shop' })
    const subject = machine(world)
    await subject.loadAccountViews()
    ;(world.wire.opts as unknown as { client: { accounts: unknown } }).client.accounts =
      async () => {
        throw new Error('the workbench has gone')
      }
    // An empty Accounts page reads as "you are signed in to nothing", which is
    // a different and much worse thing to say than nothing at all.
    await expect(subject.loadAccountViews()).resolves.toBeUndefined()
  })
})

describe('doing something to an account', () => {
  it('signs one out and reads the accounts back', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).accountAction('account:sign-out:durable:work')
    expect(world.did.map((one) => one.what)).toEqual(['signOut', 'accounts'])
    expect(world.did[0]?.with).toEqual(['durable', 'work'])
  })

  it('has new agents run as one, naming what that means on the page', async () => {
    const world = wiring({ project: 'shop' })
    world.wire.put({ ...world.at(), panel: { kind: 'settings' } } as AppState)
    await machine(world).accountAction('account:use:durable:work')
    expect(world.did[0]?.with).toEqual(['durable', 'work'])
    expect((world.at().panel as { saved?: string })?.saved).toBe('New agents run as work.')
  })

  it('says the harness’s own sign-in is what an unnamed account means', async () => {
    const world = wiring({ project: 'shop' })
    world.wire.put({ ...world.at(), panel: { kind: 'settings' } } as AppState)
    await machine(world).accountAction('account:use:durable:')
    expect((world.at().panel as { saved?: string })?.saved).toBe(
      'New agents run as its own sign-in.',
    )
  })

  it('takes Removing… off the page when the removal answers, and says why it failed', async () => {
    const world = wiring({ project: 'shop' })
    const panel = {
      kind: 'settings',
      removing: 'account:remove:durable:work',
      saved: 'Removing work…',
      error: null,
    }
    world.wire.put({ ...world.at(), panel } as unknown as AppState)
    Object.assign(world.wire.opts.client, {
      removeAccount: async () => {
        throw new Error('builder runs as work: stop it first')
      },
    })
    await machine(world).accountAction('account:remove:durable:work')
    expect(world.at().panel).toMatchObject({
      removing: null,
      saved: null,
      error: 'builder runs as work: stop it first',
    })
  })

  it('says a removal that failed after its page was closed where the window says what went wrong', async () => {
    const world = wiring({ project: 'shop' })
    Object.assign(world.wire.opts.client, {
      removeAccount: async () => {
        throw new Error('builder runs as work: stop it first')
      },
    })
    await machine(world).accountAction('account:remove:durable:work')
    expect(world.at().notice).toBe('work: builder runs as work: stop it first')
  })

  it('never removes an account nobody named', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).accountAction('account:remove:durable:')
    expect(world.did.map((one) => one.what)).toEqual(['accounts'])
  })

  it('asks for a name before adding one, rather than inventing it', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).accountAction('account:add-key:durable:')
    const panel = world.at().panel as { kind: string; title: string; target: string }
    expect(panel.kind).toBe('prompt')
    expect(panel.title).toBe('Add an account paid with an API key')
    // The harness and which kind it is, carried on the panel: what comes back
    // is a name, and by then nothing else remembers what it is a name for.
    expect(panel.target).toBe('durable\u0000api-key')
    // Nothing happened to any account yet.
    expect(world.did).toEqual([])
  })

  it('asks for the key itself against the account it belongs to', async () => {
    const world = wiring({ project: 'shop' })
    await machine(world).accountAction('account:key:durable:work')
    const panel = world.at().panel as { title: string; target: string }
    expect(panel.title).toBe("work's API key")
    expect(panel.target).toBe('work')
  })

  it('changes a custom endpoint: its address and model, and one header at a time', async () => {
    const world = wiring({ project: 'shop' })
    const client = world.wire.opts.client as unknown as Record<string, unknown>
    const headers = { 'X-Team': 'made-up-a', 'X-Org': 'made-up-b' }
    Object.assign(client, {
      config: {
        accounts: {
          box: { kind: 'endpoint', endpoint: 'http://box.test/v1', model: 'qwen3', headers },
        },
      },
      setEndpoint: async (...req: unknown[]) => {
        world.did.push({ what: 'setEndpoint', with: req })
        return 'box is changed.'
      },
    })
    const subject = machine(world)
    const ask = async (verb: string) => {
      await subject.accountAction(`account:${verb}:durable:box`)
      return world.at().panel as ReturnType<typeof promptPanel>
    }
    const answer = async (panel: ReturnType<typeof promptPanel>, text: string) => {
      world.did.length = 0
      await subject.prompts()[panel.purpose]?.(panel, text, undefined)
      return world.did.find((one) => one.what === 'setEndpoint')?.with
    }
    const change = await ask('endpoint')
    expect(change).toMatchObject({ target: 'box', text: 'http://box.test/v1 qwen3' })
    expect(await answer(change, 'http://new.test/v1 llama')).toEqual([
      'box',
      { endpoint: 'http://new.test/v1', model: 'llama' },
    ])
    expect(await answer(change, 'http://new.test/v1')).toEqual([
      'box',
      { endpoint: 'http://new.test/v1', model: null },
    ])
    // It is asked for by name: no value it has is on the panel.
    const header = await ask('header')
    expect(header.headers).toEqual(['X-Team', 'X-Org'])
    expect(JSON.stringify(header)).not.toContain('made-up')
    expect(await answer(header, 'x-team: made-up-c')).toEqual([
      'box',
      { headers: { 'X-Org': 'made-up-b', 'x-team': 'made-up-c' } },
    ])
    expect(world.at().panel).toMatchObject({ saved: 'box is sent x-team with every request.' })
    expect(await answer(header, 'X-Org:')).toEqual(['box', { headers: { 'X-Team': 'made-up-a' } }])
    await expect(answer(header, 'X-Else:')).rejects.toThrow('no header called X-Else')
    // Its key may be taken away, which an API-key account's may not.
    expect((await ask('key')).empty).toBe(true)
  })

  it('signs in through the harness’s own sign-in, on a screen of its own', async () => {
    const world = wiring({ project: 'shop', credentials: {} })
    ;(world.wire.opts as unknown as { client: Record<string, unknown> }).client.signInFor = () => ({
      how: 'Type /login.',
      launch: { command: '/bin/echo', args: ['login'], env: {} },
    })
    await machine(world).accountAction('account:sign-in:durable:work')
    // A subscription token never passes through Tade: its own sign-in runs in
    // a terminal a person can see, and then the accounts are read again.
    expect(world.did.map((one) => one.what)).toEqual(['onScreenWith', 'refreshModels', 'accounts'])
  })

  it('asks what to call a harness’s own sign-in, starting from what it is called', async () => {
    const world = wiring({
      project: 'shop',
      accounts: [{ harness: 'durable', provider: 'anthropic', signedIn: true, ownName: 'sentry' }],
    })
    const subject = machine(world)
    await subject.loadAccountViews()
    world.did.length = 0
    await subject.accountAction('account:name:durable:')
    const panel = world.at().panel as {
      kind: string
      purpose: string
      title: string
      text: string
      target: string
    }
    expect(panel).toMatchObject({
      kind: 'prompt',
      purpose: 'account-own-name',
      title: 'Name your own sign-in',
      text: 'sentry',
      target: 'durable',
    })
    // Nothing is written until a name comes back.
    expect(world.did).toEqual([])
  })

  it('writes the name as the setting its Models row writes, and says so on the Accounts page', async () => {
    const world = wiring({ project: 'shop' })
    const prompt = machine(world).prompts()['account-own-name']
    await prompt?.(
      { ...promptPanel('account-own-name', 'Name it', 'NAME'), target: 'durable' },
      'Sentry',
      undefined,
    )
    expect(world.did[0]).toEqual({
      what: 'writeSetting',
      with: ['workers.default_names.durable', 'sentry'],
    })
    expect(world.at().panel).toMatchObject({ kind: 'settings', saved: 'Saved. It applies now.' })
    // The page reads the accounts back, so the row says the new name.
    expect(world.did.map((one) => one.what)).toEqual(['writeSetting', 'accounts'])
  })

  it('writes nothing for an empty name where there was none to take away', async () => {
    const world = wiring({ project: 'shop' })
    const prompt = machine(world).prompts()['account-own-name']
    await prompt?.(
      { ...promptPanel('account-own-name', 'Name it', 'NAME'), target: 'durable' },
      '',
      undefined,
    )
    expect(world.did).toEqual([])
    expect(world.at().panel).toMatchObject({ kind: 'settings', saved: null })
  })

  it('takes a name away with an empty one', async () => {
    const world = wiring({
      project: 'shop',
      accounts: [{ harness: 'durable', provider: 'anthropic', signedIn: true, ownName: 'sentry' }],
    })
    const subject = machine(world)
    await subject.loadAccountViews()
    world.did.length = 0
    await subject
      .prompts()
      ['account-own-name']?.(
        { ...promptPanel('account-own-name', 'Name it', 'NAME'), target: 'durable' },
        '',
        undefined,
      )
    expect(world.did[0]).toEqual({
      what: 'writeSetting',
      with: ['workers.default_names.durable', ''],
    })
  })

  it('asks for a folder and hands it to the act each button is', async () => {
    const world = wiring({ project: 'shop' })
    const client = world.wire.opts.client as unknown as Record<string, unknown>
    const act = (what: string) => async (req: unknown) => {
      world.did.push({ what, with: [req] })
      return 'It is an account now.'
    }
    Object.assign(client, {
      moveOwnSignIn: act('moveOwnSignIn'),
      addAccount: act('addAccount'),
      orchestratorSignIn: () => null,
    })
    const subject = machine(world)
    const answer = async (id: string, text: string) => {
      await subject.accountAction(id)
      const panel = world.at().panel as ReturnType<typeof promptPanel>
      expect(panel.kind).toBe('prompt')
      world.did.length = 0
      await subject.prompts()[panel.purpose]?.(panel, text, undefined)
      return world.did.find((one) => !['accounts', 'useConfig'].includes(one.what))
    }
    expect(await answer('account:folder:durable:home', '')).toEqual({
      what: 'writeSetting',
      with: ['accounts.home.folder', ''],
    })
    expect(await answer('account:add-folder:durable:', 'Home ~/my folder')).toEqual({
      what: 'addAccount',
      with: [{ name: 'home', harness: 'durable', folder: '~/my folder' }],
    })
    await expect(answer('account:add-folder:durable:', '~/.claude-home')).rejects.toThrow(
      /say its name and then its folder/,
    )
    expect(await answer('account:move-own:durable:', '~/.claude-home')).toEqual({
      what: 'moveOwnSignIn',
      with: [{ folder: '~/.claude-home' }],
    })
    // The orchestrator ran as it, so it goes on as the account.
    expect(world.did.map((one) => one.what)).toContain('restartOrchestrator')
    world.did.length = 0
    await subject.accountAction('account:own-off:durable:')
    expect(world.did[0]).toEqual({
      what: 'writeSetting',
      with: ['workers.own_sign_in', 'false'],
    })
  })

  it('leaves the prompt to say why a name was refused, writing nothing else', async () => {
    const world = wiring({ project: 'shop' })
    const prompt = machine(world).prompts()['account-own-name']
    await expect(
      prompt?.(
        { ...promptPanel('account-own-name', 'Name it', 'NAME'), target: 'durable' },
        'work',
        undefined,
      ),
    ).rejects.toThrow('already a durable account')
    expect(world.did.map((one) => one.what)).toEqual(['writeSetting'])
  })

  it('says what went wrong on the page rather than throwing out of a click', async () => {
    const world = wiring({ project: 'shop' })
    world.wire.put({ ...world.at(), panel: { kind: 'settings' } } as AppState)
    ;(world.wire.opts as unknown as { client: Record<string, unknown> }).client.signOut =
      async () => {
        throw new Error('claude is not installed')
      }
    await machine(world).accountAction('account:sign-out:durable:work')
    expect((world.at().panel as { error?: string })?.error).toBe('claude is not installed')
  })
})

describe('/login on the orchestrator’s line', () => {
  /** A window whose orchestrator runs on Pi Durable as `work`, and the sign-in its harness offers. */
  function signingIn(over: { exit?: number; throws?: string } = {}) {
    const world = wiring({ project: 'shop' })
    const opts = world.wire.opts as unknown as { config: unknown; client: Record<string, unknown> }
    opts.config = ConfigSchema.parse({
      projects: { shop: { root: '/tmp/shop' } },
      accounts: { work: { harness: 'durable' } },
      orchestrator: { harness: 'durable', account: 'work' },
    })
    opts.client.signInFor = (harness: string, name: string | null) => {
      world.did.push({ what: 'signInFor', with: [harness, name] })
      if (over.throws) throw new Error(over.throws)
      return { how: 'Follow Claude Code.', launch: { command: 'claude', args: ['auth'], env: {} } }
    }
    const said: string[] = []
    const ran: unknown[][] = []
    const subject = new Machine(world.wire, {
      ...deps(world.did),
      onScreenWith: async (flow: (ui: never) => Promise<void>) => {
        world.did.push({ what: 'onScreenWith', with: [] })
        await flow({
          say: (line: string) => said.push(line),
          run: async (...args: unknown[]) => {
            ran.push(args)
            return over.exit ?? 0
          },
        } as never)
      },
    })
    return { world, subject, said, ran }
  }

  it('is a command the window answers, never a sentence for the model', () => {
    const { subject } = signingIn()
    expect(subject.actions()['/login']).toBeTypeOf('function')
  })

  it('signs in the account the orchestrator runs as, in a terminal here, then starts it again on it', async () => {
    const { world, subject, said, ran } = signingIn()
    await subject.logIn()
    // Its harness and `orchestrator.account`, through the harness's own sign-in.
    expect(world.did[0]).toEqual({ what: 'signInFor', with: ['durable', 'work'] })
    expect(ran).toEqual([['work', 'claude', ['auth'], {}]])
    expect(said).toEqual(['  The orchestrator runs as work. Follow Claude Code.'])
    expect(world.did.map((one) => one.what)).toEqual([
      'signInFor',
      'onScreenWith',
      'refreshModels',
      'restartOrchestrator',
    ])
  })

  it('leaves the orchestrator as it was where the sign-in did not finish, and says so', async () => {
    const { world, subject } = signingIn({ exit: 130 })
    await subject.logIn()
    expect(world.did.map((one) => one.what)).not.toContain('restartOrchestrator')
    expect(world.at().notice).toBe(
      "work's sign-in ended before it finished: the orchestrator is as it was",
    )
  })

  it('says why where its harness has nothing to sign in to, opening nothing', async () => {
    const { world, subject } = signingIn({ throws: 'work has nothing to sign in to' })
    await subject.logIn()
    expect(world.did.map((one) => one.what)).toEqual(['signInFor'])
    expect(world.at().notice).toBe(
      'the orchestrator cannot be signed in here: work has nothing to sign in to',
    )
  })

  it('on a linked server’s tab, signs nothing in and says that one signs in on the server', async () => {
    const { world, subject } = signingIn()
    world.wire.put({ ...world.at(), bottom: talkTab('ipax') } as AppState)
    await subject.logIn()
    expect(world.did).toEqual([])
    expect(world.at().notice).toBe("ipax's orchestrator is signed in on ipax, not from here")
  })
})
