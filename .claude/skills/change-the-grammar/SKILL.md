---
name: change-the-grammar
description: Add or change something you can say to Tade on its line — a verb in the grammar (park, steer, show, remember...) and what it does before the orchestrator sees it. Use when Tade should understand a new kind of sentence.
---

# Adding something you can say

Tade no longer listens or speaks: what is "said" is a line typed, or dictated by the phone's or
the computer's own dictation, into the line. The grammar is what answers it first.

Four files, in this order. The first two are pure and hold the judgement; the last two do the work.

| File | Role |
|---|---|
| `packages/core/src/intent.ts` | the grammar: a sentence becomes an `Intent` |
| `packages/core/src/resolve.ts` | which task it meant, when the verb needs one |
| `packages/app/src/grammar.ts` | carrying it out, and what is answered |
| `packages/app/src/app.ts` | what the window supplies so it can happen at all |

## Steps

1. Add the variant to the `Intent` union and parse it in `parseUtterance`. Keep the grammar
   **closed and small**: it exists so common sentences never reach a model, not to understand
   English. Anything it does not recognise already has a home — free text goes to the orchestrator.
2. Say what the verb needs: a task, a project, nothing. `resolveTarget` uses that to decide whether
   it can work out what you meant, and asking is always better than guessing.
3. Handle it in `Grammar.perform` (needs a task) or `act` (does not). Return the sentence that
   answers it.
4. If it needs something only the window can do — moving a pane, raising a terminal window — add an
   **optional** hook to `GrammarOptions` and supply it from `app.ts`. Optional because `tade chat`
   and the tests have no window: without the hook the verb must still answer honestly rather than
   claiming something happened.
5. Add utterances to the corpus in `packages/core/test/intent.test.ts`, including the ways people
   actually say it, the homophones a dictation will type (`bark` for `park`), and — just as
   important — a sentence that merely *mentions* the word and must not match it.

## Rules

- **Never guess between two tasks.** Ask. `resolve.ts` returns a question, and the surface asks it;
  a wrong guess carried out silently is the failure people do not forgive.
- **A bare "yes" can never do something destructive.** Anything irreversible needs its own distinct
  phrase, and there is a generative test asserting no ordinary sentence can reach one. If you add a
  destructive verb, it belongs in that set.
- **A yes or a no answers whatever was asked, so it is a command's only while one waits.** With none
  waiting it goes to the orchestrator. With one waiting and the orchestrator having spoken since (or
  still owed an answer) it goes to neither, and both are said (`core/src/either.ts`, for the line
  and the away view alike). Only `approve` and `deny` mean a command and nothing else.
- **Say back what it decided and why** (`→ park · checkout/stripe-v15 · "you mentioned it last"`).
  A wrong guess you can see is a wrong guess you can correct.
- **Never claim an effect you did not have.** If the window cannot show you something and the driver
  cannot raise a window, say where to look — do not answer as though it worked.
- **What you said is kept verbatim** where it is recorded: `intent_spoken`, notes, and the `said` on
  an approval. Never store a normalised or paraphrased utterance.
