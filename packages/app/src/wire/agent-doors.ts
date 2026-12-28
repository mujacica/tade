import { type Asker, signsInAs } from '@tade/core'
import { type AgentMenuIn, inTime, MENU_MS, NotOffered, RAISE_USD } from '@tade/web'
import { awayMenuOf, type MenuExtras } from '../away-menu.ts'
import { shownName } from '../model.ts'
import {
  accountMenuItems,
  agentOffers,
  menuItems,
  queueMenuItems,
  thinkingMenuItems,
} from '../panels/menu/state.ts'
import {
  contextSaid,
  type ModelChoice,
  type PayRead,
  payerOf,
  payFactsOf,
  priceSaid,
  providerName,
} from '../panels/models/state.ts'
import type { AccountShown } from '../panels/settings/accounts.ts'
import {
  type ConfirmRemovePanel,
  REMOVE_CLEAN,
  REMOVE_DOCUMENT,
  REMOVE_SHARED,
  REMOVE_UNFINISHED,
  REMOVE_UNMERGED,
  removeAnswers,
  removingKeeps,
} from '../panels/small/state.ts'
import { notify, type Wiring } from './context.ts'
import { queuedRev } from './web-plain-work.ts'

// The window's own doors for the rest of an agent's menu, for a request from
// away: the same calls a press on the window's row makes (`Agents.fromTaskMenu`,
// `Routes.choose*`), each throwing rather than putting a
// failure on a notice line nobody away can read, and each said in the window
// where somebody at the machine looks, naming who asked.
//
// **Workbench calls, not the face's pickers.** On a box with no screen
// (`tade serve`) there is no `Routes` and no picker to open, and the phone is
// the only screen there is — so what the window's pickers ask of the harness,
// these ask of the workbench directly, as the pickers themselves do underneath.

/** What the away view's agent verbs need of the window, one method per item. */
export interface AgentMenuDoors {
  /** Remove a task through its own door: an agent, or a piece of the queue. Throws why not. */
  remove(task: string, by: Asker, queued?: boolean): Promise<string>
  /** Call it something else. Answers the name it settled on. */
  rename(task: string, title: string, by: Asker): Promise<string>
  /** Switch its running session's model. Answers the id it switched to. */
  model(task: string, model: string, by: Asker): Promise<string>
  /** How hard its running session thinks. Answers the level. */
  thinking(task: string, level: string, by: Asker): Promise<string>
  /** Run it as another account (`''` its own sign-in): what came of it, in words. */
  account(task: string, account: string, by: Asker): Promise<string>
  /** Let it spend `RAISE_USD` more in its whole life (design §12.4): what came of it, in words. */
  budget(task: string, by: Asker): Promise<string>
  /** Let it make more model calls past the give-up cap (`raiseCalls`): what came of it, in words. */
  calls(task: string, by: Asker): Promise<string>
  /**
   * "Start fresh": its agent in a new conversation on the same task and branch, the old one kept
   * whole (`startFresh`): what came of it, in words.
   */
  fresh(task: string, by: Asker): Promise<string>
  /** Its menu, as the window's row would draw it, for a device. Null where there is no such task. */
  menu(task: string): Promise<AgentMenuIn | null>
}

/** What the doors need beyond the wiring: the subject that holds a removal. */
export interface AgentMenuParts {
  /** The `Agents` subject's own removal, which marks the agent stopped on purpose first. */
  removeExactly(task: string, by: Asker): Promise<void>
  removeQueuedExactly?(task: string): Promise<string>
  removePanel?(task: string): ConfirmRemovePanel
}

/** The doors over one window. */
export function agentMenuDoors(wire: Wiring, parts: AgentMenuParts): AgentMenuDoors {
  const client = wire.opts.client
  const where = (task: string): string => {
    const worktree = wire.live?.worktreeOf(task)
    if (!worktree) throw new Error(`the window does not know where ${task} works`)
    return worktree
  }
  /** Said where somebody at the machine looks, with who asked, so nothing from away is silent. */
  const said = (words: string): void => {
    notify(wire, words)
    wire.draw()
  }
  return {
    remove: async (task, by, queued) => {
      if (queued) {
        if (!parts.removeQueuedExactly) throw new NotOffered('the queue cannot remove work here')
        const answer = await parts.removeQueuedExactly(task)
        said(`${by}: ${answer}`)
        return answer
      }
      const shared = wire.live?.factsOf(task)?.workspace === 'checkout'
      await parts.removeExactly(task, by)
      return `Removed. ${removingKeeps(shared)}`
    },
    rename: async (task, title, by) => {
      const named = await client.renameAgent({ task, worktree: where(task), title, by })
      await wire.live?.refresh()
      said(`${by} renamed ${task}: ${named}`)
      return named
    },
    model: async (task, model, by) => {
      // Among what its own harness offers now, asked again at the act: a name
      // the right shape and in no list is nothing here by that name.
      const offered = await client.agentModels(task)
      const known = offered.models.some(
        (one) => !one.link?.off && (one.id === model || one.id.endsWith(`/${model}`)),
      )
      if (!known) throw new NotOffered(`there is no model called ${model} here`)
      const chosen = await client.setAgentModel(task, model)
      said(`${by} switched ${task} to ${chosen.id}`)
      return chosen.id
    },
    thinking: async (task, level, by) => {
      // Among what its own harness can be told, asked again at the act.
      const known = await client.agentHarness(task)
      if (!known.capabilities.thinkingLevels.some((one) => one === level)) {
        throw new NotOffered(`it cannot be told to think at ${level}`)
      }
      const chosen = await client.setAgentThinking(task, level)
      said(`${by} set ${task} to think at ${chosen.level}`)
      return chosen.level
    },
    account: async (task, account, by) => {
      // An account by its name, among the ones this machine set up for the
      // harness it runs in — never a credential, and never one made here.
      const known = await client.agentHarness(task)
      if (account !== '' && wire.opts.config.accounts[account]?.harness !== known.harness) {
        throw new NotOffered(`there is no account called ${account}`)
      }
      const done = await client.setAgentAccount({
        task,
        worktree: where(task),
        account: account === '' ? null : account,
      })
      const as = done.account ?? done.ownName ?? 'its own sign-in'
      const words = `runs as ${as}${done.carried ? ', its conversation with it' : ''}${
        done.restarted ? ', started again there' : ' from its next start'
      }`
      await wire.live?.refresh()
      said(`${by}: ${task} ${words}`)
      return words
    },
    budget: async (task, by) => {
      const raised = await client.raiseBudget(task, RAISE_USD)
      const words = `may spend $${raised.budgetUsd.toFixed(2)} in all${
        raised.running ? ', its running agent from its next call' : ' from its next start'
      }`
      said(`${by}: ${task} ${words}`)
      return words
    },
    calls: async (task, by) => {
      const raised = await client.raiseCalls(task, String(by))
      const words = `may make ${raised.calls} model calls in all${
        raised.running ? ', its running agent from its next call' : ' from its next start'
      }`
      said(`${by}: ${task} ${words}`)
      return words
    },
    fresh: async (task, by) => {
      await client.startFresh({
        task,
        cwd: where(task),
        why: 'a person asked for a fresh start',
        by: String(by),
        pastLimit: true,
      })
      await wire.live?.refresh()
      const words = 'started in a fresh conversation; its old one is kept'
      said(`${by}: ${task} ${words}`)
      return words
    },
    menu: (task) => menuFor(wire, task, parts),
  }
}

/**
 * One agent's menu, as the window's own row draws it (`menuItems`), with the
 * lists under its items asked the way the window's pickers ask them. Every
 * paired device is the person's own, so every one is offered the accounts and
 * the machines too.
 */
async function menuFor(
  wire: Wiring,
  task: string,
  parts: AgentMenuParts,
): Promise<AgentMenuIn | null> {
  const client = wire.opts.client
  const facts = wire.live?.factsOf(task) ?? null
  const pane = wire.state.panes.find((one) => one.task === task)
  if (facts === null && pane === undefined) return null
  if (pane?.queued) {
    // Queued work needs no running harness. Its Wait on… and Retell… start
    // from the same file the Queued page draws and compare the same revision.
    const start = wire.live?.queued.find((one) => one.task === task)?.start
    const queued =
      start === undefined
        ? null
        : { was: queuedRev(start), prompt: start.prompt, waits: start.after.map((one) => one.task) }
    return {
      items: awayMenuOf(queueMenuItems(pane.queued), {
        ...extrasOf(shownName(pane), null, false),
        queued,
      }),
    }
  }
  const lane = client.lane(`${task}/agent` as never)
  const running = lane?.alive === true
  // A harness that could not be asked is said where somebody at the machine
  // looks, and the menu then offers what the window's does when it does not
  // know yet: everything, refused at the act if the harness says no.
  const known = await client.agentHarness(task).catch((err: unknown) => {
    wire.note(err)
    return null
  })
  const offers = known ? agentOffers(known.harness, known.capabilities) : null
  const finished = wire.live?.queueFacts().finished.get(task) ?? null
  const items = menuItems(
    {
      lane: running ? (lane?.id ?? `${task}/agent`) : null,
      state: pane?.state ?? 'unknown',
      finished: pane?.finished ?? (finished === null ? null : { by: '' }),
      // Carried only by a local Tade's own listener (`previews` in `web.ts`).
      servers: client.scope === null ? pane?.servers : undefined,
      capped: client.boxes,
    },
    wire.live?.changes(task).length ?? 0,
    offers,
  )
  const vitals = wire.live?.vitals(task) ?? null
  const harness = offers?.harness ?? known?.harness ?? ''
  // The two lists under its items are questions to the harnesses — every
  // sign-in asked in turn for the accounts, the harness's catalog for its models —
  // so they are asked side by side, each by a deadline inside the menu's own
  // (`LISTS_MS`): one that is late is said on its item, and never costs the
  // menu every other item. On a busy machine the accounts alone took longer
  // than `MENU_MS`, and the person's own phone was handed an empty menu.
  // What pays for each provider, read the way the window's picker reads it:
  // the keys and their variables' names, and the sign-ins. A look that could
  // not be taken leaves the list without its headings rather than without
  // its models.
  const views = client.accounts().catch((err: unknown) => {
    wire.note(err)
    return null
  })
  const paying = (wire.opts.credentials?.() ?? Promise.resolve(null)).catch((err: unknown) => {
    wire.note(err)
    return null
  })
  const asking = running
    ? client
        .agentModels(task)
        .then(async (offered) => {
          const [signIns, paid] = await Promise.all([views, paying])
          const read: PayRead = {
            paid,
            variables: wire.opts.keyVariables ?? {},
            signIns: signIns ?? [],
          }
          const signIn = signsInAs(known?.harness ?? offered.harness)
          return {
            list: offered.models.map((one) => {
              const payer = payerOf(
                one,
                payFactsOf(read, one.provider, signIn, known?.account ?? null),
              )
              const note = modelNote(one)
              const { link } = one
              if (link)
                return {
                  // The same model on two accounts is two choices: only the agent's own is one to make.
                  id: link.here ? one.id : `${one.id}@${link.account}`,
                  label: one.id.split('/').slice(1).join('/') || one.id,
                  group: link.account,
                  note: [link.use, note].filter(Boolean).join(' · '),
                  ...(link.off ? { off: link.off } : {}),
                }
              return {
                id: one.id,
                label: one.id.split('/').slice(1).join('/') || one.id,
                group: payer?.said ?? providerName(one.provider),
                ...(note ? { note } : {}),
                ...(payer?.usable === false ? { off: 'nothing pays for it on this machine' } : {}),
              }
            }),
            current: vitals?.model ?? null,
            why: offered.why === null ? (offered.trouble ?? null) : `It ${offered.why}`,
          }
        })
        .catch((err: unknown) => {
          // Said at the machine whole, and on the phone as what it means there.
          wire.note(err)
          return {
            list: [],
            current: vitals?.model ?? null,
            why: 'its harness could not be asked which models it runs: it is said at the machine',
          }
        })
    : null
  // Null where they could not be read, which `views` has already said.
  const reading = views.then((views) =>
    views === null
      ? null
      : accountMenuItems(
          views.map(
            (view) => ({ ...view, limits: null, agents: 0, forNewAgents: false }) as AccountShown,
          ),
          harness,
          known?.account ?? '',
        ),
  )
  // What it may spend, where a box holds it to that: the "+$10" is offered only there.
  const budget = client.budgetOf(task).catch((err: unknown) => {
    wire.note(err)
    return null
  })
  const [models, accounts, budgetUsd] = await Promise.all([
    asking === null
      ? null
      : inTime(asking, LISTS_MS, {
          list: [],
          current: vitals?.model ?? null,
          why: 'its harness took too long to say which models it runs',
        }),
    inTime(reading, LISTS_MS, null),
    inTime(budget, LISTS_MS, null),
  ])
  const title = pane ? shownName(pane) : task.slice(task.indexOf('/') + 1)
  const remove = parts.removePanel?.(task)
  const menu = awayMenuOf(items, {
    ...extrasOf(title, offers, running),
    models,
    thinking: vitals?.thinking ?? null,
    levels: thinkingMenuItems(vitals?.thinking ?? null, offers?.levels),
    accounts,
    budgetUsd,
  })
  if (remove !== undefined) {
    const item = menu.find((each) => each.id === 'remove')
    const shared = remove.shared === true
    const files = wire.live?.changes(task).length ?? 0
    const commits = facts?.ahead ?? 0
    const unmerged = !shared && (files > 0 || commits > 0)
    const answers = removeAnswers(remove)
    if (item)
      item.remove = {
        lines: [
          ...(remove.unfinished ? [REMOVE_UNFINISHED.replace(/:$/, '.')] : []),
          shared
            ? REMOVE_SHARED
            : unmerged
              ? `${REMOVE_UNMERGED} ${files} changed file${files === 1 ? '' : 's'}, ${commits} commit${commits === 1 ? '' : 's'} ahead.`
              : REMOVE_CLEAN,
          ...(remove.unread ? [REMOVE_DOCUMENT.replace(/:$/, '.')] : []),
          removingKeeps(shared),
        ],
        anyway: unmerged || !!remove.unfinished,
        resume: answers.includes('resume'),
        finish: answers.includes('finish'),
      }
  }
  return { items: menu }
}

/**
 * How long the lists under an agent's menu items may take, inside the time the
 * whole menu has (`MENU_MS`): what is left is for building the rest of it and
 * answering, on a machine busy enough to have made a list late.
 */
export const LISTS_MS = MENU_MS - 2_000

/** What every menu knows of an agent, before its lists are asked. */
function extrasOf(title: string, offers: MenuExtras['offers'], running: boolean): MenuExtras {
  return {
    running,
    title,
    offers,
    models: null,
    thinking: null,
    levels: [],
    accounts: [],
    budgetUsd: null,
  }
}

/** What a model costs and holds, on one line under its name: `$5 in · $25 out · $0.50 cached · 1M`. */
function modelNote(model: ModelChoice): string | null {
  const parts = [priceSaid(model), contextSaid(model.contextWindow)].filter(
    (part): part is string => part !== null && part !== '',
  )
  return parts.length > 0 ? parts.join(' · ') : null
}
