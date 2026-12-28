---
name: add-persona
description: Write or change a persona — the words an agent is told first, chosen for a new task by where it came from — or change which persona an origin picks, or what a persona may say. Use when a kind of work keeps needing the same opening words, when a persona refuses something it should not, or when deciding whether a field belongs on one at all.
---

# Personas

A **persona** is a name, a title and the words its agent is told first. `personaByOrigin`
(`core/src/persona-origin.ts`) picks one for a new task by where it came from — a leftover started
from an agent's list is `follow-up`, a document is `researcher`, what a schedule, a watch or an outside request found is
`implementer` — and `personaSnapshot` writes it into the task file once (`TaskFile.persona`), so a
persona changed later never changes what a task already made was told. Nothing runs, nothing is
granted, and nothing waits on one.

| Path | What |
|---|---|
| `packages/core/src/personas.ts` | the told fields, the refused fields, and the rule |
| `packages/core/src/personas-builtin.ts` | the three Tade ships, as source |
| `packages/core/src/persona-store.ts` | where yours live, and `readPersonas` |
| `packages/core/src/persona-origin.ts` | which persona an origin picks, and the snapshot |
| `packages/workbench/src/persona-for.ts` | reading it when a task is made, never a reason one is not |

```
<TADE_HOME>/personas/active/<name>.md     ← yours, read in place of Tade's own of that name
```

Templates — stored plans a persona was folded into — went on 28 Dec 2026 with five personas only
they used and the orchestrator's persona proposals: none had ever been used.

## The rules, and what each one stops

1. **A persona may say what an agent is *told*; it may never say what an agent is *allowed*.**
   `PERSONA_RULE`, quoted everywhere it is enforced. `Told` is a strict object so a key nobody wired
   is an error, and the authority keys — `account`, `approvals`, `extensions`, `mcp`, `workspace`,
   `root`, `network`, `push`, a credential, which tools it may call — are refused **by name** with
   the reason, because "unrecognized key: account" teaches nobody why and somebody would add it.
   Every one of them takes the person's own words in `settingReach`. **A field opened to their words
   there does not make it a persona's**: a persona is chosen by a rule nobody re-reads, so a field
   here is authority arriving without anybody deciding it that time.
2. **It sets no start default.** A done rule, a document, a model or how hard it thinks are the
   task's own fields; a rule choosing them for twelve thousand tasks a month would be that change
   arriving without anybody deciding it, so `Told` refuses them.
3. **A body never decides the push mode.** `pushTold` is the one place that is said; a persona
   saying "do not push" lands in the same prompt as "push your own branch" and one of them is
   disobeyed. `personas.test.ts` holds Tade's own bodies to it.
4. **Never a reason a task is not made.** A persona that will not read, or a name nobody has, is a
   task made without one, and said as a warning (`persona-for.ts`).

## Changing something

- **A new told field**: add it to `Told` and `Persona`, and give it a reader in
  `composeAgentPrompt` in the same commit. A field with no reader is worse than no field. If it is
  authority-shaped, it goes in `REFUSED` instead, with the sentence somebody is told.
- **A built-in**: `personas-builtin.ts`, as source, which imports nothing so the release test can
  import it from the staged tree. Every one must read, and `personaByOrigin` may only name one that
  is there.
- **A new origin**: a branch in `personaByOrigin`, with the sentence that says why, and a test that
  it names a persona Tade ships.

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

`pnpm check`, and if the orchestrator's rules changed,
`TADE_UPDATE_GOLDEN=1 pnpm vitest run packages/orchestrator/test/golden.test.ts` — and read the diff,
because that golden is the thing somebody reviews.
