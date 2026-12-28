<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-light.svg">
    <img alt="Tade" src="https://raw.githubusercontent.com/mujacica/tade/main/images/logo-dark.svg" height="96">
  </picture>
</p>

<p align="center">
  <b>T</b>erminal <b>A</b>gentic <b>D</b>evelopment <b>E</b>nvironment: a control room for coding agents, in your terminal, on your phone and on your own server — where agent work becomes merged work.<br>
  <a href="https://tade.sh">tade.sh</a> · <a href="#install">Install</a> · <a href="AGENTS.md">Contributing</a>
</p>

```sh
curl -fsSL https://tade.sh/install.sh | sh
```

![Tade: an agent in the window asking to run a command, the orchestrator answering a request, the Inbox, the same work in a laptop's browser and on a phone, and Tade Server's desk](https://raw.githubusercontent.com/mujacica/tade/main/images/tade.svg)

Plenty of things run agents in parallel; the work still has to be read, checked and merged before it
counts. Everything Tade says about that work is read back out of git, the checks, the forge and what
the agents spent — never graded by the agent that did it, and never remembered.

## Agents

![Agents in the window: one asking to run a command, one at work, a changed file open in the editor, and two agents that would collide](https://raw.githubusercontent.com/mujacica/tade/main/images/window.svg)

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
- **Approvals on your terms.** Off by default; on, a risky command stops and asks — in the window, by
  voice or on your phone.

<img alt="Agents down the side, one of each kind: working, idle, waiting for approval, failed, finished, queued, paused" src="https://raw.githubusercontent.com/mujacica/tade/main/images/agents.svg" width="260">

## The orchestrator

![The orchestrator answering a request with each tool shown as it runs, changing a setting on your words, the plan, a watch, and push to talk](https://raw.githubusercontent.com/mujacica/tade/main/images/orchestrator.svg)

- **Say or type what you want.** It starts, steers and stops agents, and shows every tool as it runs,
  failures included, with the reason.
- **Voice first.** Hold `ctrl+space` and talk; speech stays on your machine. Unmute and it answers
  in a few spoken sentences.
- **Plans and a smart queue.** Ask for five things at once: what can run now runs, and the rest waits
  for exactly what it needs, each wait with its reason.
- **Automations and watches.** "Every Monday, update our dependencies"; a watch looks first — a red
  `main`, a new Sentry issue — and puts an agent on each new finding.
- **Settings on your words.** It changes approvals, accounts, models and extensions through the same
  write the Settings page makes, and only when your own words name the setting.
- **Notes.** *"Remember the staging key rotates on the 1st"* is kept word for word and given to the
  agents it concerns.

## Inbox and every machine

![The Inbox with what waits on every machine, then a linked Tade Server chosen on the rail, one of its agents, and its own orchestrator](https://raw.githubusercontent.com/mujacica/tade/main/images/inbox.svg)

- **One Inbox.** A question, a command to allow, a document to decide, a proposal or a red check —
  from every project and machine, answered with a number.
- **Every machine on a rail.** Link a Tade Server and stand on it from your laptop: its projects, its
  agents and its own orchestrator.
- **Threads under the Inbox.** One conversation per subject — a task, a finding, a topic you start —
  each project a section with a default thread, plus channels of your own that follow threads across
  projects. Every Inbox row links to the thread its question was asked in.

## Away and Tade Server

![Away on a laptop and a phone: a command approval, docked replies, the machines and screens drawer, agent row shortcuts and dropdown, and the task size picker](https://raw.githubusercontent.com/mujacica/tade/main/images/away-page.svg)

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

<img alt="The AWAY VIEW panel: this laptop at its localhost address and port with Open and Copy and no pairing or passkey, and phones at the Tailscale HTTPS name with a pairing QR code and passkey" src="https://raw.githubusercontent.com/mujacica/tade/main/images/away-machines.svg" width="49%"> <img alt="Spend: every agent with its model, tokens, runtime and cost, each subscription's window, and each project against its budget" src="https://raw.githubusercontent.com/mujacica/tade/main/images/spend.svg" width="49%">

![Tade Server's desk in dark and light: its Inbox, a linked Mac Studio's agents with Allow and Deny, Intake checks, and the phone's conversation with Tade and reply box](https://raw.githubusercontent.com/mujacica/tade/main/images/server-desk.svg)

## Checks and reviews

![What an agent's work came to: its commits, its review and the project's checks; a review with its checks and verdicts; and a failing check opened](https://raw.githubusercontent.com/mujacica/tade/main/images/work.svg)

- **The checks, before anybody else sees them.** Tade reads what the project already checks — its CI
  and commit hook — runs it here and records each run against its commit; a push with nothing green
  behind it is held.
- **Reviews and the loop around them.** Your open pull requests, their CI and unanswered threads;
  watches fix what is red and answer the bots, and nothing merges unless you asked.
- **Spend, time and tokens.** What every agent cost, per project against its budget; a subscription
  is shown as its window and reset, never added to the money.

## Jev

![Jev: what it read today and where every finding stands, evaluations by model, and how often each question was right](https://raw.githubusercontent.com/mujacica/tade/main/images/jev.svg)

- **A judge whose findings are answered.** A cheap model reads each change for injection, secrets,
  swallowed errors and the repository's own rules; the agent accounts for each finding and a person
  judges it.
- **Evaluations.** Per model, persona and template: how many agents landed work, how often the first
  push was green, and what a landed task cost.

## Integrations, models and extensions

![Extensions and MCP servers, the model picker, Accounts, task size bump settings, and search over every worktree](https://raw.githubusercontent.com/mujacica/tade/main/images/extensions.svg)

- **Models and accounts.** Claude on your Claude Code plan, GPT on a ChatGPT login, anything else on
  a key — and more than one account, chosen per project, each in a folder of its own you may already have.
- **Extensions and MCP servers.** Checks, Dependencies, Jev, Reviews, Sentry and Resources ship with
  Tade; an MCP server you turn on hands its tools to every agent, gated by Tade.
- **Done-gate**, off until you turn it on (`tade extensions enable done-gate`). When an agent says
  it has finished work that changed a UI, Claude Code with a browser, on your plan, and Impeccable's
  free detector check it against what you asked. Anything not done or looking wrong is a red
  `done-gate` check and an Inbox item. It never approves anything.
- **Search.** `ctrl+k` finds agents, files and lines in every worktree, documents and actions.

`ctrl+space` talk · `ctrl+k` search · `tab` next agent · `ctrl+n` new agent · `ctrl+t` terminal ·
`ctrl+/` orchestrator · `F1` every shortcut · `ctrl+,` settings

**Agents run as you.** Nothing in Tade contains them, so an agent can read and change whatever you
can, including `~/.tade/config.yaml`, where keys you paste in are kept. A key you would rather Tade
never wrote down can stay in an environment variable, which always wins over the file.

## Planned

- **Time from done to landed**, beside the cost per landed task on Evaluations (`evaluationsFrom`,
  `core/src/evaluations.ts`).

## Install

One npm package, `tade-sh`; the command is `tade`. macOS and Linux (**not Windows yet**), Node ≥ 22.19
and git.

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
`tade setup --check` looks at the machine again whenever you like. Optional: Claude Code (Claude on
your plan), whisper.cpp and ffmpeg (speech), `gh`. Any modern terminal runs it; it works best in
[Ghostty](https://ghostty.org).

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
