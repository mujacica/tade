import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Installed, type Kept, kindOf, pageOf, type Shipped } from './notices-page.ts'
import { NOTICES, stampFor } from './notices-stamp.ts'
import { NODE_VERSION, UNUSED } from './release/bundle.ts'
import { GIT_VERSION, RIPGREP_VERSION } from './release/windows.ts'

// Writes THIRD_PARTY_NOTICES.md: every package Tade installs, with its licence
// and the licence text it ships, then the programs, services and data Tade
// uses without installing them. Run it after changing dependencies:
//
//   pnpm notices
//
// This reads the machine: what pnpm has installed, and the licence texts in it.
// `notices-page.ts` makes the list, the same one on every machine. The page is
// stamped with what it was generated from, so a test can say when somebody
// changed a dependency and did not run this. `notices-stamp.ts` says what that
// holds and what it does not.

interface Licensed {
  name: string
  versions: string[]
  paths: string[]
  license: string
  author?: string
  homepage?: string
}

const root = new URL('..', import.meta.url).pathname

function listed(prodOnly: boolean): Licensed[] {
  // Every workspace package's, not only the root's: pnpm 12 lists the root's
  // alone unless asked, which left pi's packages — the ones Tade ships — out.
  const out = execFileSync(
    'pnpm',
    ['licenses', 'list', '--json', '--recursive', ...(prodOnly ? ['--prod'] : [])],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  return Object.values(JSON.parse(out) as Record<string, Licensed[]>).flat()
}

/** A text as it is written, whatever ends its lines. */
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim()

/** Every file under a folder, named from it. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((one) =>
    one.isDirectory()
      ? filesUnder(join(dir, one.name)).map((file) => `${one.name}/${file}`)
      : [one.name],
  )
}

/** Every licence and notice a package ships, of each version of it here. */
function shippedBy(paths: readonly string[]): Shipped[] {
  return paths.flatMap((dir) => {
    const { version } = JSON.parse(read(join(dir, 'package.json'))) as { version: string }
    return readdirSync(dir, { withFileTypes: true }).flatMap((one) => {
      const kind = kindOf(one.name)
      if (kind === null) return []
      const files = one.isDirectory()
        ? filesUnder(join(dir, one.name)).map((file) => `${one.name}/${file}`)
        : [one.name]
      return files
        .map((file) => ({ version, file, kind, text: read(join(dir, file)) }))
        .filter((each) => each.text !== '')
    })
  })
}

/** The optional dependencies a package declares, as its installed manifest says. */
function optionalOf(one: Licensed): string[] {
  for (const dir of one.paths) {
    try {
      const read = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        optionalDependencies?: Record<string, string>
      }
      return Object.keys(read.optionalDependencies ?? {})
    } catch {
      // Not this copy: the next, or none.
    }
  }
  return []
}

// Everything, then which of it Tade needs to run rather than only to be developed.
// `--prod` leaves out every optional dependency, even one a production package
// cannot run without — `@lydell/node-pty`'s binary is this platform's optional
// package — so those are counted as running with whatever declares them.
const prod = listed(true)
/**
 * In the Mac app's folder (`scripts/release/bundle.ts`) and in no list pnpm makes of what runs:
 * chord asks for esbuild as an optional peer, and it is installed where something already has it.
 */
const IN_THE_APP = ['esbuild', 'has-flag', 'supports-color']
const running = new Set([
  ...prod.map((one) => one.name),
  ...prod.flatMap(optionalOf),
  ...IN_THE_APP,
  ...listed(false)
    .map((one) => one.name)
    .filter((name) => name.startsWith('@esbuild/')),
])
const packages = new Map<string, Licensed>()
for (const one of listed(false)) {
  const known = packages.get(one.name)
  if (known) {
    known.versions = [...new Set([...known.versions, ...one.versions])]
    known.paths = [...known.paths, ...one.paths]
  } else packages.set(one.name, { ...one })
}

const installed: Installed[] = [...packages.values()].map((one) => ({
  name: one.name,
  versions: one.versions,
  license: one.license,
  author: one.author ?? '',
  homepage: one.homepage ?? '',
  shipped: shippedBy(one.paths),
  dev: !running.has(one.name),
}))

const licence = (file: string) => readFileSync(join(root, 'scripts/licences', file), 'utf8').trim()

/** The texts kept here, because the package a family belongs to does not ship them. */
const KEPT = new Map<string, Kept>([
  [
    '@lydell/node-pty',
    {
      text: licence('node-pty-platforms.txt'),
      from: [
        '@lydell/node-pty-darwin-arm64@1.2.0-beta.18',
        '@lydell/node-pty-linux-x64@1.2.0-beta.18',
      ],
      why: 'The text @lydell/node-pty ships leaves out people this one names.',
    },
  ],
  [
    'fsevents',
    {
      text: licence('fsevents.txt'),
      from: ['fsevents@2.3.3'],
      why: 'It belongs to no other package listed here.',
      declares: {
        license: 'MIT',
        author: '',
        homepage: 'https://github.com/fsevents/fsevents',
      },
    },
  ],
])

const page = pageOf({
  lock: readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'),
  installed,
  kept: KEPT,
})

/** The typefaces in `packages/web/src/assets/next/fonts`, each with its licence in `scripts/licences`. */
const TYPE = [
  {
    name: 'Schibsted Grotesk',
    home: 'https://github.com/schibsted/schibsted-grotesk',
    use: 'words',
    file: 'schibsted-grotesk.txt',
  },
  {
    name: 'IBM Plex Mono',
    home: 'https://github.com/IBM/plex',
    use: 'commands and code',
    file: 'ibm-plex-mono.txt',
  },
  {
    name: 'JetBrains Mono',
    home: 'https://github.com/JetBrains/JetBrainsMono',
    use: 'the README’s pictures of the window, Ghostty’s default face, carried in each picture',
    file: 'jetbrains-mono.txt',
    licence: 'OFL-1.1',
  },
  {
    name: 'DejaVu Sans Mono',
    home: 'https://github.com/dejavu-fonts/dejavu-fonts',
    use: 'the symbols JetBrains Mono has none of, in the same pictures',
    file: 'dejavu-fonts.txt',
    licence: 'Bitstream Vera and Arev, with DejaVu’s changes in the public domain',
  },
]

/** A typeface's licence: the SIL Open Font License unless it says otherwise. */
const licenceOf = (one: { licence?: string }) => one.licence ?? 'OFL-1.1'

const lines: string[] = [
  '# Third-party notices',
  '',
  'Tade is MIT licensed (see [LICENSE](LICENSE)). It is built on, runs, and talks to the work of',
  'many other people, listed here with their licences.',
  '',
  stampFor(root),
  '',
  '## Programs Tade runs',
  '',
  'Tade starts these as separate programs when they are installed, and ships none of them itself —',
  'with two exceptions. The Windows app has Git in it, below. pi is also a dependency: the published `tade-sh` declares',
  '`@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`, so installing Tade installs pi',
  'with it. Its packages are in the Packages table below, with their licence and author.',
  '',
  '| Program | Used for | Licence |',
  '|---|---|---|',
  '| [pi](https://github.com/earendil-works/pi) (`@earendil-works/pi-coding-agent`) | an agent harness, and the one the orchestrator runs in | MIT |',
  "| [Claude Code](https://code.claude.com) (`claude`) | the sign-in a Claude model borrows, run unmodified with your own account | Anthropic's [Commercial](https://www.anthropic.com/legal/commercial-terms) or [Consumer](https://www.anthropic.com/legal/consumer-terms) Terms, as your plan says |",
  "| [Codex](https://developers.openai.com/codex) (`codex`) | signing a Tade Server in to your ChatGPT plan, run unmodified with your own account | OpenAI's [Services Agreement](https://openai.com/policies/services-agreement/) or [Terms of Use](https://openai.com/policies/terms-of-use/), as your plan says |",
  '| [git](https://git-scm.com) | worktrees, branches, status, search | GPL-2.0 |',
  '| [GitHub CLI](https://cli.github.com) (`gh`) | the credential Tade reads reviews and checks with, per account and host | MIT |',
  '| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | local speech to text | MIT |',
  '| [Whisper models](https://github.com/openai/whisper) (ggml conversions) | the model whisper.cpp listens with | MIT |',
  '| [FFmpeg](https://ffmpeg.org) | recording from the microphone, and writing films | LGPL-2.1-or-later (GPL builds: GPL-2.0-or-later) |',
  '| [HyperFrames](https://github.com/heygen-com/hyperframes) 0.10.85 | drawing a film’s pages, in the video extension; fetched by your own press, with the npm packages it needs | Apache-2.0 |',
  '| [GSAP](https://gsap.com) 3.15.0 | what moves in a film; fetched the same way | [its own no-charge licence](https://gsap.com/standard-license) |',
  '| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) with [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) 0.7.0 and [ONNX Runtime](https://onnxruntime.ai) | a film’s voice, on your machine; fetched the same way | Apache-2.0; MIT; MIT |',
  '| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) and [phonemizer](https://github.com/bootphon/phonemizer) | how that voice reads a word; fetched the same way, and run as a program of its own | GPL-3.0 |',
  '| macOS `say`, `afplay`, `osascript`, `open` | speech, earcons, the clipboard, opening links | Apple system software |',
  '| [wl-clipboard](https://github.com/bugaevc/wl-clipboard), [xclip](https://github.com/astrand/xclip) | reading a pasted screenshot on Linux | GPL-3.0, GPL-2.0-or-later |',
  '| [sentry-cli](https://github.com/getsentry/sentry-cli) and the [Sentry CLI](https://github.com/getsentry/cli) | Tade reads the credentials they store, never their code | see their repositories |',
  '| Your editor (VS Code, Cursor, Zed, …) | opening a file at a line | see each editor |',
  '',
  '## Services and data',
  '',
  '| Service | Used for | Terms |',
  '|---|---|---|',
  '| [OSV.dev](https://osv.dev) | known vulnerabilities, in the dependencies extension | data under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/); vulnerability data © the OSV contributors and the databases it aggregates |',
  '| [npm registry](https://www.npmjs.com), [PyPI](https://pypi.org), [crates.io](https://crates.io), [Go module proxy](https://proxy.golang.org) | newest releases, in the dependencies extension | each registry’s terms of use |',
  '| [GitHub](https://github.com) API (REST and GraphQL) | reviews, their checks and their conversations, in the reviews extension, with your own credential | [GitHub’s terms](https://docs.github.com/site-policy/github-terms/github-terms-of-service) |',
  '| [Sentry](https://sentry.io) API | issues, events, traces, logs and metrics, in the Sentry extension | [Sentry’s terms](https://sentry.io/terms/) |',
  '| [TypeSafe](https://typesafe.ai) API (Jev) | judging diffs, logs, requests, plans and queues, in the Jev extension, with your own key | [TypeSafe’s terms](https://typesafe.ai) |',
  '| Model providers (Anthropic, OpenAI, OpenRouter, …) | through pi, with your own credentials | each provider’s terms |',
  '',
  'The Sentry extension’s use of the API follows what Sentry’s own',
  '[sentry-mcp](https://github.com/getsentry/sentry-mcp) and [CLI](https://github.com/getsentry/cli) do;',
  'they were read as a reference, and no code was copied from them.',
  '',
  '## Borrowed work',
  '',
  '| Work | Used for | Licence |',
  '|---|---|---|',
  '| [Junior](https://github.com/getsentry/junior) at `f6836eb` | Cloudflare, Sentry and Linear skill know-how in `@tade/extension-mcp-skills`, rewritten for Tade’s brokered tools | Apache-2.0 |',
  '| [Junior](https://github.com/getsentry/junior) at `2d8b701` | making a demo film, in the `make-a-film` skill of `@tade/extension-video`, rewritten for Tade’s own tools | Apache-2.0 |',
  '',
  'Every borrowed Markdown file carries its Apache-2.0 header, a line saying it was changed for',
  'Tade, and the Junior path it came from. Junior’s code was read at the pinned commit and never run.',
  '',
  '## Code carried here',
  '',
  'In this repository as its makers publish it, with its licence beside it, and served by Tade itself.',
  '',
  '| Work | Used for | Licence |',
  '|---|---|---|',
  '| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist` 6.5.438) in `packages/web/vendor/pdfjs` | drawing a PDF on the Desk, fetched when one is opened | Apache-2.0 |',
  '',
  '## In the Mac app',
  '',
  'The Mac app has a Tade of its own inside it, made by `scripts/release/bundle.ts`: the packages',
  'below that Tade needs to run, and the Node they run on. Left out of it, with what they bring:',
  `${UNUSED.map((one) => `\`${one}\``).join(', ')}.`,
  '',
  '| Work | Used for | Licence |',
  '|---|---|---|',
  `| [Node.js](https://nodejs.org) ${NODE_VERSION}, as its makers publish it | running Tade | MIT, and those of what is built into it |`,
  '',
  '## In the Windows app',
  '',
  'The Windows app has the same inside it, and these for a machine with none. The texts of their',
  'licences are in its `licenses` folder and in `scripts/licences`; for Git and everything that comes',
  'with it, so is where its source code is: published beside the app, in the same release.',
  '',
  '| Work | Used for | Licence |',
  '|---|---|---|',
  `| [Git for Windows](https://gitforwindows.org) ${GIT_VERSION}, with Git Bash, less what Tade leaves out | Git, and the shell an agent’s commands run in | GPL-2.0, and those of the packages in it (\`git-for-windows.txt\`) |`,
  `| [ripgrep](https://github.com/BurntSushi/ripgrep) ${RIPGREP_VERSION}, as its makers publish it | searching | MIT, and those of what is built into it (\`ripgrep.txt\`) |`,
  '| ConPTY, of [Windows Terminal](https://github.com/microsoft/terminal), in node-pty | terminals | MIT, and those in its notice (`windows-terminal.txt`) |',
  '',
  '## In the Windows program',
  '',
  'Tade’s own program for Windows (`native/windows`) is built on GitHub with these in it. Microsoft’s',
  'C runtime goes in under the Visual Studio licence, which lets a program built with it carry it.',
  '',
  '| Work | Used for | Licence |',
  '|---|---|---|',
  '| [windows-sys and windows-link](https://github.com/microsoft/windows-rs) 0.101.0 | what Windows’ own functions are called | MIT OR Apache-2.0 |',
  '| [The Rust Standard Library](https://github.com/rust-lang/rust) 1.101.0 | what every Rust program is built on | MIT OR Apache-2.0, with parts under Unicode-3.0 and Apache-2.0 WITH LLVM-exception |',
  '| Microsoft C runtime | starting the program | [Visual Studio licence terms](https://visualstudio.microsoft.com/license-terms/) |',
  '',
  '## Type',
  '',
  'Drawn by the Desk, the page at `/next`, and served by Tade itself so nothing is loaded from',
  'anywhere else — and, cut to the glyphs each one draws, inside the README’s pictures',
  '(`packages/app/scripts/fonts.ts`). Their licence texts are at the end.',
  '',
  '| Typeface | Used for | Licence |',
  '|---|---|---|',
  ...TYPE.map((one) => `| [${one.name}](${one.home}) | ${one.use} | ${licenceOf(one)} |`),
  '',
  '## Packages',
  '',
  ...page.table,
  '',
  '## Licence texts',
  '',
  'As each package ships it, but where it says otherwise.',
  '',
  ...page.texts,
]

for (const one of TYPE) {
  lines.push(
    `### ${one.name}`,
    '',
    `Licence: ${licenceOf(one)}`,
    '',
    '```',
    licence(one.file),
    '```',
    '',
  )
}

lines.push(
  '### Junior',
  '',
  'Licence: Apache-2.0',
  '',
  'Source: https://github.com/getsentry/junior at `f6836eb` and `2d8b701`',
  '',
  '```',
  licence('junior-apache-2.0.txt'),
  '```',
  '',
)

lines.push(
  '### PDF.js',
  '',
  'Licence: Apache-2.0',
  '',
  'Source: https://github.com/mozilla/pdf.js, as `pdfjs-dist` 6.5.438',
  '',
  '```',
  read(join(root, 'packages/web/vendor/pdfjs/LICENSE')),
  '```',
  '',
)

lines.push(
  '### Node.js',
  '',
  'Licence: MIT, and those of what is built into it',
  '',
  `Source: https://github.com/nodejs/node, as v${NODE_VERSION}`,
  '',
  '````',
  licence('node.txt'),
  '````',
  '',
)

lines.push(
  '### The Windows program',
  '',
  'Licence: those of what is built into it',
  '',
  '```',
  licence('windows-helper.txt'),
  '```',
  '',
)

writeFileSync(join(root, NOTICES), `${lines.join('\n')}\n`)
console.log(`${NOTICES}: ${page.count} packages`)
