// The packages of THIRD_PARTY_NOTICES.md, as one page whatever machine asks.
//
// Some packages are made for one kind of machine, and an install has only its
// own: `@esbuild/darwin-arm64` on a Mac, `@esbuild/linux-x64` on Linux. Listed
// as installed, the page was rewritten by whichever machine ran last, and two
// mains conflicted over it. So:
//
// - Which packages there are is the lockfile's to say. It names every machine's.
// - The ones made for one kind of machine are a **family**: one row and one
//   text, under the package they belong to, every one of them named.
// - A family's text is the one its package ships, or a copy kept in
//   `scripts/licences` (`Kept`) where that would leave somebody out.
// - What a machine does have is held to what is written, and a difference is
//   refused: a page that is the same everywhere must not be so by being wrong.
//
// Pure: no files, no programs, so a test can hand it a Mac and a Linux install.

/** A licence or a notice a package ships, whole. */
export interface Shipped {
  /** Which of the package's versions ships it. */
  version: string
  /** Its name, with the folder it is in where it is in one. */
  file: string
  kind: 'licence' | 'notice'
  text: string
}

/** One package, as a machine has it. */
export interface Installed {
  name: string
  versions: readonly string[]
  license: string
  author: string
  homepage: string
  /** Every licence and notice every version of it ships. */
  shipped: readonly Shipped[]
  /** Needed only to develop Tade. */
  dev: boolean
}

/** A family whose text is kept here, because its package's is not its own. */
export interface Kept {
  text: string
  /** The packages the copy was taken from, as `name@version`. */
  from: readonly string[]
  /** Why the package it belongs to does not say it. */
  why: string
  /** What it declares, where nothing it belongs to can say so either. */
  declares?: { license: string; author: string; homepage: string }
}

/** A package made for one kind of machine, and what asks for it. */
interface Made {
  name: string
  version: string
  parents: readonly string[]
}

interface Family {
  /** The package they belong to, or the one package, where it belongs to none. */
  of: string
  alone: boolean
  version: string
  names: readonly string[]
  license: string
  author: string
  homepage: string
  dev: boolean
  shipped: readonly Shipped[]
  kept: Kept | null
}

export interface PageInput {
  /** `pnpm-lock.yaml`, whole. */
  lock: string
  installed: readonly Installed[]
  /** By the package a family belongs to, or by the one package's own name. */
  kept: ReadonlyMap<string, Kept>
}

export interface Page {
  /** The Packages section. */
  table: string[]
  /** A text for each. */
  texts: string[]
  /** How many packages, every machine's counted. */
  count: number
}

/**
 * What a file at the top of a package is, by its name: its licence, a notice it
 * ships beside it (other people's work that is in it), or neither. A folder of
 * notices is one by the same rule, and every file in it is.
 */
export function kindOf(file: string): Shipped['kind'] | null {
  if (/\.([cm]?[jt]sx?|json|map|html)$/i.test(file)) return null
  if (/notice|copyright|third.?party/i.test(file)) return 'notice'
  return /licen[cs]e|copying/i.test(file) ? 'licence' : null
}

const byName = (a: string, b: string) => a.localeCompare(b, 'en')
const byVersion = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

/** `name@version` in two, whatever is in the brackets after it. */
function split(key: string): { name: string; version: string } {
  const bare = key.replace(/\(.*$/, '')
  const at = bare.lastIndexOf('@')
  return { name: bare.slice(0, at), version: bare.slice(at + 1) }
}

/** A section of the lockfile, as each entry's key and its lines. */
function entries(doc: string, section: string): [key: string, body: string][] {
  const from = doc.search(new RegExp(`^${section}:$`, 'm'))
  if (from === -1) throw new Error(`pnpm-lock.yaml has no ${section}`)
  const rest = doc.slice(from + section.length + 1)
  const next = rest.search(/^\S/m)
  const body = next === -1 ? rest : rest.slice(0, next)
  return body
    .split(/^(?= {2}\S)/m)
    .map((entry) => /^ {2}'?([^'\n]+?)'?:(?: \{\})?\n([\s\S]*)$/.exec(entry))
    .filter((found) => found !== null)
    .map((found) => [found[1] ?? '', found[2] ?? ''])
}

/** What the lockfile says is installed somewhere: every machine's, and one machine's alone. */
export function packagesIn(lock: string): { everywhere: Set<string>; made: Made[] } {
  // pnpm writes its own packages first, as a document of their own.
  const doc = lock.split(/^---$/m).at(-1) ?? ''
  if (!/^lockfileVersion: '9\.0'$/m.test(doc))
    throw new Error('pnpm-lock.yaml is not a version this can read: 9.0 is')
  const all = entries(doc, 'packages')
  const some = new Set(
    all.filter(([, body]) => /^ {4}(os|cpu|libc):/m.test(body)).map(([key]) => key),
  )
  const parents = new Map<string, Set<string>>()
  for (const [key, body] of entries(doc, 'snapshots')) {
    for (const asked of body.matchAll(/^ {6}'?([^':\n]+)'?: (\S+)$/gm)) {
      const one = `${asked[1]}@${asked[2]}`
      if (!some.has(one)) continue
      parents.set(one, (parents.get(one) ?? new Set()).add(split(key).name))
    }
  }
  return {
    everywhere: new Set(all.map(([key]) => key).filter((key) => !some.has(key))),
    made: [...some].map((key) => ({
      ...split(key),
      parents: [...(parents.get(key) ?? [])].sort(byName),
    })),
  }
}

/** Whether a package is its parent's own, by the name they share: `@x/y-linux` is `x`'s and `@x/z`'s. */
function belongs(name: string, parent: string): boolean {
  const scope = (one: string) => (one.startsWith('@') ? one.slice(0, one.indexOf('/')) : null)
  const own = scope(name)
  if (own !== null) return own === `@${parent}` || own === scope(parent)
  return name.startsWith(`${parent}-`)
}

function familiesOf(made: readonly Made[], input: PageInput): Family[] {
  const here = new Map(input.installed.map((one) => [one.name, one]))
  const groups = new Map<string, { of: string; alone: boolean; version: string; names: string[] }>()
  for (const one of made) {
    const parent = one.parents.find((name) => belongs(one.name, name))
    const of = parent ?? one.name
    const key = `${of} ${one.version}`
    const group = groups.get(key)
    if (group) group.names.push(one.name)
    else groups.set(key, { of, alone: !parent, version: one.version, names: [one.name] })
  }
  return [...groups.values()].map((group) => {
    const kept = input.kept.get(group.of) ?? null
    const parent = group.alone ? undefined : here.get(group.of)
    const says = kept?.declares ?? parent
    if (says === undefined)
      throw new Error(
        `${group.of} is made for one kind of machine and belongs to no package here by its name, ` +
          'so nothing on another machine can say its licence. Keep its text in scripts/licences.',
      )
    // What asks for it decides whether Tade needs it to run: the same on every machine.
    const askers = group.alone
      ? made.find((one) => one.name === group.of)?.parents.map((name) => here.get(name))
      : [parent]
    const family: Family = {
      of: group.of,
      alone: group.alone,
      version: group.version,
      names: group.names.sort(byName),
      license: says.license,
      author: says.author,
      homepage: says.homepage,
      dev: (askers ?? []).every((one) => one?.dev !== false),
      // The one version they are of, whatever else of the package is installed.
      shipped: (parent?.shipped ?? []).filter((one) => one.version === group.version),
      kept,
    }
    for (const name of family.names) held(family, here.get(name))
    return family
  })
}

/** What this machine has of a family, held to what is written for all of it. */
function held(family: Family, one: Installed | undefined): void {
  if (one === undefined) return
  if (one.license !== family.license)
    throw new Error(
      `${one.name} declares ${one.license}, and the page would say ${family.license}, ` +
        `which is what ${family.of} declares.`,
    )
  const given = family.kept === null ? family.shipped.map((each) => each.text) : [family.kept.text]
  const other = one.shipped.find((each) => !given.includes(each.text))
  if (other !== undefined)
    throw new Error(
      `${one.name} ships another text in ${other.file} than the page would give it. ` +
        `Keep the one it ships in scripts/licences, for ${family.of}.`,
    )
  // Shipping none is not shipping another: the package it belongs to has it.
  if (family.kept !== null && one.shipped.length === 0)
    throw new Error(
      `${one.name} ships no licence text, and one is kept for it in scripts/licences, for ${family.of}.`,
    )
}

/** The list and the texts, the same on every machine that has installed this lockfile. */
export function pageOf(input: PageInput): Page {
  const { everywhere, made } = packagesIn(input.lock)
  const makes = new Set(made.map((one) => one.name))
  const common = input.installed.filter((one) => !makes.has(one.name))

  const has = new Set(common.flatMap((one) => one.versions.map((v) => `${one.name}@${v}`)))
  const missing = [...everywhere].filter((key) => !has.has(key))
  const extra = [...has].filter((key) => !everywhere.has(key))
  if (missing.length > 0 || extra.length > 0)
    throw new Error(
      'what is installed here is not what pnpm-lock.yaml says, so packages would be left out: ' +
        `${[...missing, ...extra].join(', ')}. Run pnpm install.`,
    )

  const families = familiesOf(made, input)
  const counts = new Map<string, number>()
  const add = (license: string, n: number) => counts.set(license, (counts.get(license) ?? 0) + n)
  for (const one of common) add(one.license, 1)
  for (const one of families) add(one.license, one.names.length)

  const rows = [
    ...common.map((one) => ({ name: one.name, after: 0, ...entryOf(one) })),
    ...families.map((one) => ({ name: one.of, after: 1, ...familyOf(one) })),
  ].sort((a, b) => byName(a.name, b.name) || a.after - b.after)

  const count = common.length + made.length
  return {
    count,
    table: [
      `${count} packages are installed to develop Tade, and every one of them is listed here.`,
      `${made.length} of them are made for one kind of machine, and a machine installs its own only.`,
      'Each of those is named under the package it belongs to, with its licence text, so that this',
      'page is the same on every machine that writes it.',
      '',
      'What `tade-sh` installs is a subset: the *dev* marker is pnpm’s own production/development',
      'split, which reads wider than what ships, because a package carrying a conformance suite',
      'declares `vitest` as a dependency (R4) and its whole tree then counts as production. So this',
      'credits more than Tade distributes, never less. Their licences:',
      [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || byName(a[0], b[0]))
        .map(([license, n]) => `${n} ${license}`)
        .join(', '),
      '',
      '| Package | Version | Licence | Author |',
      '|---|---|---|---|',
      ...rows.map((one) => one.row),
    ],
    texts: rows.flatMap((one) => one.text),
  }
}

const linked = (name: string, home: string) => (home === '' ? name : `[${name}](${home})`)
const cell = (text: string) => text.replace(/\|/g, '\\|')
const fenced = (text: string) => ['```', text.replace(/```/g, "'''"), '```', '']

/** The versions that ship no licence file, said. */
function bare(shipped: readonly Shipped[], versions: readonly string[]): string[] {
  const none = versions.filter(
    (version) => !shipped.some((one) => one.kind === 'licence' && one.version === version),
  )
  if (none.length === 0) return []
  const who = none.length === versions.length ? 'The package' : `Version ${none.join(', ')}`
  return [`${who} ships no licence file; its package.json declares the licence above.`, '']
}

/**
 * Every text, once, the licences first. Which file it is and which version's is
 * said wherever there is more than one to tell apart.
 */
function textsOf(shipped: readonly Shipped[], versions: readonly string[]): string[] {
  const place = (one: Shipped) => (one.kind === 'licence' ? 0 : 1)
  const sorted = [...shipped].sort(
    (a, b) => place(a) - place(b) || byVersion(a.version, b.version) || byName(a.file, b.file),
  )
  const texts = new Map<string, Shipped[]>()
  for (const one of sorted) texts.set(one.text, [...(texts.get(one.text) ?? []), one])
  return [...texts].flatMap(([text, from]) => {
    const plain = texts.size === 1 && from.every((one) => one.kind === 'licence')
    return [...(plain ? [] : [`${fromSaid(from, versions)}:`, '']), ...fenced(text)]
  })
}

/** The files a text is in: each name once, with its versions where the package has several. */
function fromSaid(from: readonly Shipped[], versions: readonly string[]): string {
  const files = [...new Set(from.map((one) => one.file))]
  return files
    .map((file) => {
      const whose = [...new Set(from.filter((one) => one.file === file).map((one) => one.version))]
      return versions.length === 1 ? `\`${file}\`` : `\`${file}\` of ${whose.join(' and ')}`
    })
    .join(', ')
}

/** A package every machine installs. */
function entryOf(one: Installed): { row: string; text: string[] } {
  const sorted = [...one.versions].sort(byVersion)
  const versions = sorted.join(', ')
  return {
    row: `| ${linked(one.name, one.homepage)}${one.dev ? ' *dev*' : ''} | ${versions} | ${one.license} | ${cell(one.author)} |`,
    text: [
      `### ${one.name} ${versions}`,
      '',
      `Licence: ${one.license}`,
      '',
      ...bare(one.shipped, sorted),
      ...textsOf(one.shipped, sorted),
    ],
  }
}

/** The packages made for one kind of machine each. */
function familyOf(one: Family): { row: string; text: string[] } {
  const many = `${one.names.length} packages, each for one kind of machine`
  const title = one.alone ? one.of : `${one.of}, ${many}`
  return {
    row: `| ${linked(title, one.homepage)}${one.dev ? ' *dev*' : ''} | ${one.version} | ${one.license} | ${cell(one.author)} |`,
    text: [
      `### ${title} ${one.version}`,
      '',
      `Licence: ${one.license}`,
      '',
      ...(one.alone
        ? ['It is made for one kind of machine, and only that kind installs it.', '']
        : [...one.names.map((name) => `- ${name}`), '']),
      ...whose(one),
      ...(one.kept === null ? textsOf(one.shipped, [one.version]) : fenced(one.kept.text)),
    ],
  }
}

/** Where a family's text is from, said above it. */
function whose(one: Family): string[] {
  if (one.kept !== null)
    return [
      `A machine that does not install ${one.alone ? 'it' : 'one of them'} cannot read its licence text. The text below is a copy`,
      `kept in Tade, taken from ${one.kept.from.join(' and ')}. ${one.kept.why}`,
      '',
    ]
  if (!one.shipped.some((each) => each.kind === 'licence'))
    return [
      `No licence file is shipped by ${one.of}, which they belong to. Its package.json declares the`,
      'licence above.',
      '',
    ]
  return [
    'A machine installs only its own, so the others’ files cannot be read there. The licence above and',
    `every text below are those of ${one.of}, the package they belong to.`,
    '',
  ]
}
