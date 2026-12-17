# Tade — **T**erminal **A**gentic **D**evelopment **E**nvironment

A control room in your terminal for running coding agents and landing what they make — [tade.sh](https://tade.sh).

```sh
curl -fsSL https://tade.sh/install.sh | sh
```

![Tade: a request typed to the orchestrator, an agent at work asking for approval, and what its work came to — its commits, its review and the project's checks](https://raw.githubusercontent.com/mujacica/tade/main/images/tade.svg)

Plenty of things run agents in parallel; the work still has to be read, checked and merged before it
counts. Tade is where agent work becomes merged work, and everything it says about that work is read
back out of git, the checks, the forge and what the agents spent — never graded by the agent that did
it, and never remembered, so closing Tade leaves nothing behind.

**Agents run as you.** Nothing in Tade contains them, so an agent can read and change whatever you
can, including `~/.tade/config.yaml`, where the keys you paste in are kept. Approvals are yours to
turn on, and a key you would rather Tade never wrote down can stay in an environment variable, which
always wins over the file.

## The window

Agents down the left with what each has cost, their changes and files, the agent you are watching in
the middle, the orchestrator along the bottom. One terminal, no browser, no daemon.

![The Tade window: agents, changes, files, an agent asking to run a command, and the orchestrator below](https://raw.githubusercontent.com/mujacica/tade/main/images/window.svg)

## Agents, together or apart

pi, Claude Code, Codex, Grok Build, OpenCode, or any Agent Client Protocol agent, each in a lane of its own —
all in the project's checkout, or a worktree and branch each. What each one *is* — working, waiting on you,
failed, finished — is read back from git and the processes every time you look.

![Agents down the side, one of each kind: working, idle, waiting for approval, failed, finished, queued, paused](https://raw.githubusercontent.com/mujacica/tade/main/images/agents.svg)

## An orchestrator you talk to

Say or type what you want: it starts, steers and stops agents and shows every tool as it runs,
including the ones that fail, with the reason.

![The orchestrator answering a request, each tool shown as it runs, one failing with the reason](https://raw.githubusercontent.com/mujacica/tade/main/images/orchestrator.svg)

## Voice, first

Hold `ctrl+space` and talk; speech stays on your machine by default. Unmute (`ctrl+m`) and answers
come back as a few spoken sentences.

![Push to talk: the strip says it is listening, a level meter moves with your voice](https://raw.githubusercontent.com/mujacica/tade/main/images/voice.svg)

## Collisions, forecast before they happen

Work that would collide — two branches that would not merge, or two agents editing the same file in
one checkout — wears `⇄` on both agents while either can still give way. The orchestrator is told
which side should; the forecast itself never stops anything.

![Two agents the forecast says would collide in one file, each marked ⇄ down the side and in the plan](https://raw.githubusercontent.com/mujacica/tade/main/images/collide.svg)

## Changes, tracked as they happen

Every file an agent touches, marked the way git marks it. Click one and it opens in the window's own
editor with the diff drawn in, where you can fix it, or write a comment on a line for Tade or the
agent.

![A changed file opened in the editor with git's answer drawn into it and a comment being written on a line](https://raw.githubusercontent.com/mujacica/tade/main/images/diff.svg)

## The checks, before anybody else sees them

Nothing to configure: Tade reads what the project already checks — its CI workflows and commit hook —
runs it here and records each run against its commit. A push with nothing green behind it is held.

![The ACTIONS tab: the commits this agent made, what is not committed, and each check with how long it took](https://raw.githubusercontent.com/mujacica/tade/main/images/work.svg)

## Jev, a judge whose findings are answered

A cheap judge reads each change once it stops moving — for injection, secrets, swallowed errors,
missing tests and whether it did what was asked. The agent accounts for each finding; the verdict is
yours or the orchestrator's, and a mistake made twice becomes a proposed hook line, lint rule or test.

![What Jev read today, where every finding stands and why, and whether the questions earn their place](https://raw.githubusercontent.com/mujacica/tade/main/images/jev.svg)

## Evaluations: which way of working lands work

Per harness, model, persona and template: how many agents landed work, how often the first push was
green, and what a landed task cost — counted from what was recorded. `tade eval judge` asks a
candidate judge the questions Jev already asked, counted against the verdicts people wrote.

![Evaluations by harness: agents, done and landed, first push green, the judge's findings and cost per landed agent](https://raw.githubusercontent.com/mujacica/tade/main/images/evaluations.svg)

## Reviews, and the loop around them

Your open pull requests, what CI makes of each and the conversations nobody has answered. Watches can
fix what is red and answer the bots; nothing merges unless you asked for exactly that.

![The REVIEWS section: every review open on the project, where it stands and what its checks came to](https://raw.githubusercontent.com/mujacica/tade/main/images/reviews.svg)

## Spend, time and tokens

What every agent cost in tokens, runtime and dollars, per project against its budget. A subscription
is shown as how much of its window is used and when it resets — never added to the money.

![Spend: every agent with its model, tokens, runtime and cost, each subscription's window, and each project against its budget](https://raw.githubusercontent.com/mujacica/tade/main/images/spend.svg)

## Smart queues and plans

Ask for five things at once: what can run now runs, and the rest waits for exactly what it needs and
starts by itself. The plan shows every step, every wait and why, before any of it starts.

![The plan: a column per step, a box per task, an arrow for every wait, and the reason for each one](https://raw.githubusercontent.com/mujacica/tade/main/images/plan.svg)

## Schedules and watches

"Every Monday, update our dependencies" becomes a schedule. A watch is a schedule that looks first —
a red `main`, a new Sentry issue, a vulnerable dependency — and puts an agent on each new finding.

![A watch: every hour it looks, starts an agent on each new issue, and keeps what it found and every look](https://raw.githubusercontent.com/mujacica/tade/main/images/watches.svg)

## Approvals, on your terms

Off by default, and every command is written down either way. Turn them on and risky commands stop
and ask — in the window, by voice or from your phone.

![An agent stopped at a command it wants to run, with Allow once and Deny beside it](https://raw.githubusercontent.com/mujacica/tade/main/images/approval.svg)

## One Inbox for every machine

What waits on you — a question, a command to allow, a document to decide, a proposal, a red check —
is one list, the first tile down the left, whichever project and machine it came from. Each item says
its project and agent; answer with a number, and the next one is in front, with what comes after it
beside it. Anything the buttons do not say, hand to Tade in your own words.

![The Inbox: what waits on every machine down the side, the question in front with its answers, and what comes next](https://raw.githubusercontent.com/mujacica/tade/main/images/inbox.svg)

## Many projects, and your Tade Server

Projects are tabs along the top, each saying what is happening in it. Link a Tade Server with
`tade server link` and every machine gets a box down the left, a letter in its own colour with an
edge in the colour of what is happening there. Click one to stand on it: its projects along the top, its agents, queued work
and schedules, an agent's conversation or its terminal, and your orchestrator there to talk to.
Drag the rail's edge, or press `ctrl+]` then `0`, for each machine's name and counts.

![This Mac and two linked Tade Servers down the left, standing in a project on one of them](https://raw.githubusercontent.com/mujacica/tade/main/images/machines.svg)

## Context-rich search

`ctrl+k` finds agents, files and lines in every worktree, documents and actions — and what is
*happening*, so `coverage` finds the agent raising it.

![Search: files and matching lines across projects and worktrees, each labelled with its project and agent](https://raw.githubusercontent.com/mujacica/tade/main/images/search.svg)

## Notes

Say *"remember the staging key rotates on the 1st"*. Notes are kept word for word, and agents are
given the ones that concern their work.

![A note being written: about this project or about everything, kept word for word](https://raw.githubusercontent.com/mujacica/tade/main/images/notes.svg)

## A remote control on your phone

Pair a phone by scanning a code: every agent in one list — what waits on you first, with its
answers, then what is working and for how long, and what finished — and beside it the one you
opened, its words as they are written, and the conversation with Tade. Filter it by project; the
queue, documents, changes, checks, reviews, terminals and settings are each a screen, and Ctrl K
finds any of them. Every device you pair is yours and acts as you; changing safety settings stays
at the machine. **Sign out** or `tade web revoke` takes it back.

![Tade's page on a laptop and then a phone: every agent in one list, the one waiting first with Allow and Deny, and an agent's own words beside it](https://raw.githubusercontent.com/mujacica/tade/main/images/away-page.svg)

`away` in the strip opens the **AWAY VIEW** panel: what is listening and who could reach it, the
code to scan, and every device paired, each with **Sign out**.

![The AWAY VIEW panel: on at its public name, the code with its https link, and the devices paired here](https://raw.githubusercontent.com/mujacica/tade/main/images/away-machines.svg)

## Models and accounts

Pick the model for the orchestrator and for new agents. Claude Code, Codex, Grok Build and OpenCode
sign in as themselves, and can run as more than one account — your subscription and your company's —
chosen per project. OpenCode reaches the ChatGPT, Copilot or OpenCode Go plan it is signed in to.
Settings › Accounts, here and on your phone, adds, signs in or switches one; each harness signs in
itself, so its token never passes through Tade.

![Accounts: each harness's own sign-in, a second Claude Code account one project runs as, and how much of each plan is used](https://raw.githubusercontent.com/mujacica/tade/main/images/accounts.svg)

## Extensions and MCP servers

Checks, Dependencies, Jev, Reviews, Sentry and Resources ship with Tade; yours go in
`~/.tade/extensions/`, off until you turn them on. An MCP server you turn on hands its tools to every
agent and the orchestrator, gated by Tade.

![The Extensions panel: the list down the side, and one in full — its tools, watches and settings](https://raw.githubusercontent.com/mujacica/tade/main/images/extensions.svg)

`ctrl+space` talk · `ctrl+k` search · `tab` next agent · `ctrl+n` new agent · `ctrl+t` terminal ·
`ctrl+/` orchestrator · `F1` every shortcut · `ctrl+,` settings

## Planned

- **Time from done to landed**, beside the cost per landed task on Evaluations (`evaluationsFrom`,
  `core/src/evaluations.ts`).

## Installing

One npm package, `tade-sh`; the command is `tade`. macOS and Linux (**Windows is not supported
yet**), Node ≥ 22.19 and git. Every machine runs its own Tade; one links to another only as a
Tade Server.

### On your Mac

```sh
npx tade-sh   # needs Node ≥ 22.19 (nodejs.org, mise or nvm) — nothing to install first, straight into setup
```

That runs Tade out of npx's cache, and the first time it is a short setup in the same terminal. To
keep it, install it: the one-liner installs `tade-sh` with whichever of npm, pnpm or bun you have and
prints the command before it runs it ([read it first](https://tade.sh/install.sh)).

```sh
curl -fsSL https://tade.sh/install.sh | sh
tade                                          # the window; the first time, a short setup
```

Or by hand: `npm install -g tade-sh`, `pnpm add -g tade-sh` or
`bun add -g --ignore-scripts tade-sh` (bun would otherwise compile a module that comes ready-built,
and fail without a compiler). Nothing is compiled and nothing asks you to approve an install script:
both native modules arrive ready-built, for macOS and for Linux with glibc 2.28 or newer, on x64 and
arm64 (not Alpine).
`tade setup --check` looks at the machine again whenever you like. Optional: tmux 3.2+ (agents that
outlive the window — install Tade for those rather than running it from npx, whose cache npm may
replace under them), whisper.cpp and ffmpeg (speech), `gh`. Any modern terminal runs it; it works
best in [Ghostty](https://ghostty.org).

### On a VPS

Any Debian or Ubuntu box you can reach over SSH, as an ordinary user with sudo:

```sh
sudo apt-get install -y git tmux                           # plus Node ≥ 22.19
curl -fsSL https://tade.sh/install.sh | sh
tade setup                                                 # over SSH: signs each harness in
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

### A Tade Server on your own cloud

A machine of yours — 4 GB of memory, Ubuntu 24.04 — becomes a Tade Server with one line, run as
root; it prints every command before it runs it, and opens no port:

```sh
curl -fsSL https://tade.sh/server | sudo sh -s -- --mode personal --quick-tunnel
```

On a cloud, paste [`examples/cloud/cloud-init.yaml`](examples/cloud/cloud-init.yaml) as the
machine's user-data, or apply the Terraform for
[Hetzner](examples/cloud/terraform/hetzner/main.tf) or [AWS](examples/cloud/terraform/aws/main.tf);
each lets in ssh from where you say and nothing else. The setup link it leaves in
`/var/lib/tade-server/setup-url` opens the desk, which gives it a name of yours.

The desk is the server's own page, behind your passkey: its Inbox, its agents and your
conversation with its Tade, the requests that came in from outside, and the laptops linked to it
down the side, each one's agents answered from there.

![Tade Server's desk on a laptop and a phone: its Inbox, a linked Mac Studio's agents with Allow and Deny, Intake, and the conversation with Tade](https://raw.githubusercontent.com/mujacica/tade/main/images/server-desk.svg)

### Linking a Tade Server

```sh
tade server link https://tade.example.com   # a code to approve at its desk with your passkey
tade server linked                          # the servers this machine is linked to
```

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
