import { globRegExp } from '@tade/extension-impeccable'

// Which of a run's shots the checker is handed: the screens the changed files
// draw, first, and never more than a handful.
//
// The one real run (`tade/away-rail-selected-tile-padding`) was handed all 40
// of the harness's light shots, phone first; the checker chose its own, judged
// the selected Inbox tile, and never opened the shot where the selected machine
// tile's ring sat on the divider — the complaint Amir made two days later. The
// one-week test's contender that caught it was handed three. So a run hands
// over at most `MOST`, and which ones is said, in the prompt and the verdict.
//
// What a screen draws is asked two ways, in this order, and never guessed:
//
// - **The project's map** (`extensions.done-gate.screens`, `<project>:<glob>=
//   screen+screen`), else Tade's own (`TADE_SCREENS`) where the project is
//   Tade. `*` is every screen.
// - **What each screen loaded**, where the harness says (`loads.json` beside
//   the shots: each shot's file, its screen and the repository files it
//   loaded). Tade's harness writes it (`browser-desk.ts`).
//
// A file every screen loads (`frame.css`) is drawn on every screen: then the
// shots are the first screens in the harness's own order, capped, and the
// report says that is what they are. Pure: names in, a choice and a sentence out.

/** The most shots a checker is handed. */
export const MOST = 8

/** One shot, as the harness wrote it down beside the picture. */
export interface Loaded {
  file: string
  /** The harness's name for the screen (`machine`), shared by its sizes and themes. */
  look: string
  /** Repository-relative paths of what the screen loaded: stylesheets, modules, the page. */
  loads: string[]
}

/**
 * Tade's own map, used where the project is Tade and its settings name none:
 * the Away modules only one screen loads, so a change to one is looked at
 * there. Everything every screen draws — the frame, the rail — is `*`.
 */
export const TADE_SCREENS: Readonly<Record<string, readonly string[]>> = {
  'packages/web/src/assets/next/{frame,desk,rail,pane}.css': ['*'],
  'packages/web/src/assets/next/{boot,rail,place,screens}.js': ['*'],
  'packages/web/src/assets/next/index.html': ['*'],
  // A gate's own look: its message in the agent it checks, and its words on that agent's row.
  'packages/web/src/assets/next/{gate-look.js,agent-head.css,agent-row.js,side.css}': [
    'gate-going',
    'gate-clear',
    'gate-red',
    'gate-list-narrow',
  ],
  'packages/web/src/assets/next/machine-*.js': ['machine', 'machine-agent'],
  'packages/web/src/assets/next/{project-screen,queue-part,tree-*}.js': [
    'one-project',
    'queue-open',
    'one-paused',
  ],
  'packages/web/src/assets/next/{settings-*.js,settings.css}': ['settings'],
  'packages/web/src/assets/next/{findable,agent-find}.js': ['find'],
  'packages/web/src/assets/next/question-sheet.js': ['question'],
  // A decision pressed in the Inbox, before and after, and Settings after it
  // (`packages/web/scripts/browser-desk-inbox-sets.ts`), ahead of the lists themselves.
  'packages/web/src/assets/next/inbox*': [
    'inbox-sets-question-before',
    'inbox-sets-question-after',
    'inbox-sets-always-before',
    'inbox-sets-always-after',
    'inbox-sets-filter',
    'you',
    'filtered',
    'inbox-quiet',
  ],
  // A Tade Server's linking (`packages/server/scripts/browser-desk-linking.ts`): the link page,
  // You › Accounts, taking an invitation up, and the Slack cards and App Home Tade sends.
  'packages/server/src/desk/link-account.js': [
    'linking-slack-card',
    'linking-page-slack',
    'linking-page-github',
    'linking-linked-slack',
  ],
  'packages/server/src/desk/people-view.js': ['linking-you-accounts', 'linking-join'],
  'packages/server/src/{surfaces,connect,link-*,people,team}.ts': [
    'linking-slack-linked-by-address',
    'linking-slack-card',
    'linking-slack-card-access',
    'linking-slack-home',
    'linking-page-slack',
  ],
  'packages/integrations/slack/src/*.ts': ['linking-slack-card', 'linking-slack-home'],
}

/**
 * The project's map out of the settings: `<project>:<glob>` keys, each to the
 * screens it draws. Null where the settings name none for this project.
 */
export function screensSaid(
  settings: Readonly<Record<string, unknown>>,
  project: string,
): Record<string, string[]> | null {
  const said = settings.screens
  if (!said || typeof said !== 'object') return null
  const out: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(said as Record<string, unknown>)) {
    if (!key.startsWith(`${project}:`)) continue
    const glob = key.slice(project.length + 1).trim()
    const names = (Array.isArray(value) ? value : [value])
      .map(String)
      .flatMap((one) => one.split('+'))
      .map((one) => one.trim())
      .filter(Boolean)
    if (glob !== '' && names.length > 0) out[glob] = names
  }
  return Object.keys(out).length > 0 ? out : null
}

/** What the harness wrote beside its shots, or null where it wrote nothing this reads. */
export function loadsIn(text: string): Loaded[] | null {
  let read: unknown
  try {
    read = JSON.parse(text)
  } catch (err) {
    // Not JSON is a list this cannot read, which `shoot` says; anything else throws.
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (!Array.isArray(read)) return null
  const out: Loaded[] = []
  for (const one of read) {
    const { file, look, loads } = (one ?? {}) as Record<string, unknown>
    if (typeof file !== 'string' || typeof look !== 'string' || !Array.isArray(loads)) return null
    out.push({ file, look, loads: loads.filter((path) => typeof path === 'string') })
  }
  return out
}

/** The size a shot is for, out of its file name. */
export function sizeOf(file: string): 'phone' | 'desk' | 'other' {
  if (/(^|[-_])(phone|mobile|390)([-_.]|$)/i.test(file)) return 'phone'
  if (/(^|[-_])(desk|desktop|1440)([-_.]|$)/i.test(file)) return 'desk'
  return 'other'
}

/** A shot's screen, where the harness did not say: its name without the theme and the size. */
export function lookOf(file: string): string {
  return file
    .replace(/\.png$/i, '')
    .replace(/-(light|dark)$/i, '')
    .replace(/-(phone|mobile|390|desk|desktop|1440)$/i, '')
}

/** What was handed over, and why those, in a sentence a person reads. */
export interface Picked {
  shots: { file: string; size: 'phone' | 'desk' | 'other' }[]
  said: string
  /**
   * The shots of the screens the changed files draw, where every one of them
   * was placed on some and none on all; null where that is not known.
   */
  own: string[] | null
}

/** How one changed file was placed on screens. */
type Placed =
  | { file: string; how: 'map' | 'loads'; looks: string[] }
  | { file: string; how: 'every' }
  | { file: string; how: 'none' }

/**
 * The shots to hand over: the light ones where a harness drew both themes,
 * the matched screens first, each screen's phone then desk, at most `most`.
 */
export function picked(
  files: readonly string[],
  opts: {
    changed?: readonly string[]
    screens?: Readonly<Record<string, readonly string[]>> | null
    loads?: readonly Loaded[] | null
    most?: number
  } = {},
): Picked {
  const most = opts.most ?? MOST
  const png = files.filter((file) => /\.png$/i.test(file))
  const light = png.filter((file) => !/-dark\.png$/i.test(file))
  const pool = new Set(light.length > 0 ? light : png)
  const loads = (opts.loads ?? []).filter((one) => pool.has(one.file))
  const lookFor = new Map(loads.map((one) => [one.file, one.look]))
  // The harness's own order where it wrote one down, else by name.
  const ordered = [
    ...loads.map((one) => one.file),
    ...[...pool].filter((file) => !lookFor.has(file)).sort(),
  ]
  const looks: string[] = []
  const byLook = new Map<string, string[]>()
  for (const file of ordered) {
    const look = lookFor.get(file) ?? lookOf(file)
    if (!byLook.has(look)) {
      byLook.set(look, [])
      looks.push(look)
    }
    byLook.get(look)?.push(file)
  }
  const rank = { phone: 0, desk: 1, other: 2 }
  for (const list of byLook.values()) list.sort((a, b) => rank[sizeOf(a)] - rank[sizeOf(b)])

  const placed = (opts.changed ?? []).map((file): Placed => {
    const named = Object.entries(opts.screens ?? {})
      .filter(([glob]) => globRegExp(glob).test(file))
      .flatMap(([, names]) => names)
    if (named.includes('*')) return { file, how: 'every' }
    const known = named.filter((name) => byLook.has(name))
    if (known.length > 0) return { file, how: 'map', looks: known }
    if (loads.length > 0) {
      const hits = loads.filter((one) => one.loads.includes(file))
      if (hits.length > 1 && hits.length === loads.length) return { file, how: 'every' }
      if (hits.length > 0)
        return { file, how: 'loads', looks: [...new Set(hits.map((one) => one.look))] }
    }
    return { file, how: 'none' }
  })
  const matched = new Set(placed.flatMap((one) => ('looks' in one ? one.looks : [])))
  // What a map names was chosen for the file; what merely loaded it may be every other screen.
  const named = new Set(placed.flatMap((one) => (one.how === 'map' ? one.looks : [])))
  const order = [
    ...looks.filter((look) => named.has(look)),
    ...looks.filter((look) => matched.has(look) && !named.has(look)),
    ...looks.filter((look) => !matched.has(look)),
  ]
  const all = order.flatMap((look) => byLook.get(look) ?? [])
  const shots = all.slice(0, most).map((file) => ({ file, size: sizeOf(file) }))

  const words = placed.map((one) => {
    if (one.how === 'map')
      return `${one.file} is drawn on ${one.looks.join(', ')} (the project's map)`
    if (one.how === 'loads') return `${one.file} is loaded by ${one.looks.join(', ')}`
    if (one.how === 'every') return `${one.file} is drawn on every screen`
    return `no screen is known to draw ${one.file}`
  })
  const rest =
    matched.size > 0
      ? 'those screens first, then the others in the harness’s order'
      : `no file was placed on one screen, so these are the first screens in the ${loads.length > 0 ? 'harness’s order' : 'order of their names'}`
  const said = `${words.length > 0 ? `${words.join('; ')}: ` : ''}${rest}; ${shots.length} of ${all.length} shots handed over.`
  const placedAll = placed.length > 0 && placed.every((one) => 'looks' in one)
  const own = placedAll ? [...matched].flatMap((look) => byLook.get(look) ?? []) : null
  return { shots, said, own }
}
