---
name: cut-a-release
description: Publish Tade to npm as `tade-sh` — how sixty workspace packages become one, why the types come off at publish, what a user's install runs, and the changelog, version, tag and workflow that do the rest. Use when somebody asks for a release, a version bump or a publish, and read it before changing anything under `scripts/release/`, the curl installer, either of the tarball's two install scripts, or how a package declares its `exports`.
---

# Cutting a release

Tade goes out as **one** npm package, `tade-sh`, installing the command `tade`. Everything under
`packages/` ships inside it and nothing else is published. There is no build step here and the
release does not add one: the types come off at publish and the repository still runs `.ts`.

| Path | What |
|---|---|
| `scripts/release/repo.ts` | `ROOT`, `PUBLISHED` (`tade-sh`), `COMMAND` (`tade`), `manifests`, `rootManifest`, `repoUrl`, `git`; `LIVE`, `LIVE_RUN`, `liveTrouble`; `CLOUD`, `CLOUD_SKIPPED`, `CLOUD_RUN`, `cloudTrouble` |
| `scripts/release/stage.ts` | `stage`, `rewrite`, `exportsFor`, and the private `check`, `depsFor`, `manifestFor`; `NOT_SHIPPED`, `AT_ROOT`, `DEFAULT_OUT` |
| `scripts/release/changelog.ts` | `releases`, `changelogFor`, `notesFor`, `tags`, `today`, `RELEASE_COMMIT` |
| `scripts/release/release.ts` | the command: `parse`, `refusals`, `smoke`, and the four writes |
| `scripts/release/bundle.ts` | Tade in one folder, for the Mac app: `bundle`, `PLATFORMS`, `NODE_VERSION`, `UNUSED`, `lockFor`, and `Bundle` (`bundle.json`) |
| `scripts/release/sign.ts` | that folder, or an app with it inside, signed and notarised: `sign`, `missing`, `signArgs` |
| `scripts/release/git-source.ts` | a Windows release: that folder and the source of the Git in it, both or neither: `windowsRelease`, `lacking`, `unmatched`, `WITHOUT`; its checksums in `git-source.sha256` |
| `test/git-source.test.ts` | the list, the checksums and every refusal of it |
| `test/bundle.test.ts` | what is in the folder, its licences, and how it is signed |
| `scripts/install-hooks.mjs` | `prepare`, and the one install script that does **not** ship |
| `packages/cli/src/bin.ts` | the door: `nodeTooOld` before anything is imported, then `nativeTrouble` |
| `packages/cli/src/version.ts` | `version`, `needsNode` — the root manifest, three levels up in both layouts |
| `packages/cli/src/native.ts` | `nativeTrouble`: a dependency that did not load, said in words |
| `packages/drivers/pty/src/helper.ts` | `helperAt`, `helperProblem`: node-pty's `spawn-helper`, and what to type |
| `.github/workflows/release.yml` | tag → gate → pack → smoke → publish; `workflow_dispatch` rehearses |
| `.github/workflows/ci.yml` | the gate itself, offered as `workflow_call` so the release runs *this* one |
| `scripts/cloud-test/` | the cloud install test: `CloudVm` (`vm.ts`) and its registry (`providers.ts`: `hetzner`, `scripted`), `conformance.ts`, `user-data.ts`, `drive.ts` (the owner's passkey and Setup), `run.ts` (`cloudTest`), `ssh.ts`, `main.ts` (`pnpm cloud-test`) |
| `test/cloud-test.test.ts` | the whole order of it with a cloud in memory, Hetzner's API faked, and a real Tade Server as the machine's desk |
| `test/release.test.ts` | what the staged package, the exports map, the rewrite, the changelog and the workflow must be |
| `scripts/install.sh` | the curl one-liner: `PACKAGE`, `COMMAND`, `NEEDS_NODE`, `npm_place`, `report` |
| `test/install.test.ts` | what it says before it runs, what it may never touch, that its Node floor is still `engines.node`, and that neither native module has an install script |

## The four commands

```sh
TADE_LIVE=1 pnpm vitest run packages/orchestrator/test/live.test.ts
pnpm release 0.2.0 --dry-run          # rehearse; writes nothing outside dist/
pnpm release 0.2.0                    # CHANGELOG.md, the version, a commit, a tag — all local
git push origin main --follow-tags    # the tag is what publishes
```

**The last one is a person's.** Do the first three, say what they produced, and ask — unless whoever
asked for the release already said to push it. Everything up to the tag is undoable in ten seconds;
the push starts a workflow that puts a version on npm, and **a version on npm cannot be taken back
or reused**. This is the same rule as `merge`: the machine prepares, a person lets it out.

## The live test is the first one, and `pnpm release` refuses without it

It is the only test in the repository that uses a real model, and so the only evidence that a model
can pick the right tool out of the descriptions we wrote: every other test tells a fake model which
tool to call, so all sixty descriptions could say the same thing and `pnpm check` would still be
green. The symptom when one of them is ambiguous is not a red test — it is somebody saying "start an
agent on the auth bug" and getting a status report back.

It costs money and needs credentials, so it is skipped unless `TADE_LIVE=1` asks for it, which is
how it came never to have been run at all, through three rewrites of those descriptions. So a green
run writes down which commit it went green against — `<TADE_HOME>/projects/tade/live.json`, where
everything else Tade writes about a project goes, never in the checkout — and `pnpm release` reads it
(`LIVE` and `liveTrouble`, in `repo.ts`, which the test imports so the two cannot drift): no receipt, or
a receipt naming another commit, and the release is refused with the command to run. It is a pure
function of the receipt and the commit, so the refusal itself is tested. The dry run says the same
thing instead of refusing, because a rehearsal that costs a model call is a rehearsal nobody does.

Under a minute, and about a dollar. Run it on the commit you are releasing, after the last change
rather than before it. `--no-live` is the way past a refusal: use it only when the credentials are
the problem, and say that you did.

**A failure is a defect, not a flake.** Usually it means a description that reads unambiguously to
whoever wrote it and ambiguously to a model; the fix is the description, in
`packages/orchestrator/src/tools-extension.ts`, and the golden file
(`packages/orchestrator/test/golden/tools.json`) is where that change shows up in review. Two other
things it can mean, both seen the first time it was run: a capability missing altogether, since a
model cannot choose a tool that does not exist, and a fixture emptier than a real project, which
turns a case into a question the model is right to ask instead of answering.

## One package, and what makes sixty of them resolve as one

Sixty workspace packages, every one of them `private`, ship as a single npm package. `tade`
was taken; `tade-sh` is what the account has, and the command it installs is still `tade` — the two
are `PUBLISHED` and `COMMAND` in `repo.ts`, and nothing else decides either. The one other place the
published name matters to *resolution* is `tadeRoot` in `packages/workbench/src/programs.ts`, which
recognises Tade's own tree **by the CLI under it** rather than by either name, precisely so a rename
of either cannot quietly break it. (It is also spelled out in the install advice a person reads —
`nativeTrouble`, `helperProblem`, `nodeTooOld`'s comment — which is text, not identity.)

- **The tarball keeps the shape it has here.** `packages/<name>/src/…`, the same paths, so nothing
  has to be relocated and no path in the source is written twice.
- **The root manifest declares one `exports` entry per package, generated from that package's own**
  (`exportsFor`). `@tade/mcp-core/protocol` becomes `tade-sh/mcp-core/protocol`, so a subpath a
  package adds tomorrow is answered tomorrow with nothing to remember. `./conformance` is the one
  key dropped, because its file does not ship. `'.'` is the CLI's own index.
- **`@tade/core` is rewritten to `tade-sh/core`**, which Node answers by **self-reference** against
  the nearest package scope. Nothing resolves through `node_modules`, so nothing depends on how a
  package manager chose to lay one out.
- **That is why the staged tree has no nested `package.json`.** One would become the closest package
  scope for the files beside it and every cross-package import would stop resolving. `check()`
  refuses a second manifest anywhere under the staged root for exactly this reason — and it is also
  why `version()` and `needsNode()` read the root manifest **three levels up** from
  `packages/cli/src/`: the same three in a checkout, where it is the workspace root, and in the
  tarball, where it is `tade-sh`'s own.
- **`manifests()` reads the workspace off disk**, one and two deep under `packages/`, taking only
  what names itself `@tade/…`. A package added tomorrow is in the tarball tomorrow with no list to
  update. `test/` is workspace-linked and is left out: it is the fixtures the suite builds
  repositories with, and it ships to nobody.

### What ships out of a package, and what does not

`stage()` walks `git ls-files` per package and takes only what is under **`src/`** or **`skills/`**
— the second is real and easy to forget: the extensions ship the recipes their agents read
(`packages/extensions/*/skills/`). Anything else in a package's folder is a contributor's. `test/`
is not shipped; `NOT_SHIPPED` drops `conformance.ts`, its parts `conformance-<part>.ts`
(`notShipped`) and `echo-child.js` by name wherever they appear, and `AT_ROOT` adds `README.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` and `CHANGELOG.md`.

**A file that is not tracked is not staged.** That is the commonest refusal in practice and it
reads as something else: `… names ./y.js, which is not there` on a file you are looking at. `git
add` it.

**Dependencies are folded, never listed** (`depsFor`). Every range the workspace declares, with
`@tade/…` taken out; one published package can hold one range, so two packages disagreeing about
one is a refusal that names both. It is conservative on purpose — a declared dependency nothing
appears to import may still be reached in a way no regular expression sees. **`vitest` is the only
thing dropped**, and only because the files that import it (the conformance suites) do not ship,
which is why the run prints it as `left out:` rather than dropping it silently. No `pnpm` field is
carried: pnpm reads which builds it allows from the project being installed *into*, and 12 reads no
`pnpm` field at all — which no longer matters, because nothing Tade needs has a build to allow.

## The types come off at publish, and that is not a build step

Node refuses, deliberately, to strip types from any file under a `node_modules` path — and `npm i
-g` puts the package under one. So a tarball of `.ts` would be a tarball that cannot run, with no
flag to ask otherwise. `stage.ts` runs Node's own `stripTypeScriptTypes` in **`strip` mode**, where
types become whitespace: every line of the published package is at the line it is at here, and a
stack trace a user sends back reads against this source. Nothing in the repository was rewritten to
make that work, `pnpm tade` still runs the `.ts`, and there is still no build.

**Two rewrite rules and no others** (`rewrite`):

1. a `@tade/…` specifier becomes `tade-sh/…`;
2. a relative path ending `.ts` becomes the same path ending `.js`.

The second is **not only the imports**: `new URL('./view.ts', import.meta.url)` is how a durable
agent's lane, its agent host and the orchestrator's tool server are told which file to run
(`LANE_PATH`, `TOOLS_MCP`), and those paths have to move with the files. A bare
`'extension.ts'` is left alone on purpose — that one names a file in somebody's own
`~/.tade/extensions`, which is not in the tarball and not under `node_modules`, so Node strips its
types the ordinary way.

Which is why `imported()` trusts neither the keyword nor the shape on its own: `line('from',
where.base.replace(…))` reads to a regular expression as an import, and the AppleScript that asks
the pasteboard what it is holding contains a literal `ObjC.import("AppKit")`. A release that stops
on either is a release nobody can cut.

## Choosing the version

Plain semver. `package.json` says where it is now, `git tag --list 'v*'` says what has gone out. A
prerelease (`0.2.0-rc.1`) is accepted everywhere a version is. If which number it should be is not
obvious from what changed, ask — that is a decision, not a lookup.

## The dry run is not optional

It is the only thing that proves the package works, and it is the whole release minus four writes:

- the changelog and the release notes, in `dist/`
- the staged publish directory and the tarball, `dist/tade-sh-<version>.tgz`
- **then it installs that tarball into a directory of its own and runs the `tade` inside it** —
  `--version`, `--help`, `status --json`

That last part is the point. The suite runs against this checkout, where every `@tade/…`
specifier resolves through pnpm's workspace links; it says nothing at all about whether a package a
stranger installs can find its own files. Answering `--version` at all means every one of the
packages resolved through the generated `exports` map, because the CLI builds its whole command tree
at load.

`--no-smoke` skips the install. Use it only when the network is the problem, and say that you did.

## Reading a refusal

Staging checks itself and throws a list rather than shipping. Every one of these was a way the
staged tree could be wrong on a stranger's machine, which is the one place nobody can debug it:

| it says | it means |
| --- | --- |
| `… is TypeScript` | a file escaped the strip pass — the tarball cannot contain `.ts` |
| `… is a second package.json` | it would become the closest package scope and `tade-sh/core` would stop resolving |
| `exports ./x points at …, which is not there` | a package's own `exports` names a file that does not exist |
| `bin points at …, which is not there` / `… has no shebang` | npm cannot link a bin without one |
| `… names ./y.js, which is not there` | usually a new file that **git does not track yet** — `git add` it |
| `… imports tade-sh/z, which no exports key answers` | a new subpath import with no `exports` entry behind it; add it to that package's own `exports` |
| `… is imported by a file that ships and no package depends on it` | declare it in the dependencies of the package that imports it |
| `… is declared as ^1 and ^2` | one published package can hold one range; make the workspace agree first |

`pnpm release` also refuses before it starts (`refusals`): not on `main`, uncommitted changes to
`CHANGELOG.md` or `package.json`, behind `origin/main`, a tag that already exists, or no live-test or
cloud-test receipt for this commit. Each is said in full rather than one at a time. Other uncommitted
files are said and **not** refused (`dirtyTrouble`) — agents share this checkout, so one always has
something half-done, and 0.6.0 had to be cut by hand when any change refused. A release carries the
changelog and the version and nobody else's work because the commit names its paths
(`git commit --only`) and is never `-a`; the two files it writes over are the only ones it cannot share. Being behind is best effort: a machine
with no network still gets to cut a release, it just does not get told.

## The cloud install test is the second, and refused the same way

The live test proves the descriptions; this proves the **install** (Tade Server design §10.3, §10.6):
a machine borrowed from a cloud for half an hour, the one-line install as its cloud-init — this
checkout's `server-install.sh` with `--from` the tarball `pnpm release X.Y.Z --dry-run` left in
`dist/` (or `--version X.Y.Z` for one already on npm) — then over ssh: the install exits 0, the
setup link is written, `tade server status` says the server runs and holds its node, `runsc` is
there, and a software passkey becomes the owner through the desk's own API and reads Setup with
Models still waiting. The machine is given back in a `finally`, and anything an earlier run left
lent past `LEFT_OVER_MS` is given back first. No model and no account is used on the machine, so it
costs the cloud's few cents and nothing else.

    pnpm release X.Y.Z --dry-run && HCLOUD_TOKEN=… pnpm cloud-test

A green run writes `<TADE_HOME>/projects/tade/cloud.json` naming the commit, and `pnpm release`
refuses without one for HEAD (`cloudTrouble`) — a failed run is no receipt. The way past is an act:
`--no-cloud="<why>"`, which refuses an empty reason and appends the reason, the version and the
commit to `cloud-skipped.jsonl` beside the receipt. The token is read from `HCLOUD_TOKEN` at each
call and is never in a file, an argument or a line printed. A new cloud is a `CloudVm` in
`providers.ts` that passes `cloudVmConformance`.

What it does not prove yet: a task running in a box on that machine, which needs a model route —
and a test never uses a real key or subscription.

## What the workflow does with the tag

`.github/workflows/release.yml`, in order, and each waits for the one before it:

1. **gate** — calls `.github/workflows/ci.yml`, which is format, types and the whole suite on
   ubuntu and macOS, each alone on its machine. Not a copy of the gate: the same file every pull request gets, which
   is why `ci.yml` offers `workflow_call`.
2. **pack** — checks the tag against `package.json`, writes the notes, stages and packs. No
   `pnpm install`: staging reads the workspace off disk and runs `git ls-files`, and if this job
   ever needs dependencies, something has grown a build step.
3. **smoke** — installs the tarball on both systems and runs the `tade` inside it.
4. **publish** — **waits for a person**, then `npm publish --provenance` over OIDC, then the
   GitHub release with the notes and the tarball on it. The wait is the `release` environment and
   its required reviewer: everything above it runs unattended, and the one irreversible step does
   not. Approve it in the run's own page. A rehearsal never reaches this job, so it never asks. It refuses first, by name, if the repository is private: GitHub issues no
   provenance attestation from a private source and npm fails the publish rather than dropping it,
   which would otherwise be a registry error naming none of this at the last step of a ten-minute
   run.

Run the same workflow from the Actions tab with a version instead, and it rehearses: the same gate,
the same tarball, uploaded as artifacts and **published nowhere**.

**Nothing from the event is ever written into a shell line.** A tag name and a `workflow_dispatch`
input are somebody's text, and a `run:` block with `${{ }}` in it is that text becoming the script;
through the environment it stays an argument. `test/release.test.ts` holds the whole workflow to it.

## The five ways in are all the same package

`tade-sh` on npm is the whole of what Tade publishes, and every way in installs it — or, for npx,
runs it out of npm's cache. There is nothing else to build, nothing else to version, and nothing
anywhere that can be a different Tade than npm has.

```sh
npx tade-sh                                   # run, never installed: straight into setup
npm install -g tade-sh
pnpm add -g tade-sh
bun add -g --ignore-scripts tade-sh
curl -fsSL https://tade.sh/install.sh | sh
```

**None of them needs a second command or an approval flag**, and that is the point of the package
having no install script. All three managers hold a dependency's install scripts by default now —
npm 12, pnpm 10 on, bun — and while node-pty was microsoft/node-pty that meant it was never built on
Linux and never got its `spawn-helper` bit back on macOS: the install went green and `tade` could
not open a terminal, and `npx tade-sh` on npm 12 could not be one command at all. So the pty driver's
node-pty is **`@lydell/node-pty`, pinned exact**: microsoft/node-pty's own prebuilds republished one
optional package per platform (darwin, linux, win32 × x64, arm64), with `spawn-helper` packed
executable, no install script and nothing to compile. better-sqlite3 13 already shipped its
bindings in the package with `gypfile: false`. What it covers is said where it fails
(`nativeTrouble`): macOS, and Linux with glibc 2.28 or newer (read off `pty.node`'s symbols), on x64
and arm64 — **not musl**, so not Alpine. It is a beta of a third party's republish, which is why it is
an exact version: moving it is reading the new one, then the drivers' conformance suite on macOS and
in a `node:22` container on linux arm64 and amd64, then a real `npx` on npm 12 against a packed
tarball in a throwaway cache and `HOME` — the three things that proved this one.

**bun's `--ignore-scripts` is the one flag, and it refuses rather than approves.** bun ignores
`gypfile: false` and trusts better-sqlite3 by default, so it runs `node-gyp rebuild` over the
prebuilds that are already there: slower on a Mac with a compiler, and on a machine without Python
or one — a fresh VPS — `bun add -g tade-sh` exits 1 (bun 1.3.14, Debian 12 slim, arm64 and amd64).
With the flag it installs and runs, and so the curl installer, `tade update` (`updateWith`) and
both reinstall messages pass it for bun. pnpm holds `@google/genai` and `protobufjs` and says so;
neither is anything Tade needs built. Moving either native module is also `pnpm add -g` and
`bun add -g --ignore-scripts` of the packed tarball, here and in that container, with no compiler.

### `scripts/install.sh` is the curl one-liner, and it installs from npm like everything else

It downloads no binary and builds nothing. It works out which of npm, pnpm or bun the machine has,
prints the one command it is about to run, and runs it. Four rules, held by `test/install.test.ts`:

1. **It prints the exact command before running it**, and installs nothing it did not print — `$*`
   then `"$@"`, with nothing in between. A script piped into a shell is a script nobody read, so
   the one thing it must never be is a program whose effect you have to take on trust.
2. **It never prompts.** `curl … | sh` gives the shell its stdin, so there is no terminal left to
   read an answer from and a question is a hang. Everything that would be a choice is a flag with
   a default (`--npm`/`--pnpm`/`--bun`, `--version`, `--dry-run`), and `TADE_INSTALL_WITH` and
   `TADE_INSTALL_VERSION` are the same two for somebody who cannot reach `sh -s --`.
3. **It changes nothing of the machine's but what the package manager changes.** No sudo, no shell
   profile, no PATH written behind somebody's back — where the command lands off PATH it says
   which directory and what to add. Where npm's global folder is root's (Node from nodejs.org or a
   distribution's package) and this is not root, it passes `--prefix=$HOME/.local` (`npm_place`)
   rather than an install that fails with EACCES after the whole download. The test holds it to this by pattern, because the failure is
   silent: nobody reads an installer afterwards.
4. **It stays readable.** The budget in the test is on the lines that *do* something, so
   explaining itself costs nothing, and it may go down and never up.

**It passes no approval flag** (`--allow-scripts`, `--allow-build`, `--trust`), and the test fails if
one comes back: there is no install script to approve, and a flag added to quiet a warning about
`esbuild` or `protobufjs` approves somebody else's code for nothing.

**The Node floor is written out rather than read**, because the script runs where `package.json` is
not — and `test/install.test.ts` holds `NEEDS_NODE` to `engines.node`, so the two cannot drift. A
floor that drifts turns somebody away from an install that would have worked.

**Nothing here is proof that an install works** — the test spawns `sh` and never the network. What
proves that is the release's own dry run, which installs the tarball and runs the `tade` inside it.
Check a change to this script by running it: `sh scripts/install.sh --dry-run` says what it would
do, and `npm install -g --prefix "$(mktemp -d)" …` with the line it prints installs for real
without touching the machine's own global.

**The site serves a committed copy, and this file is the original.** `https://tade.sh/install.sh`
is a static file out of tade-web's `public/`, kept current the way that repository already keeps
Tade's screens — a sync script reading a Tade checkout, output committed, so the build needs no
checkout and a change to the installer arrives there as a reviewable diff. Change this file and the
site is behind until somebody runs that sync; the one-liner in the README is what it is serving.

### Windows is not a way in, and there is no `install.ps1`

The native dependencies are not the reason. node-pty ships win32 prebuilds and better-sqlite3
ships prebuilds everywhere, so the install would succeed — and then the product would not run.
Four things, each of which has to change first:

- **A lane is `/bin/sh`.** `workbench.ts` falls back to it, the host commands and a server's
  terminals spawn it by path, and the drivers' conformance suite is written in it.
- **Setup can only offer brew, apt and dnf** (`programs.ts`): there is no winget, choco or scoop,
  so every missing program on Windows is a `cannot`.
- **The resources extension says in as many words** that reading processes is not supported there.
- **CI is ubuntu and macOS** (`ci.yml`), so nothing would catch a regression in any of it.

A PowerShell one-liner before those is an install that completes and a `tade` that does not start,
which is worse than no Windows tab at all. Say that, rather than offering it.

### Homebrew was prepared and taken out again

A formula and a tap workflow were built and then removed (`scripts/release/homebrew.ts`,
`scripts/release/homebrew/tade.rb`, `.github/workflows/homebrew.yml`, `test/homebrew.test.ts`, and
the two sections of this recipe that are now this one). Nothing was published and no tap exists, so
nothing out there points at it. It is written down because the formula was *good* — it installed the
npm tarball rather than building from source, so one publish fed both ways in — and somebody will
otherwise rebuild it from scratch to learn the same two things:

- **`ignore_scripts: false`** was the one decision in such a formula; Homebrew's default skips
  install scripts, and under it microsoft/node-pty was never built. With no install script left
  (below), a formula would not need it.
- **homebrew-core wants notability** — roughly 30 forks, 30 watchers, 75 stars — and declines a new
  repository on that alone. A personal tap needs its full name typed (`brew install
  mujacica/tade/tade`) under Homebrew 7, maintains itself for nobody, and bottles nothing.

It came out because four ways in are enough and a fifth was a second thing to keep green. If it
comes back, `git show f85e4f1` is the whole of it.

## Tade in one folder, for the Mac and Windows apps

```sh
pnpm run bundle --platform darwin-arm64   # dist/bundle/darwin-arm64; darwin-x64 the same way
pnpm run windows-release --helper <tade-windows.exe>   # Windows: dist/windows-release, source and all
pnpm run bundle --platform win32-x64 --without-source  # its folder alone, to try; never given out
pnpm run sign --missing                   # what this Mac has not got to sign for a download
pnpm run sign Tade.app --notarise         # every binary, the app, then Apple
```

Node, the staged package and its `node_modules`, started with `bin/tade`; nothing else is needed on
the machine. An app starts `tade serve --parent` in it and the two talk over its standard input and
output (`packages/cli/src/parent.ts`, which also says why only that app can be let in this way).

- **Nothing is compiled, so either Mac makes both**, and a platform is a row in `PLATFORMS`. The
  versions are `pnpm-lock.yaml`'s; Node is pinned by its checksum.
- **Moving Node** is `NODE_VERSION`, each row's `sha256` out of that release's `SHASUMS256.txt`,
  its `LICENSE` kept as `scripts/licences/node.txt`, then `pnpm notices`. Making the folder refuses
  where the licence is another one.
- **`UNUSED` keeps a licence out as well as weight**: `sentry` is FSL-1.1, and comes only with
  Sentry's plugins for build tools. Run the folder after changing it; nothing else would notice.
- **Intel's Node needs `allow-unsigned-executable-memory`** as well as `allow-jit`, or V8 dies
  before the first line. Under Rosetta it does so too, so an Apple silicon Mac can tell you.
- **Windows comes with no Git, so its folder does** (`scripts/release/windows.ts`): Git for Windows
  less `LEFT_OUT`, ripgrep, and `tade-windows.exe`, which only GitHub builds (the `tade-windows`
  artifact of the windows workflow, from the commit you are making the folder of). All come last on
  the PATH, so the person's own are used first.
- **A Windows release has Git's source beside it**, which its licences ask for and the folder's own
  `git-for-windows.txt` promises. `pnpm run windows-release` is the only way to make one:
  `Tade/` for the app to carry, and `upload/`, **every file of which the release uploads beside the
  app**. It fails, and leaves neither, where an archive is missing or is not the one pinned, where the
  list is not the Git's, or where the file is 2 GiB, GitHub's limit for one. It is about 0.9 GB, and
  every package is in it, whatever its licence, so nobody has to judge which ones ask.
- **Moving Git**, in this order:
  1. `GIT_VERSION` and its checksum in `windows.ts`. Make the folder with `--without-source`: it stops
     at a `LEFT_OUT` that names nothing any more.
  2. `scripts/licences/git-for-windows.txt`: the version, the `git-source-….tar` it names, and a
     version, licence and source address for every package in `git/etc/package-versions.txt` but
     `NOT_KEPT`. MSYS2's are at `repo.msys2.org/{msys,mingw}/sources/`, Git for Windows' own in the
     releases of `git-for-windows/pacman-repo`. A package is `NOT_KEPT` only where no file of it
     but its licence is left: vim is listed for `xxd.exe` alone. **Read the terms of a new DLL before it
     ships**: `msalruntime.dll` is left out because Microsoft's let nobody pass it on.
     The credential manager and git-lfs come built, and their archives lack the source of the libraries
     in them. Where either moved, read those libraries' licences again, and what its DLLs were built
     from (the `.pdb` beside each in NuGet lists the files), before the text says none asks for source.
  3. `pnpm run windows-release --pin` downloads each archive that has no checksum, looks in it for the
     build script, every source that script names and the package's own version, and writes
     `git-source.sha256`. Read its diff: only what moved may change.
  4. `WITHOUT` takes the built program out of the credential manager's archive, because that DLL is in
     it. Look for another like it in whatever is new.
  5. `pnpm notices`, then `pnpm run windows-release`.
- **An address that stopped answering** stops the release. The archive is in the last release's
  `git-source-….tar`: put it in `dist/archives`, where its checksum is asked all the same.
  Not so the credential manager's, which is in there without its built program: keep a copy of that.
- **The windows workflow makes the folder and runs it** (`test/windows-folder.test.ts` and
  `serve-agent.test.ts`, with `TADE_FOLDER`) in an environment with nothing installed. It keeps no
  copy: the folder may only be handed out with Git's source beside it.
- **Sign last.** A file changed in the folder afterwards breaks the app's seal, which is also why
  this Tade never updates itself: `lookAtTade` says it moves with its app.

## What a user's install runs is nothing

The published manifest has **no `scripts`**, and `test/release.test.ts` holds it there. There used
to be two, both node-pty's — a `preinstall` that named a missing Linux toolchain before node-gyp
could say it in forty lines, and a `postinstall` that put `spawn-helper`'s bit back — and both
were steps a package manager holding scripts would not take. `@lydell/node-pty` took the reason
for each away, so they went (`git show` the commit that removed `scripts/check-build-tools.mjs`
for the whole of them). That also clears Socket's `installScripts` alert.

**Nothing fixes the helper at run time**, and that is deliberate: chmod-ing a file inside somebody's
`node_modules` while Tade is running is a surprise. It arrives executable, so a helper without the bit
is a copy that lost it afterwards — copied, synced or unpacked by something that keeps no modes. The
pty driver's `available()` **and** `open()` both ask `helperProblem(helperAt())`, and that is where
the sentence lives: which file, `chmod +x`, and installing again — `npm cache npx rm <key> && npx
tade-sh` where Tade runs out of npx's cache, since npx answers the same version from the entry it
has. `helperAt` finds the platform package **through the wrapper**, the only package that depends on
it, so it resolves under pnpm's strict layout too.

**`install-hooks.mjs` is `prepare`**, which runs for this repository and for a git install and never
for somebody installing the published package. Pointing a stranger's git at hooks in a repository of
theirs is not Tade's business, and `test/release.test.ts` holds the root manifest to it: `prepare`
names it, `postinstall` must not. What it does here is point git at `.githooks` through
`core.hooksPath` — and it leaves a hooks path somebody chose themselves alone unless asked, which is
what `pnpm hooks` is for.

**A dependency that did not load at all is caught once, in `bin.ts`**, and answered by
`nativeTrouble`. It names the module, what the machine said, which machines the binaries are built
for, the two ways an install leaves this one's out (`--omit=optional`, a `node_modules` copied
between machines), and how to install again — the npx form where `from` is in npx's cache. It never
names a held install script or a toolchain: there is neither. Whether it is native is decided by
**how it failed** (`ERR_DLOPEN_FAILED`, `NODE_MODULE_VERSION`, `Failed to load native module`, and
`@lydell/node-pty`'s own codeless "The @lydell/node-pty package …" for a platform package that is
not there) and never by whether a
name could be picked out of the message. **A relative file that is missing is Tade's own bug** and
is never dressed up as somebody's install problem: `named()` returns null for anything quoted that
starts with `.` or `/`, and `bin.ts` rethrows the original error, because sending somebody off to
fix a machine that is fine is the worse failure.

## What Socket.dev scores it, and why none of it is a bug

Socket scored 0.1.0 **73 supply chain, 88 maintenance, 99 quality** — 0 vulnerabilities, license
clean — and somebody will want those to be 100. **They cannot be, and every way to raise them is a
thing this package needs taken out of it.** Socket's inputs are published
(`docs.socket.dev/docs/package-scores`), and most of them are **popularity and history rather than
contents**: supply chain reads download count and dependency counts; maintenance reads maintainer
count, version count, versions and commits per window, and issue history; quality reads readme
length, bundle size, stargazers, forks and watchers. At 0.1.0 that was a repository twelve days old
with 0 stars, 0 forks, 0 watchers, 0 issues, 2 versions, 1 maintainer and 11 downloads a week. **No
change to the tarball moves any of those** — releases, time and a second maintainer do, which is
why 88 and 99 are not a list of things to fix. Quality at 99 is already the readme doing its job:
27 KB of it, over 400 lines.

What it does flag in the contents is the product, and the first four are one alert each:

- **`installScripts` (high)** — was the two install scripts above, and both are gone. A version
  scored after that one is clear of it.
- **`shellAccess`, `filesystemAccess`, `envVars`, `networkAccess`** — 25, 80, 41 and 11 of the 374
  shipped files. Tade opens terminals, reads config, reads `TADE_HOME` and talks to a forge. A
  control room for coding agents that did none of those would not be one.
- **`hasNativeCode` (high)** — node-pty and better-sqlite3, the two native dependencies.
  **The tarball carries no binary of its own**: 374 `.js`, 2 `.mjs`, 8 `.md`, a `package.json` and
  `LICENSE`, no `eval`, nothing minified, nothing obfuscated.
- **`deprecated` (low)** — `node-domexception`, five deep under Pi Durable
  (`pi-coding-agent` → `@google/genai` → `gaxios` → `node-fetch` → `fetch-blob`). **0.99.2 still
  carries it**, so it is ours to report upstream and nobody's to fix here.
- **220 packages resolve for `npm i tade-sh`**, 146 of them nested under `pi-coding-agent`.
  Dependency count is a real input and the only lever here with a real cost: dropping
  `@sentry/node` would take 8 packages of OpenTelemetry with it and lose Tade reporting its own
  trouble, which is a worse trade than a number.

**Socket gives an author no way to declare any of this expected.** `socket.yml` and the alert triage
in the dashboard govern Socket's checks on *your* pull requests and your own organization's view —
never the public score — and there is no `package.json` field it reads, so there is nothing to put
in the manifest and no point adding `author` for it (`missingAuthor` is about a *deleted npm
account*, not a missing field). This section is the answer to the number instead. **The one score
that would be a bug is the vulnerability count**, and `deps_check` is what watches it.

## When it goes wrong

- **Red gate, or a failed smoke.** Nothing was published — publish is the last job. Fix it, then
  `git tag -d vX.Y.Z && git push --delete origin vX.Y.Z`, and go again — **except that a `v*` tag
  can no longer be deleted or moved on the remote**: the `released versions are immutable` ruleset
  refuses both, because a published version's provenance names its tag and a tag that can move is a
  tag that proves nothing. So the version is spent. Cut the next patch instead, and **rehearse from
  the Actions tab first** — `workflow_dispatch` runs the same gate, pack and smoke, publishes
  nothing, and costs nothing now the repository is public. Do that before every tag and a tag only
  ever lands on a tree whose gate has already passed.
- **Published, and it should not have been.** There is no way back. `npm deprecate tade-sh@X.Y.Z
  "…"` says so on the page, and the fix is the next version, not this one.
- **A release that was never pushed.** `git tag -d vX.Y.Z`, then `git reset --soft HEAD~1` puts
  `CHANGELOG.md` and `package.json` back in the index for you. `--soft` touches no file on disk,
  which is what makes it safe in a checkout other agents are working in — `--hard` there would throw
  away somebody's afternoon.

## Before the first release, once

A person's, at a keyboard, and not something an agent can or should do. Say it to them:

- **npm** — npmjs.com/package/tade-sh → Settings → Trusted publisher → GitHub Actions, with the
  organization or user, the repository, workflow filename `release.yml` (the filename, not a path,
  and with the extension), and the environment left blank. **Then tick `npm publish` under "Allowed
  actions"**: a publisher configured after 2026-09-03 defaults to `npm stage publish` alone, and the
  publish job runs a plain `npm publish`. Leave that default and the last step of a ten-minute run
  does not put the version out — npm's own documentation does not say whether it fails or parks it
  behind a 2FA approval, and either way somebody has to come back to it. Nothing in this repository
  can check that box from here, which is why it is written down.
- **GitHub** — nothing. The workflow declares its own `permissions` and reads no secret. The
  repository has to be **public** for provenance; see the publish job.

Two things the workflow already handles, so that nobody adds them again: `--provenance` is
redundant under trusted publishing, which attests by default, and harmless; and `npm install -g
npm@<exact>` is there because trusted publishing wants npm ≥ 11.5.1 and the Node 22 the workflow
pins ships npm 10. **Everything the workflows run is pinned** — npm by exact version, every action
by full commit id with its tag in a comment — because the publish job holds `id-token: write` and a
moved tag or a new `latest` would run with it; `test/release.test.ts` holds both. Moving one forward
is resolving the new tag to its commit (`gh api repos/<owner>/<action>/git/ref/tags/<tag>`, and
through `git/tags/<sha>` when that answers a tag object rather than a commit).

**Never add an npm token.** Trusted publishing hands the workflow a token good for one publish of
one package from one workflow; a token in a repository is a credential that outlives every reason it
was added. `test/release.test.ts` fails if a `secrets.` reference appears in that workflow at all.

## Things not to do

- **Do not hand-edit `CHANGELOG.md`.** It is generated from the commit subjects, verbatim, by
  `pnpm changelog`. This repository writes subjects as sentences and explains the reasoning in the
  body; nothing reshapes them into `feat:` and `fix:`, and nothing invents a prefix. If a line reads
  badly, the commit read badly.
- **Do not add a build step.** The types come off at publish, with Node's own `stripTypeScriptTypes`,
  for the reason above. `pnpm tade` still runs the `.ts` and always will.
- **Do not put a `package.json` inside a package's shipped tree**, and do not answer a resolution
  problem by adding one. It becomes the closest package scope and self-reference stops working.
- **Do not add an install script to the tarball**, and do not take a dependency that needs one.
  npm 12, pnpm and bun hold it, so it is a step `npx tade-sh` cannot take and a green install
  that does not work. (The curl installer is not one of these. It is a *bootstrap* — it runs before
  there is a package, off the website rather than out of the tarball.)
- **Do not publish from a laptop.** `npm publish` by hand has no gate behind it, no provenance and
  no record. The tag is the way.
- **Do not put a release commit in the changelog.** `pnpm release` writes `Release X.Y.Z` and
  `RELEASE_COMMIT` drops exactly that subject. Word it any other way and it lists itself.

## If you change any of this

- **A package's `exports`** — nothing else to do; the map is generated. Run the dry run, which is
  what proves the new subpath resolves from outside the workspace.
- **A new folder in a package that has to ship** — `stage()` takes `src/` and `skills/` and nothing
  else. Add it there, and expect the `check()` pass to have an opinion.
- **A new dependency** — declare it on the package that imports it, make sure no other package
  declares a different range, and run `pnpm notices`.
- **The curl installer** — `test/install.test.ts`, and run it: `sh scripts/install.sh --dry-run`.
  Anything the website quotes changes in tade-web's own commit, by its sync, and not by hand.
- **The rewrite, the exports map, the refusals or the native modules** — `test/release.test.ts`
  and `test/install.test.ts` hold the parts that would otherwise break quietly: what
  `liveTrouble` refuses and what satisfies it, what the published manifest says (down to
  `engines.node`, no install script at all, `vitest` being absent and the native modules being
  present, `@lydell/node-pty` at an exact version), that the exports map answers every `@tade/…` specifier this repository actually
  writes, what the two rewrite rules do and do not touch, and the handful of facts about the
  workflow — that its gate calls `ci.yml`, that `ci.yml` still offers `workflow_call`, that a push
  to main is not a trigger, that no `run:` block carries a `${{ }}` expression, and that every
  script it names exists.
- **The floor `engines.node` declares** — that number is read at the door by `needsNode`, and how it
  is enforced is `set-up-the-machine`'s.

Run `pnpm check`, and then the dry run, which is the only one that proves the thing itself.
