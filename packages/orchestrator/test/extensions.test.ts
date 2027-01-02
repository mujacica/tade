import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, loadConfig, settingsOf, taskDir } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { Workbench } from '@tade/workbench'
import { readJournal } from '@tade/workbench/events'
import { afterEach, describe, expect, it } from 'vitest'
import { durableLaunchOf } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  BUILTIN_EXTENSIONS,
  enabledTools,
  extensionWorkbench,
  loadExtensions,
  oneExtensionsFolder,
  orchestratorExtensions,
  workbenchExtensions,
  writtenTools,
} from '../src/extensions.ts'

// What an extension's work becomes in a real repository: an agent in its own
// worktree, told what it was started for and where that came from, launched
// with the extensions' instructions and pieces.

describe('an agent an extension starts', () => {
  let tade: Workbench | null = null

  afterEach(async () => {
    await tade?.stopEverything().catch(() => {})
    await tade?.close().catch(() => {})
    tade = null
  })

  it('works where agents work, with its context and links, and launches with what extensions give agents', async () => {
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('wx-home-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  shop:\n    root: ${repo.root}\n`)
    const root = tmp('wx-ext-')
    mkdirSync(join(root, 'skills', 'fixing'), { recursive: true })
    const host = await ExtensionHost.load({
      builtin: [
        {
          name: 'errors',
          title: 'Errors',
          description: 'Errors from production.',
          root,
          tools: [
            {
              name: 'errors_issue',
              description: 'One error.',
              parameters: { type: 'object', properties: {} },
              for: ['agent'],
              run: async () => ({ text: 'an error' }),
            },
          ],
          agents: (_ctx, project) => `${project.name} reports errors to the error tracker.`,
          harness: { durable: { skills: ['skills/fixing'] } },
        },
      ],
      config: { extensions: {}, projects: { shop: { root: repo.root } } },
      home,
    })
    let window: ReturnType<typeof extensionWorkbench> | null = null
    tade = await Workbench.open({
      home,
      extensions: workbenchExtensions(host, home, () => window),
    })
    const started: string[] = []
    window = extensionWorkbench(tade, (task) => started.push(task))

    const first = await window.startAgent({
      project: 'shop',
      title: 'fix SHOP-1A',
      prompt: 'Fix SHOP-1A.',
      context: '# SHOP-1A: TypeError in refund',
      links: [{ title: 'SHOP-1A', url: 'https://acme.sentry.io/issues/4411/' }],
      prepare: async (worktree) => writeFileSync(join(worktree, 'prepared.txt'), 'ready\n'),
    })
    expect(first.task).toBe('shop/fix-shop-1a')
    expect(started).toEqual(['shop/fix-shop-1a'])
    // Beside the others in the checkout, which is where agents work unless set otherwise.
    expect(first.worktree).toBe(repo.root)
    // Its context is in Tade's home, under its project: nothing of it is in
    // the checkout the agent is about to work in.
    const own = taskDir(home, 'shop/fix-shop-1a')
    expect(existsSync(join(first.worktree, '.tade'))).toBe(false)
    expect(readFileSync(join(own, 'context.md'), 'utf8')).toBe(
      '# SHOP-1A: TypeError in refund\n\n## Links\n\n- [SHOP-1A](https://acme.sentry.io/issues/4411/)\n',
    )
    expect(existsSync(join(first.worktree, 'prepared.txt'))).toBe(true)

    // The agent runs with the extensions' words, skills and tools.
    const lane = tade.lane('shop/fix-shop-1a/agent' as never)
    // A durable lane is told it in its launch file, which its line names.
    const launched = durableLaunchOf(lane?.spec.args ?? [])
    const told = launched.instructions
    // It knows where it is: in Tade, on this task, in the checkout beside others.
    expect(told).toContain('You are running inside Tade')
    expect(told).toContain('Your task is shop/fix-shop-1a')
    expect(told).toContain(first.worktree)
    expect(told).toContain('at the same time as other agents')
    expect(told).toContain(join(own, 'context.md'))
    expect(told).toContain('shop reports errors to the error tracker.')
    expect(launched.skills).toEqual([join(root, 'skills', 'fixing')])
    const tools = JSON.parse(readFileSync(lane?.spec.env?.TADE_EXTENSION_TOOLS ?? '', 'utf8')) as {
      name: string
    }[]
    expect(tools.map((tool) => tool.name)).toEqual(['errors_issue'])

    // The links are kept with the task, where status reads them back from.
    expect(readFileSync(join(own, 'task.yaml'), 'utf8')).toContain(
      'url: https://acme.sentry.io/issues/4411/',
    )

    // Renamed while it runs: kept in its task, and it keeps the name next time it starts.
    await tade.renameAgent({ task: first.task, worktree: first.worktree, title: 'Refund retries' })
    expect(readFileSync(join(own, 'task.yaml'), 'utf8')).toContain('title_named: true')

    // The same work started again is a second agent, not an error.
    await tade.stopAgent('shop/fix-shop-1a')
    const again = await window.startAgent({
      project: 'shop',
      title: 'fix SHOP-1A',
      prompt: 'Again.',
    })
    expect(again.task).toBe('shop/fix-shop-1a-2')

    // Work that cannot share a tree gets one of its own here too — a
    // dependency bump is one install and one lockfile, and this project has
    // every agent in its own checkout. Only ever narrower: there is nothing to
    // pass here that would put work into a shared checkout instead.
    const apart = await window.startAgent({
      project: 'shop',
      title: 'update dependencies minor',
      prompt: 'Bump them.',
      alone: true,
      prepare: async (worktree) => writeFileSync(join(worktree, 'bumped.txt'), 'moved\n'),
    })
    expect(apart.worktree).toBe(join(home, 'worktrees', 'shop-update-dependencies-minor'))
    // A tree and a branch of its own, where the one beside the others says in
    // its own file that it shares the checkout.
    expect(readFileSync(join(taskDir(home, apart.task), 'task.yaml'), 'utf8')).not.toContain(
      'workspace: checkout',
    )
    expect(readFileSync(join(own, 'task.yaml'), 'utf8')).toContain('workspace: checkout')
    expect(repo.git('branch', '--list', 'tade/update-dependencies-minor')).toContain(
      'tade/update-dependencies-minor',
    )
    // What `prepare` wrote is in that tree and in nobody else's.
    expect(existsSync(join(apart.worktree, 'bumped.txt'))).toBe(true)
    expect(existsSync(join(repo.root, 'bumped.txt'))).toBe(false)

    // Telling an agent that has stopped tells nobody, and says so.
    expect(await window.tell?.('shop/fix-shop-1a', 'a second look found something')).toBe(false)
    expect(await window.tell?.('shop/nobody', 'hello')).toBe(false)
    // A question for the person's Inbox, asked twice under one id, is one item.
    const question = {
      id: 'done-gate:r1',
      task: 'shop/fix-shop-1a',
      question: 'the done-gate found 1 looks wrong',
      options: ['Leave it'],
    }
    await window.ask?.(question)
    await window.ask?.(question)
    const asked = await tade.log.read({ types: ['question_asked'] })
    expect(asked.filter((one) => one.detail.id === 'done-gate:r1')).toHaveLength(1)
    expect(asked.find((one) => one.detail.id === 'done-gate:r1')?.detail).toMatchObject({
      to: 'person',
      by: 'tade',
      options: ['Leave it'],
    })
  }, 60_000)

  it('writes a gate on the task it judges, and sends a red task back to its own agent or, removed, to one made again from its record', async () => {
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('wx-gate-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  shop:\n    root: ${repo.root}\n    workspace: worktree\n`,
    )
    const host = await ExtensionHost.load({
      builtin: [],
      config: { extensions: {}, projects: { shop: { root: repo.root } } },
      home,
    })
    let window: ReturnType<typeof extensionWorkbench> | null = null
    tade = await Workbench.open({ home, extensions: workbenchExtensions(host, home, () => window) })
    const started: string[] = []
    window = extensionWorkbench(tade, (task) => started.push(task))
    const made = await window.startAgent({
      project: 'shop',
      title: 'plans page',
      prompt: 'Order the plans.',
    })
    // Sent back while its agent still runs: told the points, never refused for
    // already having an agent (26 Dec), and no second agent is started.
    const before = started.length
    const told = await window.sendBack?.(made.task, 'Fix: the words on the screen.')
    expect(told).toEqual({ task: made.task, again: false, steered: true })
    expect(started).toHaveLength(before)
    await tade.stopAgent(made.task)

    // On the task itself: a look begun, a red verdict, and who settled it.
    await window.gate?.(made.task, {
      kind: 'checking',
      run: 'r1',
      why: 'UI',
      until: 1,
      gate: 'done-gate',
    })
    await window.gate?.(made.task, {
      kind: 'judged',
      run: 'r1',
      state: 'failed',
      summary: '1 not done',
      points: ['not done: fits a phone — clipped'],
      shots: '/shots',
      gate: 'done-gate',
    })
    const lines = await tade.log.read({ task: made.task, types: ['gate_checking', 'gate_judged'] })
    expect(lines.map((one) => [one.type, one.detail.gate, one.detail.run])).toEqual([
      ['gate_checking', 'done-gate', 'r1'],
      ['gate_judged', 'done-gate', 'r1'],
    ])
    expect(lines[1]?.detail).toMatchObject({ points: ['not done: fits a phone — clipped'] })

    // Still there: its own agent, opened again with the points.
    const back = await window.sendBack?.(made.task, 'Fix: fits a phone.')
    expect(back).toEqual({ task: made.task, again: false })
    expect(started.at(-1)).toBe(made.task)
    await tade.stopAgent(made.task)

    // Removed anyway, worktree and all, its branch left behind: made again
    // from its record, on that branch, told what it was asked.
    repo.git('-C', made.worktree, 'commit', '--allow-empty', '-m', 'half the work')
    const branch = repo.git('-C', made.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').trim()
    const removed = await tade.removeTask({
      root: repo.root,
      worktree: made.worktree,
      branch: '',
      task: made.task,
      force: true,
    })
    expect(removed.removed).toBe(true)
    const again = await window.sendBack?.(made.task, 'Fix: fits a phone.')
    expect(again).toEqual({ task: `${made.task}-again`, again: true })
    expect(started.at(-1)).toBe(`${made.task}-again`)
    const context = readFileSync(join(taskDir(home, `${made.task}-again`), 'context.md'), 'utf8')
    expect(context).toContain(`${made.task} finished and was removed`)
    expect(context).toContain(`It begins from ${branch}`)
    expect(context).toContain('Order the plans.')
    const [created] = await tade.log.read({ task: `${made.task}-again`, types: ['task_created'] })
    expect(created?.detail).toMatchObject({
      intent_spoken: 'Order the plans.',
      by: 'extension:done-gate',
    })
    const head = repo.git('rev-parse', branch).trim()
    expect(created?.detail.base).toBe(head)
    await tade.stopAgent(`${made.task}-again`)
    await expect(window.sendBack?.('shop/never-was', 'x')).rejects.toThrow(/no record/)
  }, 60_000)

  it('says the sign-in a task, a project or the orchestrator runs as', async () => {
    const home = tmp('wx-home-')
    const theirs = tmp('wx-account-')
    const write = (more = '') =>
      writeFileSync(
        join(home, 'config.yaml'),
        `accounts:
  team: { harness: durable }
  theirs: { harness: durable, folder: ${theirs} }
  lost: { harness: durable, folder: ${home}/gone }
  paid: { harness: durable, kind: api-key, key: made-up }
orchestrator: { account: team }
projects:
  shop: { root: ${home}, accounts: { durable: theirs } }
  plain: { root: ${theirs} }
  broken: { root: ${home}/x, accounts: { durable: lost } }
  keyed: { root: ${home}/k, accounts: { durable: paid } }
  joined: { root: ${home}/j, accounts: { durable: team }, links: [{ account: team }] }
${more}`,
      )
    write()
    tade = await Workbench.open({ home })
    const { signIn } = extensionWorkbench(tade)
    expect(await signIn?.({})).toEqual({ account: 'team', folder: join(home, 'accounts', 'team') })
    expect(await signIn?.({ project: 'shop' })).toEqual({ account: 'theirs', folder: theirs })
    // An agent whose lane says nothing of it runs as its project's do.
    expect(await signIn?.({ project: 'shop', task: 'shop/a' })).toMatchObject({ account: 'theirs' })
    expect(await signIn?.({ project: 'plain' })).toEqual({ account: null, folder: null })
    await expect(signIn?.({ project: 'broken' })).rejects.toThrow('gone')
    // One that is no Claude plan says so, and one a project links says that.
    expect(await signIn?.({ project: 'keyed' })).toMatchObject({ notClaude: 'an API key' })
    expect(await signIn?.({ project: 'joined' })).toMatchObject({ account: 'team', linked: true })
    await tade.close()
    write('workers: { own_sign_in: false }\n')
    tade = await Workbench.open({ home })
    await expect(extensionWorkbench(tade).signIn?.({ project: 'plain' })).rejects.toThrow(
      'tade accounts own on',
    )
  }, 60_000)

  it('ships the built-in extensions and says which still need setup', async () => {
    // Intake is a Tade Server's (design §16): no local Tade loads it.
    expect(BUILTIN_EXTENSIONS.map((one) => one.name)).toEqual([
      'checks',
      'deps',
      'done-gate',
      'design',
      'impeccable',
      'video',
      'connectors',
      'jev',
      'models',
      'review',
      'sentry',
      'resources',
      'mcp',
    ])
    const home = tmp('wx-load-')
    const host = await loadExtensions({
      config: ConfigSchema.parse({ orchestrator: { extensions: join(home, 'extensions') } }),
      home,
      env: {},
    })
    // With no key, a judge is absent rather than pretending: it says what it
    // needs and offers nothing, and everything else is exactly as it was.
    expect(host.list().map((one) => [one.name, one.state])).toEqual([
      ['checks', 'ready'],
      ['deps', 'ready'],
      // Off until somebody turns it on: every run spends their plan.
      ['done-gate', 'needs setup'],
      ['design', 'ready'],
      // Its engine is not in a new home, and nothing waits on it.
      ['impeccable', 'needs setup'],
      // Nothing it makes a film with is in a new home either, and nothing waits on it.
      ['video', 'needs setup'],
      // Read by agents as the account they run on; here there is no Claude Code to ask through.
      ['connectors', 'needs setup'],
      ['jev', 'needs setup'],
      ['models', 'ready'],
      // No `gh` and no token in this environment: it says what to do and
      // stops nothing else.
      ['review', 'needs setup'],
      ['sentry', 'needs setup'],
      ['resources', 'ready'],
      // No key of its own: what it polls is a server somebody turned on.
      ['mcp', 'ready'],
    ])
    expect(host.specs('orchestrator').some((spec) => spec.name.startsWith('jev_'))).toBe(false)
  })

  it('loads what one surface is handed after the built-in ones, as a Tade Server hands in intake', async () => {
    const home = tmp('wx-also-')
    const host = await loadExtensions({
      config: ConfigSchema.parse({ orchestrator: { extensions: join(home, 'extensions') } }),
      home,
      env: {},
      also: [{ name: 'handed', title: 'Handed', description: 'Only one surface runs it.' }],
    })
    const names = host.list().map((one) => one.name)
    expect(names.slice(0, BUILTIN_EXTENSIONS.length)).toEqual(
      BUILTIN_EXTENSIONS.map((one) => one.name),
    )
    expect(names).toContain('handed')
    expect(host.list().find((one) => one.name === 'handed')?.state).toBe('ready')
  })

  it('says of every watch it ships whether it looks at the repository or at this machine', () => {
    // Only the first kind may be rung by a doorbell matched on the project's
    // repository (`doorbellShape`). Read off nothing: a watch added here makes
    // this list wrong until somebody decides which it is.
    const about = BUILTIN_EXTENSIONS.flatMap((one) =>
      (one.watches ?? []).map((watch) => [`${one.name}.${watch.id}`, watch.about ?? 'machine']),
    )
    expect(Object.fromEntries(about)).toEqual({
      'deps.vulnerabilities': 'repository',
      'deps.updates': 'repository',
      // It reads this machine's journal and work, and shoots it here.
      'done-gate.finished': 'machine',
      'design.handed-over': 'machine',
      // A judge reaches a model somewhere else, and reads this machine's agents.
      'jev.review': 'machine',
      'jev.circles': 'machine',
      'jev.mistakes': 'machine',
      'jev.verdicts': 'machine',
      'models.better-model': 'machine',
      'review.branch-checks': 'repository',
      'review.checks-failed': 'repository',
      'review.conflicts': 'repository',
      'review.comments': 'repository',
      'review.requested': 'repository',
      'review.to-review': 'repository',
      'review.review-fix': 'repository',
      'review.pushed': 'repository',
      'review.settled': 'repository',
      'review.described': 'repository',
      'review.ci-waits': 'repository',
      'sentry.new-errors': 'repository',
      // It reads a third party's server, never the repository, so no doorbell
      // matched on the repository may ring it.
      'mcp.poll': 'machine',
    })
  })

  it('lists the tools Tade wrote for itself, and loads only the ones turned on', async () => {
    const root = tmp('wx-written-')
    writeFileSync(
      join(root, 'standup.ts'),
      '// Reads out yesterday.\nexport default function () {}\n',
    )
    writeFileSync(join(root, 'notes.ts'), '// Writes the week up.\nexport default function () {}\n')
    // A whole extension is a folder, and the window holds those; these are
    // the single files the orchestrator loads.
    mkdirSync(join(root, 'release-notes'), { recursive: true })
    writeFileSync(join(root, 'release-notes', 'extension.ts'), 'export default {}\n')

    expect(writtenTools(root)).toEqual([
      { name: 'notes', why: 'Writes the week up.', path: join(root, 'notes.ts') },
      { name: 'standup', why: 'Reads out yesterday.', path: join(root, 'standup.ts') },
    ])
    // Sitting there is not being on: nothing loads until somebody says so.
    expect(enabledTools(root, {})).toEqual([])
    expect(enabledTools(root, { standup: { enabled: true }, notes: { enabled: false } })).toEqual([
      join(root, 'standup.ts'),
    ])
  })

  it('moves what was in active/ and proposed/ into the one folder, and keeps what was running on', async () => {
    const root = tmp('wx-onefolder-')
    const config = join(tmp('wx-onefolder-home-'), 'config.yaml')
    mkdirSync(join(root, 'active', 'release-notes'), { recursive: true })
    writeFileSync(join(root, 'active', 'release-notes', 'extension.ts'), 'export default {}\n')
    mkdirSync(join(root, 'proposed'), { recursive: true })
    writeFileSync(join(root, 'proposed', 'standup.ts'), '// Reads out yesterday.\n')
    // Turned down once: it stays turned down, and is never moved back in.
    mkdirSync(join(root, 'rejected'), { recursive: true })
    writeFileSync(join(root, 'rejected', 'shouty.ts'), '// No.\n')

    const moved = oneExtensionsFolder(root, config)
    expect(moved.names.sort()).toEqual(['release-notes', 'standup'])
    // Turning one on is a change to the config like any other, handed back to
    // be written down: what it was, what it is, and that Tade did it.
    expect(moved.turnedOn).toEqual([
      { path: 'extensions.release-notes.enabled', was: '', now: 'true', by: 'tade' },
    ])
    expect(existsSync(join(root, 'release-notes', 'extension.ts'))).toBe(true)
    expect(existsSync(join(root, 'standup.ts'))).toBe(true)
    expect(existsSync(join(root, 'active'))).toBe(false)
    expect(existsSync(join(root, 'proposed'))).toBe(false)
    expect(existsSync(join(root, 'rejected', 'shouty.ts'))).toBe(true)
    // What was in `active/` was running, so it keeps running; what was only
    // proposed stays off until somebody turns it on.
    expect(readFileSync(config, 'utf8')).toContain('release-notes')
    const after = await loadConfig(config)
    expect(after.ok && after.config.extensions['release-notes']?.enabled).toBe(true)
    expect(after.ok && after.config.extensions.standup).toBeUndefined()
    // Run again, it has nothing left to do.
    expect(oneExtensionsFolder(root, config)).toEqual({ names: [], turnedOn: [] })
  })

  it('writes down what the move turned on in this home’s journal, and only for its config', async () => {
    const home = tmp('wx-onefolder-journal-')
    const root = join(home, 'extensions')
    mkdirSync(join(root, 'active', 'release-notes'), { recursive: true })
    writeFileSync(join(root, 'active', 'release-notes', 'extension.ts'), 'export default {}\n')
    const configPath = join(home, 'config.yaml')
    writeFileSync(configPath, `orchestrator:\n  extensions: ${root}\n`)
    const loaded = await loadConfig(configPath)
    if (!loaded.ok) throw new Error('the fixture does not load')
    const said: string[] = []
    await loadExtensions({
      config: loaded.config,
      home,
      configPath,
      env: {},
      safe: true,
      onWarning: (message) => said.push(message),
    })
    expect(said).toEqual([])
    const lines = (await readJournal(home, { types: ['config_changed'] })).map(({ detail }) => {
      const { at: _at, hlc: _hlc, over: _over, ...rest } = detail
      return rest
    })
    expect(lines).toEqual([
      { path: 'extensions.release-notes.enabled', was: '', now: 'true', by: 'tade' },
    ])

    // Another home's config is not a change to this one, and is not written down here.
    const other = tmp('wx-onefolder-other-')
    const elsewhere = join(other, 'extensions')
    mkdirSync(join(elsewhere, 'active', 'standup'), { recursive: true })
    writeFileSync(join(elsewhere, 'active', 'standup', 'extension.ts'), 'export default {}\n')
    const otherConfig = join(tmp('wx-onefolder-config-'), 'config.yaml')
    await loadExtensions({
      config: ConfigSchema.parse({ orchestrator: { extensions: elsewhere } }),
      home: other,
      configPath: otherConfig,
      env: {},
      safe: true,
    })
    expect(readFileSync(otherConfig, 'utf8')).toContain('standup')
    expect(await readJournal(other, { types: ['config_changed'] })).toEqual([])
  })
})

// Sentry is two halves of one decision — where Tade sends its own trouble, and
// which Sentry it reads back — and somebody looking for either goes to
// Settings. A key the extension declares and Settings does not show is one
// only the extension page can reach, which is where nobody looked.
describe('setting Sentry up', () => {
  it('shows every setting the Sentry extension has in the Telemetry category', () => {
    const sentry = BUILTIN_EXTENSIONS.find((one) => one.name === 'sentry')
    if (!sentry) throw new Error('no Sentry extension')
    // Its token is a credential, so it is a field in Keys and tokens rather
    // than a line in the Telemetry group — the same config key either way,
    // which is the point: what the extension declares, Settings has somewhere
    // to put.
    const secrets = (sentry.settings ?? [])
      .filter((setting) => setting.kind === 'secret')
      .map((setting) => ({
        path: `extensions.sentry.${setting.key}`,
        title: `Sentry ${setting.key}`,
        means: setting.means,
        value: '',
        from: null,
      }))
    const groups = settingsOf(ConfigSchema.parse({}), secrets)
    const shown = new Set(
      groups
        .filter((one) => one.id === 'telemetry' || one.id === 'credentials')
        .flatMap((one) => one.settings)
        .map((setting) => setting.path),
    )
    for (const setting of sentry.settings ?? []) {
      expect(shown, setting.key).toContain(`extensions.sentry.${setting.key}`)
    }
    // And turning the extension itself off, which is a setting like any other.
    expect(shown).toContain('extensions.sentry.enabled')
  })
})

describe('skills for brokered servers', () => {
  it('adds the Sentry skill to both audiences while ready, without moving older skills to the orchestrator', async () => {
    const home = tmp('wx-mcp-skills-')
    const root = tmp('wx-mcp-skills-builtin-')
    mkdirSync(join(root, 'skills', 'existing'), { recursive: true })
    writeFileSync(
      join(root, 'skills', 'existing', 'SKILL.md'),
      '---\nname: existing\ndescription: An older agent skill.\n---\n',
    )
    const host = await ExtensionHost.load({
      builtin: [
        {
          name: 'existing',
          title: 'Existing',
          description: 'An older extension.',
          root,
          harness: { durable: { skills: ['skills/existing'] } },
        },
      ],
      brokered: [
        {
          name: 'mcp-sentry',
          title: 'Sentry (MCP)',
          description: 'Sentry through a brokered server.',
          tools: [
            {
              name: 'mcp_sentry_whoami',
              description: 'Who is connected.',
              parameters: { type: 'object', properties: {} },
              for: ['agent', 'orchestrator'],
              run: async () => ({ text: 'ok' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: {} },
      home,
    })
    const agentExtras = () =>
      workbenchExtensions(host, home, () => null).extras({
        project: 'shop',
        task: 'shop/test',
        cwd: home,
        harness: 'durable',
      })
    const folder = (path: string) => path.split('/').at(-1)

    expect(orchestratorExtensions(host, home, 'durable').extras.skills?.map(folder)).toEqual([
      'sentry',
    ])
    expect(agentExtras()?.skills?.map(folder)).toEqual(['existing', 'sentry'])

    host.useServers({ sentry: { enabled: false } })
    expect(orchestratorExtensions(host, home, 'durable').extras.skills).toBeUndefined()
    expect(agentExtras()?.skills?.map(folder)).toEqual(['existing'])
  })
})
