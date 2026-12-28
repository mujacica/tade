import {
  addWorkflowStep,
  editWorkflow,
  type Note,
  noteKey,
  RELOADING_AWAY,
  readDraft,
  reloadWarning,
  removeWorkflowStep,
  scopesOf,
  writeDraft,
} from '@tade/core'
import {
  type AgentCall,
  byOf,
  type ChatCall,
  type ConnectCall,
  cleanText,
  type From,
  isCredential,
  Moved,
  type NoteCall,
  NotOffered,
  NotThere,
  type OpenCall,
  type Outcome,
  OutOfScope,
  type ReloadCall,
  type SetCall,
  signedRev,
  type TemplateCall,
  type ToolCall,
  type UpdateCall,
  type WebActing,
} from '@tade/web'
import {
  type ChatSessions,
  chatFromSession,
  chatsFrom,
  openChat,
  reopenClosedChat,
  type Workbench,
} from '@tade/workbench'
import { NoLinkRuns } from '@tade/workbench/link-start'
import { why } from './context.ts'
import type { Settings } from './settings.ts'
import type { PlainFace } from './web-plain.ts'
import { chatsRev, closedChatKey, foldersRev, openChatKey, otherChatKey } from './web-plain-rest.ts'
import { settingRev } from './web-plain-settings.ts'
import { templateRev } from './web-plain-templates.ts'
import { onRev } from './web-plain-tools.ts'
import { updatesRev } from './web-plain-updates.ts'
import { enable, publish } from './web-plain-whole.ts'
import { branch, retell, timer, type WorkDoors } from './web-plain-work-acts.ts'

// The window's end of what the plain screens press: a setting, a note, an
// extension, an update, a chat, a project opened, a template.
//
// Each goes through the one door the window's own page goes through. What is
// added is what a request from away needs: that the thing is still as the
// screen had it (`was`), and who asked. **What went wrong is said in the
// window's own words, cleaned**: a refused setting names the rule it broke, and
// a key typed into one is never said back.

/** What each one needs of the window. A door that is absent is not offered. */
export interface PlainDoors {
  home: string
  settings: Pick<Settings, 'reachable' | 'write'>
  client: Workbench
  /** What cleaning takes out of whatever is said back. */
  known(): readonly string[]
  projects(): readonly string[]
  face(): PlainFace
  sessions(): Promise<ChatSessions | null>
  /** `+ New agent`, in a person's own words: what it is called, and why it went past a limit. */
  agent(req: {
    project: string
    words: string
    by: string
    asked: string
    size?: AgentCall['size']
  }): Promise<{
    id: string
    past: string | null
    again: boolean
  }>
  openAt(req: { path: string; name?: string; create: boolean; by: string }): Promise<string>
  /** What a project is now, as the row a page pressed had it. */
  projectRev(name: string): string | null
  work: WorkDoors
}

export type PlainActing = Pick<
  WebActing,
  | 'set'
  | 'note'
  | 'tool'
  | 'update'
  | 'reload'
  | 'chat'
  | 'open'
  | 'template'
  | 'enable'
  | 'connect'
  | 'publish'
  | 'agent'
  | 'timer'
  | 'retell'
  | 'branch'
>

export function plainActing(doors: PlainDoors): PlainActing {
  // One at a time: two presses of one thing arriving together would both pass
  // a check made before either wrote.
  let tail: Promise<void> = Promise.resolve()
  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const before = tail
    let done = () => {}
    tail = new Promise((resolve) => {
      done = resolve
    })
    return before.then(work).finally(() => done())
  }
  const said = (words: string): string => cleanText(words, doors.known()).text
  return {
    set: (call, from) => alone(() => set(doors, call, from, said)),
    note: (call, from) => alone(() => note(doors, call, from)),
    tool: (call, from) => alone(() => tool(doors, call, from, said)),
    update: (call) => alone(() => update(doors, call, said)),
    reload: (call, from) => alone(() => reload(doors, call, from, said)),
    chat: (call) => alone(() => chat(doors, call, said)),
    open: (call, from) => alone(() => open(doors, call, from, said)),
    template: (call) => alone(() => template(doors, call, said)),
    enable: (call, from) => alone(() => enable(doors, call, from, said)),
    connect: (call) => alone(() => connect(doors, call, said)),
    publish: (call) => alone(() => publish(doors, call, said)),
    agent: (call, from) => alone(() => agent(doors, call, from, said)),
    timer: (call, from) => alone(() => timer(doors.work, call, from, said)),
    retell: (call, from) => alone(() => retell(doors.work, call, from, said)),
    branch: (call, from) => alone(() => branch(doors.work, call, from, said)),
  }
}

/**
 * Change one setting, any of them, through the one path the window's own
 * Settings page writes; `config_changed` names the device (`byOf`).
 */
async function set(
  doors: PlainDoors,
  call: SetCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const rows = doors.settings.reachable()
  const found = rows
    .flatMap((group) => group.settings.map((one) => ({ group, one })))
    .find(({ one }) => one.path === call.setting)
  if (found === undefined) throw new NotThere(`there is no setting called ${call.setting}`)
  const now = settingRev(found.group, found.one)
  if (now !== call.was)
    throw new Moved(`${found.one.title} has changed since that screen was drawn`, now)
  const secret = isCredential(found.group, found.one)
  try {
    const words = await doors.settings.write(call.setting, call.value, byOf(from))
    const after = settingRev(
      found.group,
      after1(doors, call.setting) ?? { ...found.one, value: call.value },
    )
    return {
      did: true,
      rev: after,
      // What a key was is never said back, whatever the window says of it.
      said: secret ? (call.value === '' ? 'It is removed.' : 'It is set.') : said(words),
    }
  } catch (err) {
    return { did: false, rev: now, said: secret ? 'It was not saved.' : said(why(err)) }
  }
}

const after1 = (doors: PlainDoors, path: string) =>
  doors.settings
    .reachable()
    .flatMap((group) => group.settings)
    .find((one) => one.path === path)

/** Add a note, say one again in new words, give it a headline, or take it back. */
async function note(doors: PlainDoors, call: NoteCall, from: From): Promise<Outcome> {
  const by = byOf(from)
  if (call.change === 'add') {
    const scope = call.scope === '' ? null : call.scope
    if (scope !== null && !doors.projects().includes(scope) && !/^[^/]+\/[^/]+$/.test(scope)) {
      throw new NotThere(`there is no project called ${scope}`)
    }
    const got = doors.client.remember(call.words, scope, by, null)
    return { did: !got.already, rev: 'new', said: got.already ? 'It was noted already.' : 'Noted.' }
  }
  const kept = doors.client.recallAll().find((one: Note) => noteKey(one) === call.note)
  if (kept === undefined) throw new NotThere('that note is not there any more')
  if (noteKey(kept) !== call.was) throw new Moved('that note has changed since', noteKey(kept))
  if (call.change === 'words') {
    if (kept.text === call.words)
      return { did: false, rev: noteKey(kept), said: 'It says that already.' }
    doors.client.remember(call.words, scopesOf(kept), by, kept.summary ?? null)
    doors.client.forget({ at: kept.at, text: kept.text }, by)
  } else if (call.change === 'headline') {
    doors.client.forget({ at: kept.at, text: kept.text }, by)
    doors.client.remember(kept.text, scopesOf(kept), by, call.words)
  } else {
    doors.client.forget({ at: kept.at, text: kept.text }, by)
  }
  const said = { words: 'Changed.', headline: 'It has a headline.', forget: 'Forgot it.' }[
    call.change
  ]
  return { did: true, rev: 'new', said }
}

async function tool(
  doors: PlainDoors,
  call: ToolCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const tools = doors.face().tools
  if (tools?.turnOff === undefined)
    throw new NotOffered('turning a tool off from a page away is not offered here')
  const { extensions, servers, written } = await tools.shown()
  const on =
    call.kind === 'server'
      ? servers.find((one) => one.name === call.name)?.on
      : (extensions.find((one) => one.name === call.name && one.source !== 'mcp')?.state ??
        written.find((one) => one.name === call.name)?.on)
  if (on === undefined) throw new NotThere(`there is no ${call.kind} called ${call.name}`)
  const was = typeof on === 'string' ? on !== 'off' : on
  const now = onRev(call.kind, was)
  if (now !== call.was) throw new Moved(`${call.name} has changed since`, now)
  if (!was) return { did: false, rev: now, said: 'It is off already.' }
  const words = await tools.turnOff(call.kind, call.name, byOf(from))
  return { did: true, rev: onRev(call.kind, false), said: said(words) }
}

/**
 * Begin a server's browser sign-in, where it is on and has none kept: the
 * browser opens at the machine, whose loopback door its callback comes back
 * to. Nothing of the sign-in comes here; only that it began, or why not.
 */
async function connect(
  doors: PlainDoors,
  call: ConnectCall,
  said: (words: string) => string,
): Promise<Outcome> {
  const tools = doors.face().tools
  if (tools?.connect === undefined) {
    throw new NotOffered('this window has no door for a browser sign-in')
  }
  const { servers } = await tools.shown()
  const one = servers.find((each) => each.name === call.name)
  if (one === undefined || one.auth !== 'oauth') {
    throw new NotThere(`there is no server called ${call.name} that signs in through a browser`)
  }
  const now = signedRev(one.signedIn)
  if (now !== call.was) throw new Moved(`${call.name} has changed since`, now)
  if (one.signedIn) return { did: false, rev: now, said: 'It is connected already.' }
  if (!one.on) throw new NotOffered(`${call.name} is off: turn it on first`)
  return { did: true, rev: now, said: said(await tools.connect(call.name)) }
}

async function update(
  doors: PlainDoors,
  call: UpdateCall,
  said: (words: string) => string,
): Promise<Outcome> {
  const updates = doors.face().updates
  if (updates === undefined) throw new NotOffered('this window runs no updates')
  const now = updatesRev(updates.shown())
  if (now !== call.was) throw new Moved('what is current was asked again', now)
  if (call.what !== 'check' && !updates.shown().runs) {
    throw new NotOffered('an update runs in a terminal at the machine')
  }
  const words = call.what === 'check' ? await updates.check() : await updates.run(call.what)
  return { did: true, rev: updatesRev(updates.shown()), said: said(words) }
}

/** Ask what a reload would close, then start the window's own reload on the confirmed count. */
async function reload(
  doors: PlainDoors,
  call: ReloadCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  // This is a device verb, not another door for the window's own panel. The
  // act gate separately refuses a paired guest (`ownerOnly` in verbs-machine).
  if (from.how !== 'remote') {
    throw new OutOfScope('only the owner’s paired device may reload Tade from Away')
  }
  const door = doors.face().reload
  if (door === undefined) throw new NotOffered('reloading Tade from away is not offered here')
  const now = door.standing()
  if ('cannot' in now) return { did: false, rev: 'cannot', said: said(now.cannot) }
  const rev = String(now.stops)
  // A false confirmation is the look before the tap. A different count is
  // answered with the count now, and nothing ends on a number not shown.
  if (!call.confirm || call.was !== rev || call.stops !== now.stops) {
    return { did: false, rev, said: said(reloadWarning(now.stops)) }
  }
  door.restart(from.device, 'reload')
  return { did: true, rev, said: said(RELOADING_AWAY) }
}

const openChats = (doors: PlainDoors) =>
  chatsFrom(doors.client.lanes().filter((lane) => lane.alive))

async function chat(
  doors: PlainDoors,
  call: ChatCall,
  said: (words: string) => string,
): Promise<Outcome> {
  const now = chatsRev(openChats(doors))
  if (now !== call.was) throw new Moved('the chats have changed since', now)
  const came = async (name: string, words: string, id?: string): Promise<Outcome> => {
    if (id !== undefined) await doors.face().showChat?.(id)
    return { did: true, rev: chatsRev(openChats(doors)), said: said(`${name} ${words}`.trim()) }
  }
  try {
    if (call.change === 'open') {
      const opened = await openChat(doors.client, call.chat === '' ? {} : { harness: call.chat })
      return await came(opened.name, 'is open.', opened.id)
    }
    if (call.change === 'close') {
      const open = openChats(doors).find((one) => openChatKey(one) === call.chat)
      if (open === undefined) throw new NotThere('that chat is not open')
      await doors.client.stopAgent(open.task)
      return await came(open.name, 'is closed.')
    }
    const found = await doors.sessions()
    const closed = found?.closed.find((one) => closedChatKey(one) === call.chat)
    const other = found?.others.find((one) => otherChatKey(one) === call.chat)
    if (closed === undefined && other === undefined) {
      throw new NotThere('that chat is not there any more')
    }
    const back =
      closed !== undefined
        ? await reopenClosedChat(doors.client, closed.task)
        : await chatFromSession(doors.client, other as NonNullable<typeof other>)
    return await came(back.chat.name, `is back. ${back.said}`, back.chat.id)
  } catch (err) {
    if (err instanceof NotThere) throw err
    return { did: false, rev: now, said: said(why(err)) }
  }
}

/** A start, or in words why none of its project's links could run it: an answer, not a failure. */
export async function noneRan<T extends object>(
  start: () => Promise<T>,
): Promise<T | { none: string }> {
  try {
    return await start()
  } catch (err) {
    if (err instanceof NoLinkRuns) return { none: err.message }
    throw err
  }
}

/** Start a new agent, once however often the same press arrives. */
async function agent(
  doors: PlainDoors,
  call: AgentCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const rev = doors.projectRev(call.project)
  if (rev === null) throw new NotThere(`there is no project here called ${call.project}`)
  if (rev !== call.was) throw new Moved(`${call.project} has moved on since`, rev)
  const made = await noneRan(() =>
    doors.agent({
      project: call.project,
      words: call.words,
      by: byOf(from),
      asked: call.key,
      ...(call.size ? { size: call.size } : {}),
    }),
  )
  if ('none' in made) return { did: false, rev, said: said(made.none) }
  if (made.again) return { did: false, rev, said: said(`${made.id} was started already.`) }
  return {
    did: true,
    rev,
    said: said(made.past === null ? `${made.id} is ready.` : `${made.id} is ready, ${made.past}.`),
  }
}

async function open(
  doors: PlainDoors,
  call: OpenCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const before = doors.projects()
  try {
    const words = await doors.openAt({
      path: call.path,
      ...(call.name === '' ? {} : { name: call.name }),
      create: call.create,
      by: byOf(from),
    })
    return {
      did: doors.projects().length > before.length,
      rev: foldersRev(doors.projects()),
      said: said(words),
    }
  } catch (err) {
    return { did: false, rev: foldersRev(doors.projects()), said: said(why(err)) }
  }
}

async function template(
  doors: PlainDoors,
  call: TemplateCall,
  said: (words: string) => string,
): Promise<Outcome> {
  const draft = await readDraft(doors.home, call.name)
  if ('problem' in draft) throw new NotThere(draft.problem)
  const now = templateRev(draft.template)
  if (now !== call.was) throw new Moved(`${call.name} has changed since that screen was drawn`, now)
  const scope =
    call.step < 0 ? ({ kind: 'template' } as const) : ({ kind: 'step', at: call.step } as const)
  const edit =
    call.change === 'add'
      ? addWorkflowStep(draft.template)
      : call.change === 'remove'
        ? removeWorkflowStep(draft.template, call.step)
        : editWorkflow(draft.template, scope, call.field, call.value)
  if ('problem' in edit) return { did: false, rev: now, said: said(edit.problem) }
  const written = await writeDraft(doors.home, edit.template)
  if ('problem' in written) return { did: false, rev: now, said: said(written.problem) }
  // As the file has it now: writing one puts its fields in an order of its own.
  const saved = await readDraft(doors.home, call.name)
  const rev = templateRev('problem' in saved ? edit.template : saved.template)
  return { did: true, rev, said: 'Saved.' }
}
