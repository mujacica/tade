---
name: add-template-or-persona
description: Write, check, publish or change a reusable workflow template or a persona — the start defaults a template stamps out — and change what a template may say, what it compiles to, or how far the orchestrator reaches into one. Use when work arrives the same way again and again, when a template refuses something it should not, or when deciding whether a field belongs on one at all.
---

# Templates and personas

A **persona** is a named set of defaults for a task's *start*. A **template** is a stored `Plan`
with holes in it. Neither is a running thing, neither grants anything, and neither has an engine of
its own: a template compiles to a `Plan`, `checkPlan` keeps it or refuses it, and the ordinary queue
is still the executor.

| Path | What |
|---|---|
| `packages/core/src/personas.ts` | the told fields, the refused fields, and the rule |
| `packages/core/src/templates.ts` | the schema, the validation, and the fill that makes a `Plan` |
| `packages/core/src/templates-store.ts` | the directories, publishing, and what immutable means |
| `packages/core/src/templates-dry-run.ts` | what would happen, and nothing happens |
| `packages/core/src/templates-builtin.ts` | the ones Tade ships, as source |
| `packages/workbench/src/templates.ts` | reading the real world, and stamping one out |
| `packages/cli/src/commands/templates.ts` | `tade templates` and `tade personas` |
| `packages/core/src/templates-edit.ts` | the form: `workflowFields`, `editWorkflow`, `addWorkflowStep`, `removeWorkflowStep`, `workflowPlaces` |
| `packages/app/src/panels/workflow/` · `wire/workflows.ts` | writing one in the window: `/workflows`, the list, the form, the preview, Publish |
| `packages/orchestrator/src/tool-host.ts` | `template/list`, `template/dry-run`, `template/use` |

```
<TADE_HOME>/personas/{active,proposed,rejected}/<name>.md
<TADE_HOME>/templates/{drafts,rejected}/<name>.yaml
<TADE_HOME>/templates/published/<name>/<version>.yaml     ← written once, never rewritten
```

## The five rules, and what each one stops

1. **A persona may say what an agent is *told*; it may never say what an agent is *allowed*.**
   `PERSONA_RULE`, quoted everywhere it is enforced. `Told` is a strict object so a key nobody wired
   is an error, and the authority keys — `account`, `approvals`, `extensions`, `mcp`, `workspace`,
   `root`, `network`, `push`, a credential, which tools it may call — are refused **by name** with
   the reason, because "unrecognized key: account" teaches nobody why and somebody would add it.
   Every one of them is in `settingReach`'s `never` subtree already. **A field leaving `never` there
   does not make it a persona's**: a persona is stamped out by a template nobody re-reads, so a field
   here is authority arriving without anybody deciding it that time.
2. **A prompt is literal.** Nothing is substituted into one — not an input, not a path, not a ticket
   body, and nothing ever reaches a shell, because there is no substitution function to reach one
   with. Everything derived goes in the task's **context file**, under `OUTSIDE_IS_MATERIAL`
   (`compose.ts`). A test asserts no filled value appears in any prompt. Break this and a form field
   becomes an instruction.
3. **A published version is immutable, and its personas are folded into it.** Publishing takes a
   snapshot; the draft goes on being a draft. The same bytes again is nothing, different bytes under
   the same version is **refused** naming the version to bump to, and the snapshot carries **no
   clock** — the hash has to be a pure function of the content or none of the above means anything.
   This is where this slice overrules the research it was written from, which made publishing `mv` into `active/`:
   that leaves the published thing editable, so a run's provenance would be a lie.
4. **Publishing is a person, at this machine or on the Desk with a passkey for that press.** There is
   no `template/publish` method and no tool; the Desk publishes only the bytes it showed in full
   (`expect`, `wire/web-plain-whole.ts`). The orchestrator lists, dry-runs and uses what is **already published**; a
   draft — including one somebody imported or was sent — is not that, and `dryRunTemplate`'s
   `drafts` flag is passed only by the CLI.
5. **Nothing starts.** `useTemplate` makes the tasks through `tade.planTasks` and then parks every
   one. A person picks them up and the queue takes over. A template that made unparked tasks would
   be a stored shape that starts agents.

## Writing one

```yaml
template: bug-repro-fix-review   # == the file name
version: 1                       # bumped on every publish; written into every task it makes
title: Reproduce a reported bug, fix it, and have the change read by somebody else
project_input: project           # WHICH INPUT names the repository — never a literal
said_input: summary              # which input is the request, verbatim: becomes the plan's `said`
name_suffix: ticket              # which input is put on the end of every task name
inputs:
  project: { kind: project }
  ticket:  { kind: slug }
  summary: { kind: text }
  report:  { kind: document, required: false }
agents:
  - name: fix
    persona: implementer
    prompt: Reproduce it, then fix the cause.      # literal, always
    touches: [src/export.ts]
  - name: read
    persona: reviewer
    after: [{ agent: fix, why: a change is read by somebody who did not write it }]
```

Then: `tade templates check <name>` → `tade templates dry-run <name> -i …` → `tade templates
publish <name>`. **A template that will not dry-run cleanly against the real tree is not one to
publish** — a human rule, so it is said where a human is deciding (`check`'s own output and here),
not in the suite, because nothing mechanical can check it against a tree nobody has named yet.

- **`name_suffix` is all but required.** Without it a template can be used once: a task name is
  never used twice, and the second use is refused by `guardName` with nothing to say about why.
  `templateProblems` warns.
- **An input's kind decides where its value may go.** `project` routes, `slug` builds a name, `text`
  becomes `said` and is refused if it has a newline in it, `document` goes **only** into every task's
  context file. What came from outside is always a `document`.
- **`race: true` makes its agents a race** (`core/src/race.ts`): the same prompt to each, none
  waiting on another, 2 to 4 of them, a `name_suffix` to call the race by, and every entrant in a
  worktree of its own whatever the project says. A template names no harness, so a stamped-out race
  is one route against itself; `tade_race` is where entrants are named. The built-in `race` is it.
- **A replay is a plan too, and never a template's** (`core/src/replay.ts`, `Plan.replay`): one
  agent per landed task, told that task's own words verbatim as both `said` and `prompt`, each with
  `from` — the commit its original began on, which `startFrom` honours over anything it waits on —
  `done: committed`, a worktree each whatever the project says, and `after` chaining them a few at a
  time. `replayProblems` refuses one that begins nowhere or is a race too. Its entrants are never
  pushed (`TaskFile.replay`, read by the agent's prompt as `push: never`).
- **A done rule may be given per workspace** — `done: { worktree: committed, checkout: said }` —
  which is what lets one published template be used in both kinds of project. `checkPlan` refuses
  `committed` and `merged` in a shared checkout; this is how a template covers both answers rather
  than picking one.
- **A document is handed over by path, not described.** `reads: [research]` puts the actual
  `producesPath` in the reader's context file. It is refused if it names an agent this one does not
  wait on, or one that produces nothing.
- **Across repositories, every mapping is explicit.** Reference a second `project` input and *every*
  agent must name its own — the template-level mirror of `checkPlan`'s rule, caught at check time
  rather than at use time.

## The deadlock, because it is the one shape that looks fine and is not

> A tester commits a failing test, and the project's checks have to pass to commit.

That agent never finishes, so everything waiting on it never starts. `leaves_checks: red` declares
the expectation, and `templateProblems` **refuses** it together with `done: committed`/`merged`,
naming both ways out: hand the failing reproducer in as a `document` input, or make reproducing and
fixing **one coherent agent**. `bug-repro-fix-review` takes the second, which is why it has no
separate `reproduce` step. An agent expected to leave the checks red that nothing waits on is
refused too — nothing would make them green again.

Declared and not sniffed, like every other capability here: a rule that read intent out of a prompt
would be a rule that is wrong twice a year and silent about it.

## Writing one in a form, which is a list and never a canvas

`/workflows` opens the editor: the templates and their steps down the left, a form for whichever
one you are on down the right, and under it the resolved tree. The comparison that decided this:
a node canvas expresses a DAG natively and costs a layout engine, drag, hit
testing, zoom and an undo of *geometry*, and positions are noise in every diff; a template
has three to five steps with one shape, and a canvas is for a graph you do not already know.

- **Every edit is a `Template` in and a `Template` out** (`templates-edit.ts`, pure), so the form
  and `tade templates check` run the same validator and a form can never accept what publishing
  refuses. The form may hold an invalid intermediate shape on purpose — refusing every one would be
  a form you could not get from one valid template to another in — and `templateProblems` is what
  refuses the publish.
- **A dependency is a tick beside the step it waits on, with the reason beside the tick**, because a
  wait with no reason given is the one thing `checkPlan` can tell you nothing useful about. The
  preview marks one.
- **Renaming a step rewires every wait on it.** A rename that left them behind makes a plan that
  waits on a step that does not exist — refused, after the file was already written.
- **A prompt of more than a line is not edited here.** A governing instruction is prose and a
  one-line field is where prose goes to die: the field says so and the edit is refused, because a
  field that quietly dropped every line after the first would be a form that edits an agent's
  instructions by deleting them.
- **No draft is the ordinary state, not an error.** Every template Tade ships has none, ever, and
  neither has one somebody only published — so whatever reads a draft (`readDraft`) falls back to
  `readPublished` on `missing` and shows that version read only, every field `off` with the reason.
  The window used to say `there is no draft at …/templates/drafts/<name>.yaml` for both shipped
  ones on every machine. A draft that is there and **will not read** is never `missing`, and is said
  rather than hidden behind the published version.
- **Saving rewrites the draft file**, so a comment in it is not kept — said in the file's own header
  (`draftYaml`) rather than discovered. `writeDraft` writes drafts by absence: the path is the
  drafts directory and nothing passed in can move it.
- **Publishing is a person's, and it asks.** The page calls `publishTemplate`, the same door the
  command calls, so immutability, the validation and the personas folded in are one implementation.
  Nothing the orchestrator can reach writes, publishes or rejects a template.

## Changing something

- **A new told field on a persona**: add it to `Told`, to `Persona`, to `resolveAgent`, and give it
  a reader in `fillTemplate` in the same commit. A field with no reader is worse than no field.
  If it is authority-shaped, it goes in `REFUSED` instead, with the sentence somebody is told.
- **A new template field**: `Template`/`TemplateAgent`, a rule in `templateProblems`, the fill, and
  `snapshotYaml` — which is built field by field in a fixed order **on purpose**, because the hash
  of that text is what immutability is measured against and key order deciding whether a version
  "changed" would make the promise depend on which YAML library was installed.
- **A built-in**: `templates-builtin.ts`, as source, and the tests assert every one reads, holds
  together and makes a plan `checkPlan` keeps — in a worktree project *and* a shared checkout.
  Source constants rather than files because the staged tarball copies only tracked files and
  renames nothing but `.ts`, and because bytes in the source cannot be edited under a run.
- **A new orchestrator reach**: read `add-orchestrator-tool` first, and then ask the question this
  file is mostly about — whether the act is a person's. Writing, publishing and reaching a draft are,
  and they stay enforced by there being no method rather than by a check inside one.

## The orchestrator's personality is not a persona

`orchestrator.personality` (`core/src/personality.ts`) is how the one you talk to *sounds*:
`PERSONALITY_RULE`. It shares the name's spirit and none of its code, because the orchestrator has
no task start to default. It is a section of `composePrompt`, placed **before `RULES`** so the rules
have the last word, and **vanilla renders nothing**, so the instructions stay byte-identical and
nobody's conversation is re-cached for a feature they never chose.

- **Built-ins are source, and nobody writes one.** Prose in the instructions is the shortest path to
  "you may approve things". A learned one is counted traits rendered by code, never free text.
- **`PERSONALITY_PREAMBLE` comes from Tade and not from the personality**: the first sentence is the
  plain finding (it is what gets spoken), unknown stays unknown, and anything written for somebody
  else stays plain. **There is no swearing** (the person's call, 2026-12-16): a censored one at most,
  and `speakable` drops it from anything spoken, so that part does not rest on a prompt.
- **A new one**: add it to `PERSONALITIES`, `PERSONALITY_ABOUT` and `VOICES`, and it joins
  `PERSONALITY_CASES` in `live.test.ts`. Run that test (`TADE_LIVE=1`): it is the only evidence that
  a voice did not bend which tool gets picked.
- **`you` is counted, never written** (`personality-you.ts`). It's built from the journal's `said`
  lines only: the person's own words to the orchestrator, never an agent's terminal or a note. What
  is kept is traits plus at most eight phrases made only of `COMMON` words and used on
  `PHRASE_MIN_DAYS` different days, so no name, path or number survives. `renderYou` turns that into
  fixed sentences. The profile is recounted only at a fresh start (`keepYou`, wired in
  `cli/src/orchestrating.ts`), so it never moves the instructions mid-conversation.
  `orchestrator.learn_you` is `never`: only the person decides what is read about them, and off
  deletes the file. A server's per-user profiles, and erasure reaching them, are not built.
- **Switching it** is an `asked` setting, so the person's own words have to name it. It restarts the
  orchestrator on its conversation between turns (`wire/keeping.ts`), which reads the whole
  conversation again once. That cost is said in its `means`.

## Then

`pnpm check`, and if the tool list or the orchestrator's rules changed,
`TADE_UPDATE_GOLDEN=1 pnpm vitest run packages/orchestrator/test/golden.test.ts` — and read the diff,
because that golden is the thing somebody reviews.
