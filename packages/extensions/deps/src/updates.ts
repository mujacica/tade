import { join } from 'node:path'
import {
  afterGates,
  GATE_READS,
  loadConfig,
  readAttribution,
  watchedFrom,
  workspaceFor,
} from '@tade/core'
import {
  boolean,
  type ExtensionContext,
  type ExtensionWatch,
  type Finding,
  object,
  oneOf,
  type WatchAgent,
  type WatchContext,
} from '@tade/extensions-core'
import { readJournal } from '@tade/workbench/events'
import { readSchedules } from '@tade/workbench/schedules'
import { type Finding as Dependency, installCommands, type Level } from './check.ts'
import { files, report } from './look.ts'

// Keeping a project's dependencies current, on a clock.
//
// `deps.vulnerabilities` answers "something here is dangerous"; this answers
// the ordinary half — releases came out and nobody bumped them. Same shape as
// every watch: a cheap look, no model, and what an agent on each finding is
// told. What is deliberate about it is what it will *not* do, because a daily
// robot that edits manifests is the kind of thing people turn off after one
// bad morning:
//
//   · **Patch and minor, never major.** A patch or a minor release promises
//     not to break you, and when it does the checks say so within the hour. A
//     major promises the opposite: somebody has to read a migration guide and
//     decide. So majors are *named* — in the finding, and by the agent when it
//     finishes — and never bumped by a clock. `deps_update` with `level:
//     major` is still there for a person who asked for it.
//   · **Ranges and ceilings stay as written.** Already `deps_update`'s rule:
//     rewriting a constraint somebody chose is not a dependency update.
//   · **The patches are one commit and each minor is its own.** Twenty agents
//     in one checkout is twenty installs racing one lockfile; twenty bumps in
//     one branch is a diff nobody reads. Patches are the boring half — one
//     agent, one install, one check run, one commit, and if one of them breaks
//     the checks it is left behind and named rather than taking the other
//     nineteen down with it. A minor can change behaviour, so it gets its own
//     branch and its own green-or-red, which is the whole of how anybody finds
//     out which package did it — unless its release requires another at
//     exactly the version that one moves to (`lockstep`), and then they are
//     one finding, because neither half can land alone.
//   · **It commits nothing red.** The value here is not the bump, it is the
//     evidence that the project still works on it — so the agent runs the
//     project's own checks through `checks_run`, and where it cannot make them
//     green it puts the manifests back and says so. A dependency bot that
//     lands broken code is worse than none.
//   · **A release it has already failed to bump twice here is told about,
//     not tried again.** The same rule the review watches keep, counted over a
//     fortnight so a bad week does not stop it for good, and counted per
//     version and per project (`failedTries`) so a release after a bad one,
//     and another project's trouble, start clean.
//   · **A tree of its own, whatever the project says.** A bump is one set of
//     manifests, one install and one lockfile, which is the one shape of work
//     that cannot be shared — so it asks for a worktree and a branch of its
//     own (`WatchAgent.alone`) even in a project whose agents all work in its
//     own checkout. That is what this watch used to *refuse* instead, and the
//     refusal was the whole of why it did nothing at all in a project set up
//     the ordinary way. Only ever narrower than the project's answer: nothing
//     here moves work into a tree the project did not already name.
//   · **In the shared checkout only where somebody asked, one at a time, and
//     only while nobody is in it.** A project that can only be installed where
//     it is checked out says so with `in_checkout`, and then this watch holds
//     — finding nothing and saying why — while that tree has uncommitted work
//     in it or an agent at work there, and offers one bump per look rather
//     than two installs racing each other.

/** Its name in the extension, and the half of its schedule id Tade keeps findings under. */
const ID = 'updates'

/** How many patch bumps go in one commit. What is left waits for the next look. */
const BATCH = 20

/**
 * How long an automatic bump still counts against the next one.
 *
 * Long, because this looks once a day: counted over the six hours the review
 * watches use, a daily look would never see yesterday's attempt and the limit
 * would hold nothing. Counted over every attempt ever made, one bad week last
 * spring would stop a package being bumped for good.
 */
const TRYING_DAYS = 14

/** What a finding is: a set of packages, and how far each of them moves. */
export type Shape = 'patch' | 'minor' | 'held'

interface Bump {
  name: string
  /** The newest release: what this bump moves to. */
  to: string
  behind: 'patch' | 'minor'
  /** Every requirement that names it — one package can be in several manifests. */
  of: Dependency[]
  /** What the release it moves to requires beside it (`Latest.peers`). */
  peers: Record<string, string>
}

/** Whether one bump's release requires another package at exactly the version that one moves to. */
function pins(one: Bump, other: Bump): boolean {
  return one !== other && one.peers[other.name] === other.to
}

/**
 * The bumps, as the packages that must move together.
 *
 * A release that requires another package at exactly the version it moves to
 * cannot be installed beside that package's old version: @vitest/coverage-v8
 * 5.1.0 requires vitest 5.1.0, and vitest 5.1.0 requires coverage-v8 5.1.0.
 * Offered as two findings, that was two agents each bumping half, and neither
 * could ever land green. So each is in a group with whatever it pins and
 * whatever pins it, the groups in the order their first member came, and each
 * group's members in theirs.
 */
function lockstep(bumps: readonly Bump[]): Bump[][] {
  const groups = bumps.map((one) => [one])
  const groupOf = new Map(groups.map((group) => [group[0] as Bump, group]))
  for (const one of bumps) {
    for (const other of bumps) {
      if (!pins(one, other)) continue
      const a = groupOf.get(one)
      const b = groupOf.get(other)
      if (!a || !b || a === b) continue
      const [keep, gone] = groups.indexOf(a) < groups.indexOf(b) ? [a, b] : [b, a]
      for (const member of gone) {
        keep.push(member)
        groupOf.set(member, keep)
      }
      groups.splice(groups.indexOf(gone), 1)
    }
  }
  return groups.map((group) => group.sort((a, b) => bumps.indexOf(a) - bumps.indexOf(b)))
}

/** `- @vitest/coverage-v8 5.1.0 requires vitest 5.1.0`, for every pin among these bumps. */
function lockstepLines(bumps: readonly Bump[]): string[] {
  const lines = bumps.flatMap((one) =>
    bumps
      .filter((other) => pins(one, other))
      .map((other) => `- ${one.name} ${one.to} requires ${other.name} ${other.to}`),
  )
  if (lines.length === 0) return []
  return [
    '',
    'Released in lockstep, so these move in the same commit and none of them is left behind alone:',
    ...lines,
  ]
}

/**
 * The key of a finding: what it moves, and each package at the version it
 * moves to. A package at a version, which is what makes a bump that failed
 * not be tried again tomorrow — and a release after it new information, and so
 * a new finding.
 */
export function keyOf(shape: Shape, bumps: readonly { name: string; to: string }[]): string {
  return `${shape}:${bumps
    .map((one) => `${one.name}@${one.to}`)
    .sort()
    .join(',')}`
}

/** What packages a finding of this watch was about, each at the version it moves to, read back out of its key. */
export function readKey(
  key: string,
): { shape: Shape; bumps: { name: string; to: string }[] } | null {
  const at = key.indexOf(':')
  if (at < 0) return null
  const shape = key.slice(0, at)
  if (shape !== 'patch' && shape !== 'minor' && shape !== 'held') return null
  const bumps = key
    .slice(at + 1)
    .split(',')
    // A scoped npm name has an `@` of its own, so the version is after the last one.
    .map((one) => ({
      name: one.slice(0, one.lastIndexOf('@')),
      to: one.slice(one.lastIndexOf('@') + 1),
    }))
    .filter((one) => one.name !== '')
  return bumps.length > 0 ? { shape, bumps } : null
}

/** An automatic bump this watch started that is over, and did not land. */
export interface Try {
  task: string
  at: number
}

/**
 * The automatic bumps of each package at one version that failed, in this
 * project, in a window: `name@version` → the tries, oldest first.
 *
 * **One version, in one project, and only what failed.** Counted by name
 * alone, as this once was, every bump anywhere counted against every later
 * release: zod 4.6.7 was held on tade's bump to 4.6.6 and cruxed's, and
 * @sentry/node 11.8.0 on its bumps to 11.6.0 and 11.7.0, both of which landed.
 * A release after a failed one is new information, and another project's
 * checks say nothing about this one's.
 *
 * Only ever asked about a package that is still behind that version here, so a
 * try of it that is over put nothing in the checkout: it failed, or a batch
 * left this package out of what it committed. Two kinds of try are not that.
 * One still running has not failed yet. One whose commit waits on a branch
 * that has not reached the checkout — a worktree's, a review's, or a remote's
 * the checkout has not pulled — is a bump that landed, waiting for somebody to
 * take it. A commit is the try's by its `Tade-Task:` trailer, never by a branch
 * name. Where git cannot say what waits, nothing is counted as waiting: the
 * hold is the safe way to be wrong, and a third agent on a release that broke
 * twice is not.
 */
export async function failedTries(ctx: WatchContext, since: number): Promise<Map<string, Try[]>> {
  const events = await readJournal(ctx.home, {
    types: ['watch_found', 'task_removed', ...GATE_READS],
  }).catch(() => [])
  let ids: string[] = []
  try {
    ids = readSchedules(ctx.home)
      .filter(
        (schedule) =>
          schedule.project === ctx.watching.name &&
          schedule.does.kind === 'watch' &&
          schedule.does.watch === `${ctx.extension}.${ID}`,
      )
      .map((schedule) => schedule.id)
  } catch {
    // No schedules file is the normal case, not an error.
  }
  const over = new Set<string>()
  // A try a gate holds is still going.
  for (const event of afterGates(events, ctx.now()).events) {
    if ((event.type === 'task_done' || event.type === 'task_removed') && event.task) {
      over.add(event.task)
    }
  }
  const tries: { task: string; at: number; key: string }[] = []
  for (const id of ids) {
    // Oldest first, as the journal has them, so two at one moment keep its order.
    for (const finding of watchedFrom(events, id).findings.reverse()) {
      // A finding nothing was started on was not an attempt at anything.
      if (finding.task === null || finding.at < since || !over.has(finding.task)) continue
      tries.push({ task: finding.task, at: finding.at, key: finding.key })
    }
  }
  if (tries.length === 0) return new Map()
  const waiting = await waitingOnABranch(ctx, since)
  const failed = new Map<string, Try[]>()
  for (const one of tries.sort((a, b) => a.at - b.at)) {
    if (waiting.has(one.task)) continue
    for (const bump of readKey(one.key)?.bumps ?? []) {
      const at = `${bump.name}@${bump.to}`
      failed.set(at, [...(failed.get(at) ?? []), { task: one.task, at: one.at }])
    }
  }
  return failed
}

/**
 * The tasks with a commit on a ref of this project that its checkout does not
 * have, made since a moment, read out of each commit's `Tade-Task:` trailer.
 */
async function waitingOnABranch(ctx: WatchContext, since: number): Promise<Set<string>> {
  const log = await ctx.exec(
    'git',
    [
      '-C',
      ctx.watching.root,
      'log',
      '--all',
      '--not',
      'HEAD',
      `--since=${new Date(since).toISOString()}`,
      '--format=%H%x00%(trailers:key=Tade-Task,valueonly,separator=%x2C)',
    ],
    { timeoutMs: 20_000 },
  )
  if (log.code !== 0) return new Set()
  const { commits: recorded } = await readAttribution(ctx.home)
  const tasks = new Set<string>()
  for (const line of log.stdout.split('\n')) {
    const [sha = '', trailers = ''] = line.split('\0')
    const said = trailers.split(',').flatMap((one) => one.trim() || [])
    for (const task of said.length > 0 ? said : [recorded.get(sha)]) if (task) tasks.add(task)
  }
  return tasks
}

/** How many failed automatic bumps of one release a package may have here before it is only reported. */
function allowed(ctx: ExtensionContext): number {
  const said = ctx.settings.attempts
  return typeof said === 'number' && said > 0 ? said : 2
}

/**
 * Whether the agent this watch would start works in the project's own
 * checkout, which every other agent there shares.
 *
 * Only ever asked where somebody turned this watch on with `in_checkout`:
 * without it the work asks for a tree of its own and where the project's
 * agents work does not come into it. A config nobody could read is read as the
 * checkout — that is the machine's own default (`agents.workspace`), and
 * guessing the safe-looking answer here would be guessing the one that lets a
 * clock rewrite a shared tree.
 */
async function sharesTheCheckout(ctx: WatchContext): Promise<boolean> {
  const loaded = await loadConfig(join(ctx.home, 'config.yaml')).catch(() => null)
  const workspace = loaded?.ok ? workspaceFor(loaded.config, ctx.watching.name) : 'checkout'
  return workspace === 'checkout'
}

/**
 * Where this watch's work goes: a tree of its own, or the project's own
 * checkout beside everybody else.
 *
 * One reader, asked at the look and again when an agent is told what to do, so
 * the sentence the agent reads and the tree it is given can never disagree.
 */
async function inTheSharedCheckout(ctx: WatchContext): Promise<boolean> {
  return ctx.input.in_checkout === true && (await sharesTheCheckout(ctx))
}

/**
 * Why nothing may be bumped in the project's own checkout at this moment, or
 * null when it may.
 *
 * Three separate answers and never one: an agent at work there, work nobody
 * has committed, and nothing being able to see which — a look that cannot tell
 * holds, because an answer nobody could get is not permission. Worded as
 * standing facts with no count and no name in them: this is said when it
 * starts being true and not at every look while it stays true, and a sentence
 * carrying "2 agents" would be a new sentence every time somebody started one.
 */
async function busyCheckout(ctx: WatchContext): Promise<string | null> {
  const name = ctx.watching.name
  if (!ctx.tade) {
    return `nothing here can see who is at work in ${name}’s own checkout, so nothing is bumped in it`
  }
  if (ctx.tade.agents().some((agent) => agent.project === name)) {
    return `an agent is at work in ${name}’s own checkout, and a bump there would rewrite the tree under it`
  }
  const dirty = await ctx.exec(
    'git',
    ['-C', ctx.watching.root, 'status', '--porcelain=v2'],
    // Long enough for a big tree on a cold cache, short enough that a look
    // which is going nowhere is given up on well inside the watch's own
    // deadline.
    { timeoutMs: 20_000 },
  )
  if (dirty.code !== 0) {
    return `git cannot say whether ${name}’s own checkout is clean, so nothing is bumped in it`
  }
  if (dirty.stdout.trim() !== '') {
    return `${name}’s own checkout has work in it nobody has committed, and a bump there would be mixed into it`
  }
  return null
}

/** `- vitest: ~4.0.1 → ~4.0.5 (patch)`, under the manifest each is written in. */
function requirementLines(bumps: readonly Bump[]): string[] {
  const lines: string[] = []
  let manifest = ''
  for (const one of bumps) {
    for (const dep of one.of) {
      if (dep.dependency.manifest !== manifest) {
        manifest = dep.dependency.manifest
        lines.push('', manifest)
      }
      lines.push(
        `- ${one.name}: ${dep.dependency.spec} → ${dep.to ?? dep.dependency.spec} (${dep.behind})`,
      )
    }
  }
  return lines
}

/** A handful of names as somebody would say them. */
function said(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

/** Every one of some names, as somebody would say them. */
function listed(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** `pnpm install` and `go mod tidy`, as a sentence, or how to say there is no such command. */
function installing(commands: readonly string[]): string {
  return commands.length > 0
    ? `Then run ${commands.map((one) => `\`${one}\``).join(' and ')} so the lockfiles match the manifests.`
    : 'Then install, however this project installs, so its lockfiles match the manifests.'
}

/** Every package with a new major, deduplicated, as something to read and not to do. */
function majorsSaid(findings: readonly Dependency[]): string[] {
  const byName = new Map<string, string>()
  for (const one of findings) {
    if (one.behind === 'major' && one.latest) byName.set(one.dependency.name, one.latest)
  }
  if (byName.size === 0) return []
  return [
    '',
    '## New majors, which are not this agent’s to bump',
    '',
    // By code point, so the same project reads the same way on every machine.
    ...[...byName]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([name, to]) => `- ${name} → ${to}`),
    '',
    'A major is a breaking change and somebody’s decision. Leave every one of these exactly as it',
    'is written, and say which they are when you finish so that somebody can decide.',
  ]
}

export const dependencyUpdates: ExtensionWatch = {
  id: ID,
  title: 'Dependency updates',
  means:
    'looks daily for patch and minor releases and puts an agent on them in a worktree of its own, whatever the project says — the patches in one commit, each minor on its own — which installs, runs the project’s own checks and commits only if they pass; majors are reported and never bumped',
  every: '1d',
  about: 'repository',
  input: object({
    level: oneOf(
      ['patch', 'minor'],
      'how far a bump may go on its own: minor (the default) includes patch. A major is never bumped on a clock, only reported.',
    ),
    in_checkout: boolean(
      'true to bump where the project has its agents work rather than in a tree of its own — for a project that can only be installed in its own checkout. There it bumps one thing per look, and nothing at all while that checkout has uncommitted work in it or an agent at work there.',
    ),
  }),

  async check(ctx) {
    const since = new Date(ctx.now()).toISOString()
    const level: Level = ctx.input.level === 'patch' ? 'patch' : 'minor'
    // Asked before anything is read, because it is about where the work would
    // go rather than about what there is to do. A tree somebody else is in is
    // a reason to find nothing *now* and not a reason the look failed — the
    // releases are still there, and tomorrow's look bumps them — so it is the
    // look's own `said`, which Tade says when it starts being true rather than
    // at every look while it stays true.
    const shared = await inTheSharedCheckout(ctx)
    if (shared) {
      const busy = await busyCheckout(ctx)
      if (busy) return { found: [], since, said: busy }
    }
    const found = await report(ctx, ctx.watching.root, () => {})

    // Nothing behind because nothing could be asked is not nothing behind: a
    // machine with no network would otherwise report a project as current.
    const versioned = found.report.findings.filter((one) => one.leftAlone !== 'names no version')
    const unanswered = versioned.filter((one) => one.problem !== null)
    // Counted as packages and not as requirements: one thing named in a pnpm
    // catalog and in a package.json is one thing nobody could ask about.
    const packages = (of: readonly Dependency[]) =>
      new Set(of.map((one) => one.dependency.name)).size
    if (versioned.length > 0 && unanswered.length === versioned.length) {
      throw new Error(
        `no registry could be asked about the ${packages(versioned)} dependencies of ${ctx.watching.name}: ${unanswered[0]?.problem}`,
      )
    }

    // One bump per package, however many manifests name it — a pnpm catalog
    // entry and a package.json that pins the same thing are one decision, and
    // `deps_update` moves both. The worse of the two levels is the one that
    // decides, so a patch here and a minor there is a minor.
    const byName = new Map<string, Bump>()
    for (const one of found.report.findings) {
      if (one.to === null || one.latest === null) continue
      if (one.behind !== 'patch' && one.behind !== 'minor') continue
      if (one.behind === 'minor' && level === 'patch') continue
      const already = byName.get(one.dependency.name)
      if (already) {
        already.of.push(one)
        if (one.behind === 'minor') already.behind = 'minor'
        continue
      }
      byName.set(one.dependency.name, {
        name: one.dependency.name,
        to: one.latest,
        behind: one.behind,
        of: [one],
        peers: one.peers,
      })
    }

    const limit = allowed(ctx)
    const failed = await failedTries(ctx, ctx.now() - TRYING_DAYS * 24 * 60 * 60_000)
    const tries = (one: Bump) => failed.get(`${one.name}@${one.to}`) ?? []
    // What moves together is held together: the rest of a group cannot land
    // without the member that has run out of tries.
    const groups = lockstep([...byName.values()])
    const isHeld = (group: readonly Bump[]) => group.some((one) => tries(one).length >= limit)
    const under = groups.filter((group) => !isHeld(group))
    const held = groups.filter(isHeld)
    // A patch released in lockstep with a minor is part of that minor's change.
    const patches = under.filter((group) => group.every((one) => one.behind === 'patch'))
    const minors = under.filter((group) => group.some((one) => one.behind === 'minor'))
    // Whole groups only, so the batch never takes half of one and leaves the
    // other half for a look that would offer it alone.
    const batch: Bump[] = []
    let waiting = 0
    for (const group of patches) {
      if (waiting > 0 || (batch.length > 0 && batch.length + group.length > BATCH)) {
        waiting += group.length
      } else {
        batch.push(...group)
      }
    }
    const couldNotAsk =
      unanswered.length > 0
        ? [
            '',
            `${packages(unanswered)} of this project’s dependencies could not be checked at all (${unanswered[0]?.problem}), so there may be more behind than this.`,
          ]
        : []

    const bumps: Finding[] = []
    const told: Finding[] = []
    if (batch.length > 0) {
      bumps.push({
        key: keyOf('patch', batch),
        title: `bump ${batch.length} patch release${batch.length === 1 ? '' : 's'} (${said(batch.map((one) => one.name))})`,
        detail: [
          `# ${batch.length} patch release${batch.length === 1 ? '' : 's'} behind in ${ctx.watching.name}`,
          '',
          'Each of these is a patch release of something already required here. Bump them together,',
          'in one commit, and leave behind any one of them that the checks say is the problem.',
          ...requirementLines(batch),
          ...lockstepLines(batch),
          ...(waiting > 0
            ? [
                '',
                `${waiting} more patch release${waiting === 1 ? '' : 's'} wait for the next look.`,
              ]
            : []),
          ...couldNotAsk,
        ].join('\n'),
      })
    }
    for (const group of minors) {
      const at = group.map((one) => `${one.name} ${one.to}`)
      bumps.push({
        key: keyOf('minor', group),
        title: `bump ${said(group.map((one) => `${one.name} to ${one.to}`))}`,
        detail: [
          `# ${listed(at)} ${group.length === 1 ? 'is' : 'are'} out`,
          '',
          group.length === 1
            ? 'A minor release, so it promises not to break this project — the checks are what say'
            : 'Minor releases that move together, so they promise not to break this project — the checks are what say',
          `whether ${group.length === 1 ? 'it' : 'they'} kept the promise.`,
          ...requirementLines(group),
          ...lockstepLines(group),
          ...couldNotAsk,
        ].join('\n'),
      })
    }
    // A release this watch has failed to bump its allowance of times here.
    // Said rather than tried again, and said again only when a release after
    // it makes the key new — naming the tries, because "held" with nothing
    // behind it is a sentence nobody can check.
    for (const group of held) {
      // Every try of any of them, once each: a try of the group is a try of each member.
      const these = [...new Map(group.flatMap(tries).map((one) => [one.task, one])).values()].sort(
        (a, b) => a.at - b.at,
      )
      const bumps = `${these.length} failed automatic bump${these.length === 1 ? '' : 's'}`
      const one = group[0] as Bump
      const what =
        group.length === 1
          ? `${one.name} to ${one.to}`
          : listed(group.map((member) => `${member.name} to ${member.to}`))
      told.push({
        key: keyOf('held', group),
        title:
          group.length === 1
            ? `${one.name} is still behind ${one.to} after ${bumps} to it (${said(these.map((at) => at.task))})`
            : `${said(group.map((member) => member.name))}, which move together, are still behind after ${bumps} (${said(these.map((at) => at.task))})`,
        detail: [
          `# ${group.map((member) => `${member.name} → ${member.to}`).join(', ')}`,
          '',
          `In the last ${TRYING_DAYS} days this watch started ${bumps} of ${what} in ${ctx.watching.name}. Each is over with nothing of it waiting on a branch, and ${group.length === 1 ? `${one.name} is` : 'they are'} still behind:`,
          '',
          ...these.map(
            (at) => `- ${at.task}, started ${new Date(at.at).toISOString().slice(0, 10)}`,
          ),
          ...requirementLines(group),
          ...lockstepLines(group),
        ].join('\n'),
      })
    }

    // One bump per look where the work goes in a tree other agents share: two
    // of them is two installs racing one lockfile and two commits on one
    // branch, and `most` is a ceiling on agents started rather than a promise
    // that two may share a tree. The rest wait for the next look, which holds
    // while this one is still working there — which serialises them without
    // anything having to keep a queue. What is only *reported* is not work in
    // anybody's tree and is never held back.
    const findings = [...(shared ? bumps.slice(0, 1) : bumps), ...told]
    // And it says how many it held back, on the one it kept. A ceiling that
    // quietly drops what it would not do is a watch that looks, every day, as
    // though there were one thing behind.
    const behind = shared ? bumps.length - 1 : 0
    const first = findings[0]
    if (first && behind > 0) {
      first.detail = `${first.detail ?? ''}\n\n${behind} other bump${behind === 1 ? '' : 's'} ${behind === 1 ? 'waits' : 'wait'} for the next look: each is an install in this project’s own checkout, and two at once is two installs racing one lockfile.`
    }

    // The majors ride on the first finding of the look rather than on each of
    // them: three agents each reporting the same breaking release is noise.
    // With nothing to bump there is no finding and they are not mentioned —
    // a major nobody is bumping is a standing fact rather than news, and
    // `deps_check` answers it whenever anybody asks.
    const majors = majorsSaid(found.report.findings)
    if (first && majors.length > 0) first.detail = `${first.detail ?? ''}\n${majors.join('\n')}`

    return { found: findings, since }
  },

  async agent(finding, ctx): Promise<WatchAgent> {
    const part = readKey(finding.key)
    if (!part) throw new Error(`${finding.key} does not say which packages it is about`)
    // Told rather than done, and told without a lane: Tade writes the finding
    // down with this sentence and says it to the orchestrator, so nothing is
    // bumped again unasked and nobody has to read a transcript to find out
    // why. A model spending a turn to say "it failed twice" is the same
    // sentence at a worse price.
    if (part.shape === 'held') {
      throw new Error(
        `${finding.title} — somebody should move it by hand, or put it in extensions.deps.ignore, before a clock tries it again`,
      )
    }
    const names = part.bumps.map((one) => one.name)
    const install = installCommands(await files(ctx, ctx.watching.root).catch(() => []))
    const patches = part.shape === 'patch'
    // Where this work goes, asked of the one reader the look asked. Said in the
    // prompt because the whole of what the agent is told about committing turns
    // on it: a worktree of its own is a branch nobody else is on, and the
    // project's own checkout is a tree whose other files are somebody else's.
    const shared = await inTheSharedCheckout(ctx)
    return {
      title: patches ? `bump ${names.length} patch releases` : `bump ${said(names)}`,
      ...(shared ? {} : { alone: true as const }),
      prompt: [
        patches
          ? `The ${names.length} patch release${names.length === 1 ? '' : 's'} in your task’s context file are behind in this project.`
          : names.length === 1
            ? `${names[0]} has a new minor release, in your task’s context file with what is required now and what it would be.`
            : `${listed(names)} have new minor releases that are released in lockstep — one requires another at exactly the version it moves to — in your task’s context file with what is required now and what each would be. They move in one commit or not at all: none of them can land without the others.`,
        `Call deps_update with level ${part.shape} and packages ${JSON.stringify(names)}: it moves those requirements ${shared ? 'where you work' : 'in your own worktree'} and nothing else, and leaves ranges and ceilings exactly as somebody wrote them.`,
        shared
          ? `You are working in ${ctx.watching.name}’s own checkout, which every other agent here shares: commit the manifests and lockfiles you moved and nothing else, naming each in the commit — \`git commit --only -m "…" -- <each path>\`, after \`git add\` of any that is new — and never \`git add -A\`, \`git add .\`, \`git commit -a\` or a commit that names no paths, which takes whatever another agent has staged by then. If git says \`index.lock\` exists, another agent is committing: wait and try again, and do not delete it. If somebody else’s uncommitted work is in the tree when you get there, leave it exactly as it is and say so rather than bumping around it.`
          : '',
        installing(install),
        'Then run this project’s own checks with `checks_run` — never by typing the command in a shell: Tade runs one suite at a time on this machine, waits for anybody else’s rather than starting a second, and records what ran against the tree it ran on.',
        ctx.watching.test
          ? `If Tade has no checks recorded for this project, run \`${ctx.watching.test}\` instead.`
          : 'If this project has no checks at all, say so plainly rather than committing on no evidence.',
        'Fix what the update broke. Do not pin anything back unless there is no other way, and say which and why when you do. Bump nothing to a new major, whatever a changelog suggests: a major is somebody’s decision and not this one’s.',
        'If the install cannot resolve the new versions at all, that is the answer rather than something to work around: say which requirement could not be satisfied and against what, and put it back.',
        patches
          ? 'If one package is what breaks the checks, leave that one at the version it was, bump the rest, and say which you left and what it broke — one bad release must not hold up the others.'
          : '',
        'Commit only once the checks are green, with a message naming what moved. If you cannot make them green, put every manifest and lockfile back the way you found it, commit nothing, and say what broke and how far you got: a dependency update that lands red is worse than none.',
      ]
        .filter((line) => line !== '')
        .join(' '),
      ...(finding.detail ? { context: finding.detail } : {}),
    }
  },
}
