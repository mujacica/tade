import { existsSync, readFileSync } from 'node:fs'
import {
  accountToAdd,
  CREDENTIAL_BECAUSE,
  changeReach,
  credentialAt,
  type DeclaredReaches,
  groupWrites,
  LINES_LOOKED_BACK,
  modelChosen,
  movingSaid,
  namedBy,
  neverMoved,
  ownProviderMoved,
  pairsText,
  providerBeside,
  readPairs,
  rowToAdd,
  type Setting,
  type SettingGroup,
  settingReach,
  settingsSearched,
  spokenAs,
} from '@tade/core'
import { isCredential } from '@tade/web'
import { parse } from 'yaml'
import { configPathOf, saidLately, tilde, type Wiring, wordsLately } from './context.ts'

// The orchestrator's settings tools, answered from this window: `tade_settings`
// and `tade_setting_change`. Out of `settings.ts`, which is the page and the
// one path a setting is written by, because this is the other half — what the
// orchestrator is shown, and who may ask for a change in whose words — and that
// file was at the length a file is allowed to be.

/** What the orchestrator's settings tools do, answered from this window. */
export interface SettingTools {
  settings(find: string): Promise<string>
  change(req: { path: string; value: string; said: string }): Promise<string>
  /** Refuses switching the orchestrator's own model unless they asked for it (`ownModelAsked`). */
  ownModelAsked(): Promise<void>
  /** Refuses the model it resolved where that moves the provider it keeps, unless they named that too (`ownProviderHeld`). */
  ownProviderHeld(chosen: { provider: string; id: string }): Promise<void>
}

/** What the tools need of the page: every row it shows, and the one write. */
export interface SettingWriting {
  rows(): SettingGroup[]
  write(path: string, value: string, by: string, said: string): Promise<string>
  /**
   * Add an account to `harness`, or take it away where `harness` is null —
   * the workbench's own acts, which sign one out and leave nothing pointing
   * at it — written down `by` whoever asked, with their words.
   */
  account(name: string, harness: string | null, by: string, said: string): Promise<string>
  /** Add an account that is a folder the person already has. */
  addIn(name: string, folder: string, by: string, said: string): Promise<string>
  /** Remove or reset a whole MCP entry, absent where this Tade has no such door. */
  removeServer?(name: string, by: string, said: string): Promise<string>
}

/**
 * What the orchestrator may do with the config, and the boundary it is held
 * to.
 *
 * The boundary is `settingReach` in core, and it is enforced here rather
 * than in the tool: the tool runs inside the model's own process, and a rule
 * that lives where the model lives is a rule the model can be talked out of.
 * It may only ever refuse — everything it allows, the page already allowed.
 */
export function settingTools(wire: Wiring, page: SettingWriting): SettingTools {
  return {
    settings: async (find) => settingsListed(page.rows(), find, reachesOf(wire)),
    change: async (req) => askedSetting(wire, page, req),
    ownModelAsked: async () => ownModelAsked(wire, page),
    ownProviderHeld: (chosen) => ownProviderHeld(wire, page, chosen),
  }
}

/**
 * What the loaded extensions say about how far I reach into their own
 * settings (`ExtensionSetting.reach`), for `settingReach`. Asked at the moment
 * of the call, so an extension reconfigured or turned off since is answered
 * as it is now.
 */
function reachesOf(wire: Wiring): DeclaredReaches {
  return wire.opts.extensions?.reaches() ?? {}
}

/**
 * Every setting, as something to read: what it is, what it is now, and how
 * far the orchestrator's arm reaches into it.
 *
 * A credential is never read back — it says whether one is set and, where a
 * variable in the shell is what is actually used, which one. Reading a key
 * out loud to whoever is listening is not a thing a tool does, and the page
 * is where somebody checks one against the console that issued it.
 */
function settingsListed(
  groups: readonly SettingGroup[],
  find: string,
  declared: DeclaredReaches,
): string {
  const asked = find.trim() !== ''
  // Ranked as the page ranks them, best first, under the group each is in.
  const found = asked
    ? settingsSearched(groups, find)
    : groups.flatMap((group) => group.settings.map((setting) => ({ group, setting })))
  // Under each group's heading, the group of the best match first.
  const byGroup = new Map<SettingGroup, Setting[]>()
  for (const { group, setting } of found)
    byGroup.set(group, [...(byGroup.get(group) ?? []), setting])
  const lines: string[] = []
  for (const [group, settings] of byGroup) {
    lines.push(`${group.title} — ${group.about}`)
    for (const setting of settings) lines.push(`  ${lineFor(group, setting, declared)}`)
  }
  if (lines.length === 0) {
    return !asked
      ? 'Tade offers no settings at all, which should not happen.'
      : `Nothing matches ${find}. Ask again with fewer words, or with none for all of them.`
  }
  return lines.join('\n')
}

/** One setting on one line: its path, what it is, what it means, how far I reach. */
function lineFor(group: SettingGroup, setting: Setting, declared: DeclaredReaches): string {
  const { reach, because } = settingReach(setting.path, declared)
  // A key's fallback says where the one in use comes from; the notification
  // key's says it is made when first needed, which is only true while unset.
  const shown = isCredential(group, setting)
    ? setting.value === ''
      ? `not set (${setting.fallback})`
      : group.id === 'credentials'
        ? `set (${setting.fallback})`
        : 'set'
    : setting.value === ''
      ? `(${setting.fallback})`
      : setting.value
  const may =
    reach === 'never'
      ? `not mine to change: ${because}`
      : reach === 'asked'
        ? because
          ? `only when they ask for it: ${because}`
          : 'only when they ask for it'
        : 'changeable on request'
  const from = setting.answered ? `, from ${setting.answered.by}` : ''
  const says = setting.says ? `. ${setting.says.name}: ${setting.says.lines.join('; ')}` : ''
  return `${setting.path} = ${shown}${from} — ${setting.means}${says} [${may}]`
}

/**
 * Change one setting on somebody's behalf, or say why not.
 *
 * Three things have to hold, and each is refused in its own words so the
 * answer says what to do rather than that something went wrong: the boundary
 * has to reach it, Tade has to offer the setting at all, and — for the tier
 * that is most of them — the person has to have asked for *this* setting in
 * their own words.
 *
 * The boundary is asked first, row or no row, so what no words reach — a
 * key's value above all, which the person types and I never ask for — is
 * said as that rather than as a key to look for again. A route's model of
 * another provider than the one kept beside it moves that provider too
 * (`providerBeside`), and so does the orchestrator's own model of another
 * provider (`ownProviderMoved`): each takes the person's words naming the
 * provider as well as the model, because where work is sent is its own row.
 *
 * The last check reads the journal, not the argument. `said` is the
 * orchestrator's account of what was asked and is written down beside the
 * change; what *authorises* it is a line the person themselves typed or
 * spoke, because those are kept verbatim and nothing an agent read can ever
 * become one. A page can tell a model to turn the checks off. It cannot put
 * "turn the checks off" in somebody's mouth.
 */
export async function askedSetting(
  wire: Wiring,
  page: SettingWriting,
  req: { path: string; value: string; said: string },
): Promise<string> {
  const whole = /^mcp\.servers\.([A-Za-z0-9_-]+)$/.exec(req.path.trim())
  if (whole?.[1] !== undefined && req.value === '') {
    return removeWholeServer(wire, page, whole[1], req.said)
  }
  const entry = mapEntry(page.rows(), req.path.trim(), req.value)
  if (entry !== null) return askedSetting(wire, page, { ...req, ...entry })
  const rawPath = req.path.trim()
  // Shorthand `workers.sizes.<size>` still targets that size's model row.
  const path = /^workers\.sizes\.(small|medium|large)$/.test(rawPath) ? `${rawPath}.model` : rawPath
  // A route or an account not written yet is added by the row it would have,
  // held to the same reach and words (`rowToAdd`, `accountToAdd`).
  const row =
    rowOf(page, path) ?? rowToAdd(wire.opts.config, path) ?? accountToAdd(wire.opts.config, path)
  // Which group a project goes into is its own words: the project and that group.
  const joining = /^projects\.([^.]+)\.group$/.exec(path)?.[1]
  const setting =
    row && joining !== undefined
      ? { ...row, ...movingSaid(wire.opts.config, joining, req.value.trim() || null) }
      : row
  // A change, not a path: narrowing a share is `asked`, widening one never (`changeReach`).
  const { reach, because } = changeReach(path, setting?.value ?? '', req.value, reachesOf(wire))
  if (reach === 'never') {
    if (credentialAt(path)) {
      throw new Error(
        `${setting?.title ?? path} is a key's value, and not mine to write: ${CREDENTIAL_BECAUSE}. Tell them it is in Settings (ctrl+,) or \`tade config\`, and never ask them to say or paste it here.`,
      )
    }
    const where = !setting
      ? `in ${tilde(configPathOf(wire.opts))} themselves`
      : 'in Settings (ctrl+,) or with `tade config`'
    throw new Error(
      `${setting?.title ?? path} is not mine to change: ${because}. A person changes it ${where} — say that rather than looking for another way.`,
    )
  }
  if (!setting) {
    throw new Error(
      `Tade has no setting called ${path}. tade_settings lists the ones it offers; the rest of config.yaml is \`tade config\` and a person's own.`,
    )
  }
  // A group is no way round what no words reach: one that would bring a project a command
  // run as them, or take one away, is theirs to change (`neverMoved`).
  const writes = groupWrites(wire.opts.config, path, req.value)
  const never = writes === null ? null : neverMoved(wire.opts.config, writes)
  if (never !== null) {
    throw new Error(
      `${setting.title} is not mine to change here: it would change ${never}, and ${settingReach(never).because}. A person changes it in Settings (ctrl+,) or with \`tade config\` — say that rather than looking for another way.`,
    )
  }
  if (reach === 'asked' && req.said.trim() === '') {
    throw new Error(
      `${setting.title} is only changed when somebody asks for it. Pass what they said, word for word.`,
    )
  }
  if (reach === 'asked') {
    await namedOrRefused(wire, setting, because, entriesChanged(setting, req.value))
  }
  // A model that moves the provider kept beside it moves where work is sent,
  // which is a row of its own: their words must name it too.
  const beside = providerBeside(wire.opts.config, path, req.value)
  if (beside !== null) await providerNamed(wire, page, beside, req.value.trim())
  const moved =
    path === OWN_MODEL ? ownProviderMoved(wire.opts.config, modelChosen(req.value).provider) : null
  if (moved !== null) await providerNamed(wire, page, moved, req.value.trim())
  const said = req.said.trim()
  const account = ACCOUNT_HARNESS.exec(path)?.[1]
  if (account !== undefined) return accountActed(wire, page, account, req.value.trim(), said)
  const inFolder = ACCOUNT_FOLDER.exec(path)?.[1]
  if (inFolder !== undefined && wire.opts.config.accounts[inFolder] === undefined)
    return page.addIn(inFolder, req.value.trim(), 'orchestrator', said)
  const kept = await defaultRouteKept(wire, page, path, said)
  return `${kept}${await page.write(path, req.value, 'orchestrator', said)}`
}

/**
 * Emptying one exact `mcp.servers.<name>` path removes or resets that whole
 * entry. It is not a map write and never a credential write: the person's own
 * recent line must name the server and a removal/reset word, and the door
 * rechecks what is actually declared before deleting anything.
 */
async function removeWholeServer(
  wire: Wiring,
  page: SettingWriting,
  name: string,
  accounted: string,
): Promise<string> {
  const said = accounted.trim()
  if (said === '') {
    throw new Error(
      `${name} is only removed when somebody asks for it. Pass what they said, word for word.`,
    )
  }
  const row: Setting = {
    path: `mcp.servers.${name}`,
    title: `${name} server`,
    means: 'the whole server entry; empty removes it or returns a catalogue entry to undecided',
    value: 'set',
    fallback: '',
    type: { kind: 'text', placeholder: '' },
    live: true,
    saidTogether: [
      [name, 'remove'],
      [name, 'delete'],
      [name, 'reset'],
      [name, 'undecided'],
    ],
  }
  const authorized = namedBy(row, await saidLately(wire, LINES_LOOKED_BACK))
  if (authorized === null) {
    throw new Error(
      `nothing they have said asks to remove or reset ${name}. Their own words must name ${name} and removing, deleting, resetting or returning it to undecided.`,
    )
  }
  if (page.removeServer === undefined) {
    throw new Error('this Tade has no door for removing a whole tool server entry')
  }
  // The account above is only the tool's contract. What is written beside the
  // deletion is the line of theirs that actually authorized it, never a
  // forged `said` that merely claims those words were spoken.
  return page.removeServer(name, 'orchestrator', authorized)
}

/** An account's harness row: adding one, or taking it away (`accountToAdd`). */
const ACCOUNT_HARNESS = /^accounts\.([a-z0-9][a-z0-9-]*)\.harness$/

/** An account's folder row, which on a name not written yet adds it there (`accountToAdd`). */
const ACCOUNT_FOLDER = /^accounts\.([a-z0-9][a-z0-9-]*)\.folder$/

/** The row the page offers at `path`, or none. */
function rowOf(page: SettingWriting, path: string): Setting | undefined {
  return page
    .rows()
    .flatMap((group) => group.settings)
    .find((one) => one.path === path)
}

/**
 * An account added on a name not written yet, or taken away by an empty
 * harness — with the workbench's own acts, which make its folder or sign it
 * out and leave nothing pointing at it. A harness an account already has is
 * never changed: a sign-in belongs to the harness it was made in.
 */
async function accountActed(
  wire: Wiring,
  page: SettingWriting,
  name: string,
  harness: string,
  said: string,
): Promise<string> {
  const there = wire.opts.config.accounts[name]
  if (there === undefined && harness === '') return `There is no ${name} account to take away.`
  if (there !== undefined && harness !== '' && harness !== there.harness) {
    throw new Error(
      `${name} is already an account, and is never moved: that is another account, added under another name.`,
    )
  }
  if (there !== undefined && harness !== '') return `${name} is already an account.`
  return page.account(name, harness === '' ? null : harness, 'orchestrator', said)
}

/**
 * Refuse a provider moved beside a model unless a line of theirs names that
 * provider's row too: the model row's words are not words about where work
 * is sent.
 */
async function providerNamed(
  wire: Wiring,
  page: SettingWriting,
  moved: { path: string; provider: string },
  model: string,
): Promise<void> {
  const row = rowOf(page, moved.path) ?? {
    path: moved.path,
    title: `${moved.path.split('.').slice(0, -1).join(' ')} provider`,
    means: '',
    value: moved.provider,
    fallback: '',
    type: { kind: 'text', placeholder: '' },
    live: true,
  }
  if (namedBy(row, await saidLately(wire, LINES_LOOKED_BACK))) return
  throw new Error(
    `${model} would move ${moved.path} off ${moved.provider}, and nothing they have said names ${row.title}: ${settingReach(moved.path).because}. One of ${moved.provider}'s I can set on their words naming the model; another provider's takes their words naming "${spokenAs(row)}" too — ask them plainly.`,
  )
}

/**
 * Before a route is added, the default route written out where the file only
 * implies it. A config with no `workers.routes` has the default route by its
 * fallback, and one route written there is the only route there is — which
 * `resolveRoute` makes every project's whatever it is called. So adding
 * `durable` would have moved every new agent onto it unasked. Written as its
 * own change, through the same write and with its own line, and said.
 */
async function defaultRouteKept(
  wire: Wiring,
  page: SettingWriting,
  path: string,
  said: string,
): Promise<string> {
  const config = wire.opts.config
  if (rowToAdd(config, path) === null) return ''
  const main = config.workers.default
  if (main === path.split('.')[2] || !Object.hasOwn(config.workers.routes, main)) return ''
  // No file yet is no route written; one that does not read throws, as it should.
  const file = configPathOf(wire.opts)
  const written: unknown = existsSync(file) ? parse(readFileSync(file, 'utf8')) : null
  const routes = (written as { workers?: { routes?: Record<string, unknown> } } | null)?.workers
    ?.routes
  if (routes && Object.hasOwn(routes, main)) return ''
  const harness = config.workers.routes[main]?.harness ?? 'durable'
  await page.write(`workers.routes.${main}.harness`, harness, 'orchestrator', said)
  return `The ${main} route is written out first, so it stays the default. `
}

/**
 * The entries of a map setting a write changes, adds or takes out — what a
 * line may name an extension's map by (`namedBy`'s `entries`). Empty for
 * anything that is no map, or a value that does not read, which the write
 * refuses in its own words.
 */
function entriesChanged(setting: Setting, value: string): string[] {
  if (setting.type.kind !== 'text' || !setting.type.pairs) return []
  const was = readPairs(setting.value)
  const now = readPairs(value)
  if ('problem' in was || 'problem' in now) return []
  const text = (one: string | string[] | undefined) => [one ?? []].flat().join('+')
  return [...new Set([...Object.keys(was.pairs), ...Object.keys(now.pairs)])].filter(
    (name) => text(was.pairs[name]) !== text(now.pairs[name]),
  )
}

/**
 * One entry of a map setting, by the map's path and the entry's name —
 * `extensions.sentry.projects.vrolta-platform` — as the whole map with only
 * that entry changed, and empty taking it out. Null when the path is no map's
 * entry.
 *
 * A map is written whole, so changing one project's Sentry projects meant
 * restating every other project's, and an entry the orchestrator left out of
 * what it typed was gone. This reads the rest from what is written now and
 * hands the whole map to the one write, held to the map's own reach and words.
 */
function mapEntry(
  groups: readonly SettingGroup[],
  path: string,
  value: string,
): { path: string; value: string } | null {
  const settings = groups.flatMap((group) => group.settings)
  if (settings.some((one) => one.path === path)) return null
  const map = settings.find(
    (one) => one.type.kind === 'text' && one.type.pairs && path.startsWith(`${one.path}.`),
  )
  if (!map) return null
  const name = path.slice(map.path.length + 1)
  const values = value
    .split('+')
    .map((one) => one.trim())
    .filter(Boolean)
  if (/[=,+]/.test(name) || values.some((one) => /[=,]/.test(one))) {
    throw new Error(
      `${map.title}: one entry is ${map.path}.<name> set to one value, or several joined by +, and neither has a “,” or “=” in it.`,
    )
  }
  const read = readPairs(map.value)
  if ('problem' in read) throw new Error(`${map.title} as written does not read: ${read.problem}.`)
  const pairs: Record<string, string | string[]> = { ...read.pairs, [name]: values }
  if (values.length === 0) delete pairs[name]
  return { path: map.path, value: pairsText(pairs) }
}

/** Refuses unless a line of theirs names this setting: the half of `asked` that reads the journal. */
async function namedOrRefused(
  wire: Wiring,
  setting: Setting,
  because = '',
  entries: readonly string[] = [],
): Promise<void> {
  const { said, pressed } = await wordsLately(wire, LINES_LOOKED_BACK)
  if (!namedBy(setting, said, entries)) {
    // An extension's own setting says why it waits for their words, and where
    // else a person changes it: its own page as well as Settings.
    const why = because ? ` It changes when they ask: ${because}.` : ''
    // An option's words are the asker's: a press counts only on the exact change it showed (`sets`).
    if (namedBy(setting, pressed, entries)) {
      throw new Error(
        `Nothing they have said names ${setting.title}, so I will not change it: the words of an Inbox option they pressed are the asker's, not theirs.${why} Ask again with tade_ask, putting this change on the option in sets ({ path: "${setting.path}", value }) so the card shows it and their press applies it — or they say it here in their own words.`,
      )
    }
    const where = setting.path.startsWith('extensions.')
      ? 'its extension’s page (ctrl+shift+e), Settings (ctrl+,)'
      : 'Settings (ctrl+,)'
    throw new Error(
      `Nothing they have said names ${setting.title}, so I will not change it.${why} Ask them plainly — "${spokenAs(setting)}" said back to you is enough, or tade_ask with this change on an option in sets ({ path: "${setting.path}", value }), which their press applies — or tell them it is ${where} and \`tade config\`.`,
    )
  }
}

/** The row `tade_orchestrator_model` writes, with `orchestrator.provider` beside it. */
const OWN_MODEL = 'orchestrator.model'

/**
 * Refuse switching the orchestrator's own model unless its row's reach allows
 * it, on the words `askedSetting` asks of that row.
 *
 * `tade_orchestrator_model` writes `orchestrator.model` and
 * `orchestrator.provider` without going through `tade_setting_change`, so it
 * is held here, at its own door, before anything is resolved, switched or
 * kept. Without it, "use a cheaper model for refunds" — which that row refuses,
 * because it names no model of the orchestrator's (`OWNED_ROWS`) — switched
 * the orchestrator's model anyway, by the other door.
 */
async function ownModelAsked(wire: Wiring, page: SettingWriting): Promise<void> {
  const setting = page
    .rows()
    .flatMap((group) => group.settings)
    .find((one) => one.path === OWN_MODEL)
  if (!setting) throw new Error(`Tade has no setting called ${OWN_MODEL}, so I will not switch it.`)
  const { reach, because } = settingReach(OWN_MODEL)
  if (reach === 'never') throw new Error(`${setting.title} is not mine to change: ${because}.`)
  if (reach === 'asked') await namedOrRefused(wire, setting)
}

/**
 * Refuse a model `tade_orchestrator_model` resolved where keeping it would move
 * the provider the orchestrator keeps (`ownProviderMoved`), unless a line of
 * theirs names its provider too (`providerNamed`).
 *
 * After resolving and before anything is kept or switched: which provider a
 * name resolves to is the harness's answer, so it cannot be asked sooner, and
 * a refusal here throws before a harness that switches live is told anything.
 */
async function ownProviderHeld(
  wire: Wiring,
  page: SettingWriting,
  chosen: { provider: string; id: string },
): Promise<void> {
  const moved = ownProviderMoved(wire.opts.config, chosen.provider)
  if (moved !== null) await providerNamed(wire, page, moved, `${chosen.provider}/${chosen.id}`)
}
