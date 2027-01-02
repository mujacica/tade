<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-light.svg">
    <img alt="Tade" src="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-dark.svg" height="96">
  </picture>
</p>

<p align="center">
  Tade is a control room for coding agents, in your terminal, on your phone and on your own server — where agent work becomes merged work.<br>
  <a href="https://tade.sh">tade.sh</a> · <a href="#install">Install</a> · <a href="AGENTS.md">Contributing</a>
</p>

```sh
curl -fsSL https://tade.sh/install.sh | sh
```

<p align="center">Built and tested in <a href="https://ghostty.org">Ghostty</a>, which we recommend; any modern terminal works.</p>

<p align="center">
  <img alt="Tade: an agent in the window asking to run a command, the orchestrator answering a request, the Inbox, the same work in a laptop's browser and on a phone, and Tade Server's desk" src="https://raw.githubusercontent.com/mujacica/tade/main/images/tade.svg" width="100%">
</p>

Plenty of things run agents in parallel; the work still has to be read, checked and merged before it
counts. Everything Tade says about that work is read back out of git, the checks, the forge and what
the agents spent — never graded by the agent that did it, and never remembered.

## Agents

<p align="center">
  <img alt="Agents in the window: one asking to run a command, one at work, a changed file open in the editor, and two agents that would collide" src="https://raw.githubusercontent.com/mujacica/tade/main/images/window.svg" width="100%">
</p>

- **Agents that outlive the window.** An agent host holds them, so closing Tade or losing the
  terminal stops nothing; one that was running comes back where it left off.
- **A lane that reads like a report.** What you asked, its answers, and its reads and edits folded to
  one line; `ctrl+e` unfolds them.
- **Status read, not remembered.** Working, waiting on you, failed or finished is read back out of
  git and the agents' own records every time you look.
- **Changes as they happen.** Every file an agent touches, opened in the window's editor with the
  diff drawn in, where you can fix it or comment on a line.
- **Collisions forecast.** Two agents about to edit the same file, or branches that would not merge,
  wear `⇄` while either can still give way.
- **Approvals on your terms.** Off by default; on, a risky command stops and asks — in the window or
  on your phone.

<p align="center">
  <img alt="Agents down the side, one of each kind: working, idle, waiting for approval, failed, finished, queued, paused" src="https://raw.githubusercontent.com/mujacica/tade/main/images/agents.svg" width="300">
</p>

## The orchestrator

<p align="center">
  <img alt="The orchestrator answering a request with each tool shown as it runs, changing a setting on your words, the plan and a watch" src="https://raw.githubusercontent.com/mujacica/tade/main/images/orchestrator.svg" width="100%">
</p>

- **Type what you want, or dictate it.** It starts, steers and stops agents, and shows every tool as
  it runs, failures included, with the reason. Your phone's or computer's own dictation types into
  the line like any keyboard.
- **Plans and a smart queue.** Ask for five things at once: what can run now runs, and the rest waits
  for exactly what it needs, each wait with its reason.
- **Automations and watches.** "Every Monday, update our dependencies"; a watch looks first — a red
  `main`, a new Sentry issue — and puts an agent on each new finding.
- **Settings on your words.** It changes approvals, accounts, models and extensions through the same
  write the Settings page makes, and only when your own words name the setting.
- **Notes.** *"Remember the staging key rotates on the 1st"* is kept word for word and given to the
  agents it concerns.
- **A to-do list of what you asked for.** Each instruction that became work is one item, in your
  words, however many agents work on it: opened, it says what came of it. Your own to-dos and
  reminders are on it too, and start no agent (`/todos`, To-do down the rail, `tade todo add`, and To-do on the Desk).
  Tade keeps all of it but one box: it is yours to tick.
- **What your agents wrote, to read.** The plans, audits and mockups of an orchestrator's, a group's
  or a project's agents by the day they were written, in the window (`/documents`) and away, each a
  small preview: Markdown, pictures, tables, PDFs, and an `.html` page drawn with its scripts off.
  Anything else downloads.

## Inbox and every machine

<p align="center">
  <img alt="The Inbox with what waits on every machine, a channel's threads with one open as a conversation, then a linked Tade Server chosen on the rail, one of its agents, and its own orchestrator" src="https://raw.githubusercontent.com/mujacica/tade/main/images/inbox.svg" width="100%">
</p>

- **One Inbox.** A question, a command to allow, a document to decide, a proposal or a red check —
  from every project and machine, answered with a number.
- **Every machine on a rail.** Link a Tade Server and stand on it from your laptop: its projects, its
  agents and its own orchestrator.
- **Channels and threads.** Type in a channel and the answer comes in a thread under it, from Tade,
  a new agent, or whoever you `@` mention. Work started there shows as a card in its thread, on the
  terminal, in a browser and on a phone alike. `#general` is there from the start; add your own.

## Away and Tade Server

<p align="center">
  <img alt="Away on a laptop and a phone: a command approval, docked replies, the machines and screens drawer, agent row shortcuts and dropdown, and the task size picker" src="https://raw.githubusercontent.com/mujacica/tade/main/images/away-page.svg" width="100%">
</p>

- **Away, on your phone.** The same work in a browser, with a drawer for machines and screens and
  a reply box docked below the conversation. On this laptop, open the localhost address without
  pairing. On a phone, use the Tailscale HTTPS name after pairing and a passkey. The window's Away
  panel shows both addresses. In iOS Safari, choose
  **Share → Add to Home Screen**; in Android Chrome, choose **Install app** or
  **Add to Home screen** from the menu. Open the installed app and pair it if asked. Turn on Inbox
  notifications for that device in **Settings → Devices**. The app can open offline, but live work
  and new notifications need the Tade host running. On browsers that report a spanned foldable
  display, the list and conversation stay on opposite sides of the hinge.
- **Tade Server.** Your own machine in the cloud running agents for you, behind your passkey: its
  Inbox, its agents, requests from GitHub, Linear or Slack, and the laptops linked to it.

<p align="center">
  <img alt="The AWAY VIEW panel: this laptop at its localhost address and port with Open and Copy and no pairing or passkey, and phones at the Tailscale HTTPS name with a pairing QR code and passkey" src="https://raw.githubusercontent.com/mujacica/tade/main/images/away-machines.svg" width="49%">
  <img alt="Usage and money: the week's cost and range on one line, big figures for tokens, agent time and commits, tokens per day as bars, and every agent ranked by its share and cost" src="https://raw.githubusercontent.com/mujacica/tade/main/images/spend.svg" width="49%">
</p>

<p align="center">
  <img alt="Tade Server's desk in dark and light: its Inbox, a linked Mac Studio's agents with Allow and Deny, Intake checks, and the phone's conversation with Tade and reply box" src="https://raw.githubusercontent.com/mujacica/tade/main/images/server-desk.svg" width="100%">
</p>

## Checks and reviews

<p align="center">
  <img alt="What an agent's work came to: its commits, its review and the project's checks; a review with its checks and verdicts; and a failing check opened" src="https://raw.githubusercontent.com/mujacica/tade/main/images/work.svg" width="100%">
</p>

- **The checks, before anybody else sees them.** Tade reads what the project already checks — its CI
  and commit hook — runs it here and records each run against its commit; a push with nothing green
  behind it is held.
- **Reviews and the loop around them.** Your open pull requests, their CI and unanswered threads;
  watches fix what is red and answer the bots, and nothing merges unless you asked.
- **Spend, time and tokens.** What every agent cost, per project against its budget; a subscription
  is shown as its window and reset, never added to the money.

## Jev

<p align="center">
  <img alt="Jev: what it read today and where every finding stands" src="https://raw.githubusercontent.com/mujacica/tade/main/images/jev.svg" width="100%">
</p>

- **A judge whose findings are answered.** A cheap model reads each change for injection, secrets,
  swallowed errors and the repository's own rules; the agent accounts for each finding and a person
  judges it.

## Integrations, models and extensions

<p align="center">
  <img alt="Extensions and MCP servers, the model picker, Accounts, task size bump settings, and search over every worktree" src="https://raw.githubusercontent.com/mujacica/tade/main/images/extensions.svg" width="100%">
</p>

- **Models and accounts.** Claude on your Claude Code plan, GPT on a ChatGPT login, anything else on
  a key, or any OpenAI-compatible server with its own address, headers and key. Have as many accounts
  as you like: you say which one each project and orchestrator uses, and when it moves to another.
- **Extensions and MCP servers.** Checks, Dependencies, Jev, Reviews, Sentry and Resources ship with
  Tade; an MCP server you turn on hands its tools to every agent, gated by Tade.
- **Claude.ai**, on unless you turn it off (`tade extensions disable connectors`). Jira,
  Slack, Drive and whatever else you connected at claude.ai, read by agents and the orchestrator as
  the account they run on, with no conversation spent on it. Agents write only if you say so.
- **Done-gate**, on unless you turn it off (`tade extensions disable done-gate`). When an agent says
  it has finished work that changed a UI, Claude Code with a browser, on your plan, and Impeccable's
  free detector check it against what you asked, and the task counts as done once they have answered.
  While it checks, the agent's own conversation says the step it is on and for how long, and then
  what it found, with the pictures and a verdict on each point a press away.
  A check takes about two minutes and $0.10 of your plan at list price, with no limit unless you set
  one (`per_day`, `per_task`, `budget_usd`, `window_at`). A task waits at most two hours for its turn
  and half an hour for its check; then it counts as done, with why said on it. Without Claude Code or
  the browser, which Extensions installs, nothing is checked and nothing waits. A phone app is shot in the iOS simulator at the
  iPhone Duo, iPhone and iPad sizes, against a frozen copy of your own Tade. A point a
  picture shows is not done or wrong is a red `done-gate` check, which the orchestrator sends back or
  overrules after looking at the shots — or you do, with `decides: person`. What it could not see is
  said and holds nothing. It never approves anything. A pull request Tade opens that changes a UI
  gets before and after screenshots of what changed; in a public repository, only of made-up data.
- **Video**, on unless you turn it off. Ask for a product demo, a walkthrough, an explainer or a
  short presentation: an agent writes its scenes, a free voice on this machine speaks them, and it is
  drawn in the background while its thread says how far it is. Extensions installs what it needs,
  about 900 MB, when you press.
- **Impeccable**, on unless you turn it off. Fixed rules, on this machine and with no model, name what
  makes a page look generated, with its file and line. An agent that changes a page runs it before it
  finishes, and the done-gate and the document check run it after. Extensions installs its engine.
- **House style.** Ask for one from a deck, a logo or a site, and say yes to it once: that project's
  documents are drawn in it in the away view and on share links, and agents are given its colours,
  fonts and tone for what they design. Each document, deck or video handed over is looked at, at phone
  and desk width, and what is hard to read or looks generated goes back to the agent that wrote it,
  never to you. Pages need the done-gate's browser, and a video's sound and frames need ffmpeg.
- **Search.** `ctrl+k` finds agents, files and lines in every worktree, documents and actions.

`ctrl+k` search · `tab` next agent · `ctrl+n` new agent · `ctrl+t` terminal ·
`ctrl+/` orchestrator · `F1` every shortcut · `ctrl+,` settings

**Agents run as you.** Nothing in Tade contains them, so an agent can read and change whatever you
can, including `~/.tade/config.yaml`, where keys you paste in are kept. A key you would rather Tade
never wrote down can stay in an environment variable, which always wins over the file.

## Planned

- **Time from done to landed**, beside the cost per landed task in `tade stats` (`evaluationsFrom`,
  `core/src/evaluations.ts`).

## Install

One npm package, `tade-sh`; the command is `tade`. It runs on macOS and Linux, and needs Node ≥ 22.19
and git. Windows has an app of its own, [Tade for Windows](https://github.com/mujacica/tade-windows),
which has no release yet.

```sh
npx tade-sh                                  # try it: straight into setup, nothing installed
curl -fsSL https://tade.sh/install.sh | sh   # keep it (prints each command first — read it at tade.sh/install.sh)
tade                                         # the window; the first time, a short setup
```

<details>
<summary>By hand, and what the machine needs</summary>

`npm install -g tade-sh`, `pnpm add -g tade-sh` or `bun add -g --ignore-scripts tade-sh` (bun would
otherwise compile a module that comes ready-built). Nothing is compiled: both native modules arrive
ready-built for macOS and for Linux with glibc 2.28 or newer, on x64 and arm64 (not Alpine).
The first run asks for programs that are missing, a project and a model; `tade setup` goes through
the rest — extensions, what to watch, a second opinion — and `--check` looks at the machine again
whenever you like. Optional: Claude Code (Claude on
your plan), `gh`. Any modern terminal runs it; it works best in
[Ghostty](https://ghostty.org).

</details>

<details>
<summary>From a checkout of this repository</summary>

`pnpm install`, then `pnpm run tade` is `tade`, and `pnpm run tade serve` is `tade serve`: the same
Tade with no screen. Run from here, `serve` reloads itself when the commit checked out changes
Tade's code, installing first where the lockfile changed; Settings › Reload on a new commit turns
that off.

</details>

<details>
<summary>On a VPS</summary>

Any Debian or Ubuntu box you can reach over SSH, as an ordinary user with sudo:

```sh
sudo apt-get install -y git                                # plus Node ≥ 22.19
curl -fsSL https://tade.sh/install.sh | sh
tade setup                                                 # over SSH: signs Claude Code in
tade host service                                          # runs `tade serve` under systemd
tade host backup --init <repo>                             # restic backups; `tade host upgrade` moves it forward
```

For a phone it needs a name of yours (Caddy 2.7+):

```sh
tade host domain tade.example.com   # the DNS records it needs, each checked
tade host caddy                     # the Caddy site block
tade web on                         # serve the away view behind Caddy
tade web pair                       # a code to scan with your phone
```

</details>

<details>
<summary>A Tade Server on your own cloud</summary>

A machine of yours — 4 GB of memory, Ubuntu 24.04 — becomes a Tade Server with one line, run as
root; it prints every command before it runs it, and opens no port:

```sh
curl -fsSL https://tade.sh/server | sudo sh -s -- --mode personal --quick-tunnel
```

On a cloud, paste [`examples/cloud/cloud-init.yaml`](examples/cloud/cloud-init.yaml) as the
machine's user-data, or apply the Terraform for
[Hetzner](examples/cloud/terraform/hetzner/main.tf) or [AWS](examples/cloud/terraform/aws/main.tf);
each lets in ssh from where you say and nothing else. The setup link it leaves in
`/var/lib/tade-server/setup-url` opens the desk, which gives it a name of yours. Then link your
laptop to it:

```sh
tade server link https://tade.example.com   # a code to approve at its desk with your passkey
tade server linked                          # the servers this machine is linked to
```

</details>

## Contributing

```sh
git clone https://github.com/mujacica/tade && cd tade
pnpm install
pnpm run link:global    # puts `tade` on your PATH
```

There is no build step, so `tade` runs the code you have. Changing Tade starts at
[AGENTS.md](AGENTS.md).

## License

MIT — see [LICENSE](LICENSE). Third-party licences are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
