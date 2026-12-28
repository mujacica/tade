import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import {
  ALLOWABLE,
  type Allowable,
  allowedTo,
  type Config,
  connectionGiven,
  envGiven,
  foldersSaid,
  hasLinks,
  type Note,
  notesGiven,
  projectsNamed,
  realPath,
  type TadeEvent,
} from '@tade/core'

// What a linked project's agents do not get, as the person reads it: when they
// link the project, and whenever they ask (`tade links given`). The rules are
// `core/src/given.ts`.

/** What of this machine there is to give. */
export interface ToGive {
  config: Config
  env: Readonly<Record<string, string | undefined>>
  /** The connections there are here, by name; null where nothing loaded them to say. */
  connections: readonly string[] | null
  notes: readonly Note[]
  /** What agents reached for outside their projects (`folder_reached`), oldest first. */
  reached?: readonly TadeEvent[]
  platform?: NodeJS.Platform
}

/** A note about everything, in a line, named by when it was taken. */
const noteLine = (note: Note): string => {
  const words = note.text.replace(/\s+/g, ' ')
  return `    ${note.at}  ${words.length > 90 ? `${words.slice(0, 89)}…` : words}`
}

/**
 * What a project's agents are not given, a line each, never a value: names of
 * variables, connections, and notes about everything. Empty where it has no links.
 */
export function heldBack(from: ToGive, project: string): string[] {
  const { config } = from
  if (!hasLinks(config, project)) return []
  const env = envGiven(config, project, from.env).held
  const connections = (from.connections ?? []).filter(
    (one) => !connectionGiven(config, project, one),
  )
  const notes = notesGiven(
    config,
    project,
    from.notes.filter((one) => one.scope === null),
  ).held
  return [
    ...(env.length > 0 ? [`  - variables of your environment: ${env.join(', ')}`] : []),
    ...(connections.length > 0
      ? [`  - connections, each of which reads all its sign-in can: ${connections.join(', ')}`]
      : from.connections === null
        ? ['  - any MCP server, Notion or Confluence: which there are is known where Tade is open']
        : []),
    ...(notes.length > 0 ? ['  - notes about everything:', ...notes.map(noteLine)] : []),
  ]
}

/** What a project's agents get and do not, in words, and how to allow one. */
export function givenSays(from: ToGive, project: string): string {
  const { config } = from
  if (!Object.hasOwn(config.projects, project)) throw new Error(`no project called ${project}`)
  if (!hasLinks(config, project))
    return `${project} has no linked accounts, so its agents are given everything here.`
  const held = heldBack(from, project)
  const allowed = ALLOWABLE.flatMap((what) => allowedTo(config, project, what))
  return [
    held.length === 0
      ? `${project}'s agents are given everything here.`
      : `${project}'s agents are not given:\n${held.join('\n')}`,
    ...(allowed.length > 0 ? [`You allowed: ${allowed.join(', ')}.`] : []),
    ...(held.length > 0 ? [howToAllow(project)] : []),
    foldersSaid(config, project, from.platform ?? process.platform),
    ...reachedSays(from.reached ?? [], project),
  ].join('\n')
}

/** How many of the places its agents reached for are listed: the newest. */
const REACHED_MOST = 20

/** What a project's agents reached for outside it, each place and program once, the newest last. */
export function reachedSays(events: readonly TadeEvent[], project: string): string[] {
  const seen = new Map<string, string>()
  for (const { task, detail } of events) {
    if (task?.split('/')[0] !== project) continue
    const { name, program, path, blocked } = detail
    const key = `${blocked} ${name} ${program}`
    seen.delete(key)
    const how = blocked === true ? 'blocked' : 'reported, not stopped'
    seen.set(key, `  - ${name}, by ${program} (${how}): ${path}`)
  }
  const lines = [...seen.values()]
  if (lines.length === 0) return []
  const more = lines.length - REACHED_MOST
  return [
    `They reached for${more > 0 ? ` (the newest ${REACHED_MOST} of ${lines.length})` : ''}:`,
    ...lines.slice(-REACHED_MOST),
    `Let one through with \`tade links allow ${project} <folder or file>\`.`,
  ]
}

export const howToAllow = (project: string): string =>
  `Allow one with \`tade links allow ${project} <variable, connection, or time of a note>\`.`

/** Why there is nothing of that name here to allow, or null. A variable may be set later. */
export function missingHere(from: ToGive, what: Allowable, name: string): string | null {
  if (what === 'notes')
    return from.notes.some((one) => one.scope === null && one.at === name)
      ? null
      : `no note about everything was taken at ${name}: \`tade links given <project>\` lists them`
  if (what === 'folders')
    return existsSync(realPath(name)) ? null : `there is nothing at ${name} to allow`
  if (what === 'env' || from.connections === null || from.connections.includes(name)) return null
  const there = from.connections.join(', ') || 'none that is ready'
  return `there is no connection called ${name} here (there is ${there}). For a variable of that name, add --variable`
}

/** One thing an agent is told, and what it is to the person who reads about it. */
export interface Told {
  what: string
  text: string | null | undefined
}

/**
 * What a linked project's agent is told that names another project, in a
 * sentence for the person, or null. It stops nothing: a name may be an
 * ordinary word, and what they wrote is theirs.
 */
export function namesSaid(config: Config, task: string, told: readonly Told[]): string | null {
  const project = task.split('/')[0] ?? ''
  if (!hasLinks(config, project)) return null
  const found = told.flatMap(({ what, text }) => {
    const names = projectsNamed(config, project, text ?? '')
    return names.length > 0 ? [`${what} (${names.join(', ')})`] : []
  })
  return found.length === 0
    ? null
    : `${task}'s agent, whose project is linked to accounts of its own, was told what names another project: ${found.join('; ')}. It was not stopped: look whether that is meant`
}

/** A file's words, or null where there is none. */
export async function wordsIn(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}
