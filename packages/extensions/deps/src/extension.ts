import { fileURLToPath } from 'node:url'
import {
  list,
  notOwnCheckout,
  object,
  oneOf,
  ownCheckout,
  type ProjectRef,
  string,
  type TadeExtension,
  type ToolContext,
} from '@tade/extensions-core'
import {
  applyUpdate,
  type Change,
  describeReport,
  installCommands,
  type Level,
  planUpdate,
  uncheckedOf,
} from './check.ts'
import { report } from './look.ts'
import { dependencyUpdates } from './updates.ts'

// Dependencies: what a project uses that is out of date, vulnerable or
// deprecated, and an agent to bring it up to date.
//
// Checking is a question and can be asked by anyone, anywhere. Updating is
// work, so it happens where work happens: with an agent that installs, runs
// the tests and fixes what the new versions broke — in a worktree and branch
// of its own, whatever the project says about where its agents work. A bump
// rewrites every manifest and one lockfile, which is the one shape of work
// that cannot be shared with whoever else is in a tree (`WatchAgent.alone`).

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * Where a call works: the agent's own worktree, or the project's checkout.
 *
 * An agent's folder only where it is the project's checkout or one of its
 * worktrees (`ownCheckout`): a box's clone has manifests, links and a
 * `.git/config` the box wrote, and git run there, or an update written there,
 * is the box reaching out of itself.
 */
async function where(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ project: ProjectRef; root: string }> {
  if (ctx.caller.kind === 'agent') {
    const caller = ctx.caller
    const project = ctx.project(caller.project)
    const own = await ownCheckout(ctx, project.root, caller.cwd)
    if (own === null) {
      throw new Error(
        notOwnCheckout(caller.cwd, project.name, 'its dependencies are not read or written'),
      )
    }
    return { project, root: own }
  }
  const project = ctx.project(input.project ? String(input.project) : null)
  return { project, root: project.root }
}

function changeList(changes: readonly Change[]): string {
  let manifest = ''
  const lines: string[] = []
  for (const change of changes) {
    if (change.manifest !== manifest) {
      manifest = change.manifest
      lines.push('', manifest)
    }
    lines.push(`- ${change.name}: ${change.from} → ${change.to} (${change.behind})`)
  }
  return lines.join('\n').trim()
}

const project = string('project name, as configured; the one you are in when there is only one')

export const depsExtension: TadeExtension = {
  name: 'deps',
  title: 'Dependencies',
  description:
    'Finds packages your projects use that are out of date or unsafe, and has an agent update them.',
  summary: 'Updates outdated packages',
  icon: 'package',
  workflow: [
    'Looks and changes nothing (deps_check): behind, vulnerable or deprecated.',
    'Hands the update to an agent in its own worktree (deps_update).',
    'Watches OSV once a day, where you turn the watch on.',
    'Bumps patch and minor releases daily, where you turn that watch on.',
    'A major is reported and never bumped on a clock; nothing red is committed.',
    'Ranges you wrote stay as written; anything under `ignore` is left alone.',
  ],
  root: ROOT,
  settings: [
    {
      key: 'registry',
      kind: 'string',
      means: 'the npm registry to ask, when it is not the public one',
      reach: {
        reach: 'asked',
        because: 'it is where every project’s package names are sent',
      },
    },
    {
      key: 'ignore',
      kind: 'list',
      means: 'packages never reported or updated',
      reach: {
        reach: 'asked',
        because:
          'it only says which of your packages are left out — and leaving one out is how a vulnerable one goes unsaid',
      },
    },
    {
      key: 'vulnerabilities',
      kind: 'boolean',
      unset: true,
      means: 'look up known vulnerabilities in OSV (true unless set false)',
      reach: {
        reach: 'asked',
        because:
          'on, it sends your package names to OSV; off, nothing says a dependency is vulnerable',
      },
    },
    {
      key: 'brief',
      kind: 'boolean',
      unset: false,
      means:
        'mention vulnerable dependencies in the brief (it asks the network, so off unless set)',
      reach: {
        reach: 'asked',
        because:
          'it only says whether the brief mentions what the vulnerability look already finds, asking nowhere it does not',
      },
    },
    {
      key: 'attempts',
      kind: 'number',
      means:
        'how many automatic bumps of one package to one release may fail in a project in a fortnight before the watch only says what is wrong (2)',
      reach: {
        reach: 'asked',
        because:
          'it is how often a watch may start an agent again on its own, which is what keeps one failure from becoming a loop',
      },
    },
  ],
  ready: async (ctx) => {
    const git = await ctx.exec('git', ['--version'])
    return git.code === 0 ? null : 'git is needed to find a project’s manifests'
  },
  tools: [
    {
      name: 'deps_check',
      description:
        "Check a project's dependencies against their registries: npm (including pnpm catalogs), PyPI, crates.io and Go modules. Says which are behind and by how much (patch, minor, major), which have known vulnerabilities, and which are deprecated. Reads only; changes nothing. Use it to verify dependencies, and before deps_update.",
      parameters: object({ project }),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const at = await where(input, ctx)
        const found = await report(ctx, at.root, ctx.progress)
        return { text: describeReport(at.project.name, found.report), data: found.report.findings }
      },
    },
    {
      name: 'deps_update',
      description:
        "Update a project's dependencies to their newest releases, up to a level: patch, minor (the default) or major. From the orchestrator this starts an agent with the manifests already updated, which installs, runs the tests, fixes what broke and commits. From an agent it updates the manifests where that agent works. Ranges and ceilings are left as written.",
      parameters: object({
        project,
        level: oneOf(
          ['patch', 'minor', 'major'],
          'how far to go: major includes breaking releases',
        ),
        packages: list(string('a package name'), 'only these packages, when not all of them'),
      }),
      for: ['orchestrator', 'agent'],
      run: async (input, ctx) => {
        const level = (input.level as Level | undefined) ?? 'minor'
        const only = Array.isArray(input.packages) ? input.packages.map(String) : []
        const at = await where(input, ctx)
        const found = await report(ctx, at.root, ctx.progress)
        const changes = planUpdate(found.report, level, only)
        const unchecked = uncheckedOf(found.report).filter(
          (finding) => only.length === 0 || only.includes(finding.dependency.name),
        )
        const described = describeReport(at.project.name, found.report)
        if (changes.length === 0) {
          // A registry that could not be asked found nothing out, which is not
          // finding everything current: a tool fails by throwing.
          const asked = found.report.findings.filter(
            (finding) =>
              finding.leftAlone !== 'names no version' &&
              (only.length === 0 || only.includes(finding.dependency.name)),
          )
          if (unchecked.length > 0 && unchecked.length === asked.length) {
            throw new Error(
              `Could not check any of the ${asked.length} dependencies asked about in ${at.project.name}, so whether any is behind is unknown and nothing was updated.\n\n${described}`,
            )
          }
          return {
            text: `Nothing to update in ${at.project.name} up to ${level} releases${unchecked.length > 0 ? ` among the ${asked.length - unchecked.length} that could be checked; ${unchecked.length} could not be, and may be behind` : ''}.\n\n${described}`,
          }
        }
        const missedLine =
          unchecked.length > 0
            ? `\n\n${unchecked.length} could not be checked and were left as written: ${unchecked
                .slice(0, 10)
                .map((finding) => `${finding.dependency.name} (${finding.problem})`)
                .join(', ')}${unchecked.length > 10 ? ', …' : ''}.`
            : ''
        const install = installCommands(found.files)
        const listed = changeList(changes)

        if (ctx.caller.kind === 'agent') {
          applyUpdate(at.root, found.report, changes)
          return {
            text: `Updated ${changes.length} requirement${changes.length === 1 ? '' : 's'} in your worktree:\n\n${listed}\n\nNow run ${install.join(' and ') || 'the install'}${at.project.test ? `, then \`${at.project.test}\`` : ', then the tests'}.${missedLine}`,
          }
        }
        if (!ctx.tade) throw new Error('updating starts an agent, which needs the Tade window open')
        const majors = changes.filter((change) => change.behind === 'major')
        const started = await ctx.tade.startAgent({
          project: at.project.name,
          title: `update dependencies ${level}`,
          // Manifests, an install and a lockfile are the one shape of work that
          // cannot be shared, so it gets a tree nobody else is in even in a
          // project whose agents all work in its own checkout — where
          // `prepare` would otherwise write this update into the tree they are
          // all standing in.
          alone: true,
          prompt: [
            `The dependencies in this worktree were just updated to their newest ${level} releases (${changes.length} change${changes.length === 1 ? '' : 's'}, listed in your task’s context file).`,
            `Run ${install.map((command) => `\`${command}\``).join(' and ') || 'the install'} so the lockfiles match,`,
            `then ${at.project.test ? `\`${at.project.test}\`` : 'the tests'}.`,
            majors.length > 0
              ? `${majors.length} are major releases: read their changelogs for breaking changes before you fix anything.`
              : '',
            'Fix what the updates broke without pinning anything back unless there is no other way, and say so when you do. Commit when the tests pass.',
          ]
            .filter((part) => part !== '')
            .join(' '),
          context: [
            `# Dependency update, up to ${level}`,
            '',
            'Already applied to the manifests in this worktree:',
            '',
            listed,
            '',
            '## Before the update',
            '',
            described,
          ].join('\n'),
          prepare: async (worktree) => applyUpdate(worktree, found.report, changes),
        })
        return {
          text: `Started ${started.task} on ${changes.length} update${changes.length === 1 ? '' : 's'} (${majors.length} major). It installs, runs the tests and fixes what breaks, in ${started.worktree}.\n\n${listed}${missedLine}`,
          data: { task: started.task, changes },
        }
      },
    },
  ],
  watches: [
    {
      id: 'vulnerabilities',
      title: 'Vulnerable dependencies',
      means: 'checks against OSV, and starts an agent per vulnerable package',
      every: '1d',
      about: 'repository',
      // It asks OSV, so an offline machine holds it rather than asking anyway.
      network: true,
      input: object({
        level: oneOf(
          ['patch', 'minor', 'major'],
          'how far an update may go; minor unless said, and major only where nothing else fixes it',
        ),
      }),
      check: async (ctx) => {
        const found = await report(ctx, ctx.watching.root, () => {})
        // Nothing found because nothing could be asked is not nothing found.
        if (!found.report.checkedVulnerabilities) {
          throw new Error(
            ctx.settings.vulnerabilities === false
              ? 'vulnerability lookups are off: unset extensions.deps.vulnerabilities'
              : 'OSV could not be asked about these dependencies',
          )
        }
        return {
          found: found.report.findings
            .filter((one) => one.vulnerabilities.length > 0)
            .map((one) => {
              const ids = [...one.vulnerabilities].sort()
              const dep = one.dependency
              return {
                // The same package with the same advisories is the same finding;
                // a new advisory against it is a new one.
                key: `${dep.ecosystem}:${dep.name}:${ids.join('+')}`,
                title: `${dep.name} ${dep.spec}: ${ids.join(', ')}`,
                detail: [
                  `# ${dep.name} ${dep.spec}`,
                  '',
                  [
                    `In \`${dep.manifest}\` (${dep.group}).`,
                    one.latest
                      ? `The newest release is ${one.latest}${one.behind ? ` (${one.behind} ahead)` : ''}.`
                      : '',
                    one.leftAlone ? `Its requirement ${one.leftAlone}.` : '',
                  ]
                    .filter((part) => part !== '')
                    .join(' '),
                  '',
                  'Known vulnerabilities:',
                  '',
                  ...ids.map((id) => `- ${id}: https://osv.dev/vulnerability/${id}`),
                ].join('\n'),
                links: ids.map((id) => ({
                  title: id,
                  url: `https://osv.dev/vulnerability/${id}`,
                })),
              }
            }),
        }
      },
      agent: (finding, ctx) => {
        const name = finding.key.split(':')[1] ?? finding.title
        const level = typeof ctx.input.level === 'string' ? ctx.input.level : 'minor'
        return {
          title: `update ${name}`,
          // A bump is one install and one lockfile wherever it happens: a tree
          // of its own, whatever the project says about where its agents work.
          alone: true,
          prompt: [
            `${name} has a known vulnerability, in your task’s context file with its advisories.`,
            `Read them first, then call deps_update with packages ["${name}"] and level ${level} to move it forward in this worktree.`,
            'If that is not enough to clear the advisory, say so and go as far as it takes, reading the changelog for what breaks.',
            `Then install${ctx.watching.test ? `, run \`${ctx.watching.test}\`` : ' and run the tests'}, fix what the update broke, and commit.`,
          ].join(' '),
          ...(finding.detail ? { context: finding.detail } : {}),
          ...(finding.links ? { links: finding.links } : {}),
        }
      },
    },
    dependencyUpdates,
  ],
  actions: [
    {
      id: 'check',
      title: 'Check dependencies',
      press: 'Check now',
      about: 'Changes nothing',
      tool: 'deps_check',
      project: true,
    },
    {
      id: 'update',
      title: 'Update dependencies',
      press: 'Update',
      about: 'An agent installs the small updates and runs your checks',
      tool: 'deps_update',
      input: { level: 'minor' },
      project: true,
    },
    {
      id: 'update-major',
      title: 'Update to major releases',
      press: 'Update',
      about: 'Big updates too, which may need code changes',
      tool: 'deps_update',
      input: { level: 'major' },
      project: true,
    },
  ],
  brief: async (ctx) => {
    if (ctx.settings.brief !== true) return []
    const items = []
    for (const one of ctx.projects) {
      const found = await report(ctx, one.root, () => {}).catch(() => null)
      const vulnerable =
        found?.report.findings.filter((finding) => finding.vulnerabilities.length > 0) ?? []
      if (vulnerable.length === 0) continue
      items.push({
        said: `${vulnerable.length} ${vulnerable.length === 1 ? 'dependency has' : 'dependencies have'} known vulnerabilities in ${one.name}`,
        ask: `Check the dependencies in ${one.name} and update the vulnerable ones`,
      })
    }
    return items
  },
  orchestrator: () =>
    [
      'When asked to check, verify or update the dependencies of a project, call deps_check first and say what it found briefly — how many are behind, the majors, anything vulnerable.',
      'To update, call deps_update with the level the human asked for (minor unless they said everything or major): it starts an agent that installs, tests and fixes, in a worktree of its own whatever the project says, so tell them which agent is on it.',
      'To keep them current without being asked each time, turn on the watch deps.updates with tade_schedule: it looks once a day, bumps patch and minor releases in an agent’s own worktree whatever the project says — the patches in one commit, each minor on its own — and commits only what the project’s checks pass. It never bumps a major and never commits a red tree, so a major it reports is a decision for you and the person, not for it.',
    ].join(' '),
  // A box's checkout is refused by both tools (`where`), so a boxed agent is
  // told to do it with its own shell, and checks_run still runs in its box.
  agents: (_ctx, _project, agent) =>
    agent.boxed
      ? 'deps_check and deps_update refuse your box’s checkout: to check or update dependencies, use the package manager in your own shell, in your box, then install, run the project’s own checks with checks_run, which runs them in your box, and commit only what is green — put the manifests back rather than committing a red tree.'
      : 'deps_check lists which dependencies of your worktree are out of date, vulnerable or deprecated; deps_update moves them forward in your worktree, after which you install, run the project’s own checks with checks_run, and commit only what is green — put the manifests back rather than committing a red tree.',
  setup: () => ({
    guide: [
      'Nothing is needed: dependencies are checked against the public registries, and vulnerabilities against OSV.',
      'Change these only when the defaults do not suit this machine.',
    ],
    fields: [
      {
        key: 'registry',
        label: 'npm registry',
        kind: 'text',
        placeholder: 'https://registry.npmjs.org',
        help: 'a mirror or private registry, when you use one',
      },
      {
        key: 'ignore',
        label: 'Ignore',
        kind: 'list',
        placeholder: 'react, typescript',
        help: 'packages never reported or updated',
      },
      {
        key: 'vulnerabilities',
        label: 'Vulnerabilities',
        kind: 'flag',
        help: 'look them up in OSV (on unless turned off)',
      },
      {
        key: 'brief',
        label: 'In the brief',
        kind: 'flag',
        help: 'mention vulnerable dependencies (asks the network each time)',
      },
    ],
    links: [{ title: 'OSV', url: 'https://osv.dev' }],
  }),
  harness: {
    durable: { skills: ['skills/update-dependencies'] },
  },
}
