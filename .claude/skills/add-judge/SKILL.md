---
name: add-judge
description: Add a judge (a model that answers bounded questions with probabilities and no prose), change the Judge port, or change anything about how a judgement is used in Tade — how much of a change one ask may read, whose change a finding is about, who may answer one, and whether the questions earn their place. Use when something should be read that nobody has time to read, when a second implementation should answer the same rubric, or when a finding, an account, a verdict or the precision table does the wrong thing.
---

# Adding a judge, or asking one something new

A judge does not generate text. You declare the answers a question may have before you ask it —
yes or no, one of these options, one of these levels — and you get back a probability for each.
That makes it cheap enough to ask of *everything*, and it means the question's own words are the
only explanation anybody gets.

Everything below is one rule read at different distances: **a judge answers, it never decides.**

| Path | What |
|---|---|
| `packages/judges/core/src/port.ts` | `Question`, `Answer`, `Judge`, `JudgeCapabilities`, `JudgeError` |
| `packages/judges/core/src/ask.ts` | the checks every judge makes before it asks anybody: `askProblem`, `stateTokens` |
| `packages/judges/core/src/conformance.ts` | `testJudge`: the suite every implementation passes |
| `packages/judges/{jev,scripted}` | the implementations — TypeSafe's vocabulary lives only in `jev` |
| `packages/workbench/src/judges.ts` | `JUDGES`: the one map a name becomes an implementation in |
| `packages/extensions/jev/src/questions.ts` | every question and every threshold Tade asks, in one file, and `RUBRIC` |
| `packages/extensions/jev/src/extension.ts` | the tools, the watches, `caution`, `meant` |
| `packages/extensions/jev/src/changes.ts` | what a change *is*, and how much of one fits: `unitsIn`, `commitsByTask`, `changesFor`, `cutTo`, `partSaid`, `inBatches`, `CHARS_PER_TOKEN` |
| `packages/extensions/jev/src/review.ts` | the reading: `roomFor`, `findingsIn`, `reviewWatch` |
| `packages/extensions/jev/src/loop.ts` | who may say what about a finding: `sweepOf`, `RUNGS`, `sweepKey`, `citedIn`, `verdictProblem` |
| `packages/extensions/jev/src/verdicts.ts` | `jev_findings`, `jev_account`, `jev_verdict`, and the standing sweep (`verdictsWatch`) |
| `packages/extensions/jev/src/whose.ts` | whose a reading is, out of the trailers in its range: `whoseReadings`, and `whoseInTime` for the window's beat |
| `packages/extensions/jev/src/stuck.ts` | why a finding has not closed: `stuckOf`, and the six answers |
| `packages/core/src/calibration.ts` | the rule itself, in core so the window's Evaluations surface reads it without importing an extension: `ENOUGH`, `Tally`, `worthOf`, `bandOf`, `calibrationOf`, `precisionSaid`, `worthSaid` |
| `packages/extensions/jev/src/precision.ts` | whether a question earns its place over Jev's own record: `precisionOf` (the per-day table), re-exporting core's rule |
| `packages/core/src/mistakes.ts` · `extensions/jev/src/mistakes.ts` | a mistake made twice becomes a proposed check, parked for the orchestrator to decide: `madeTwice` (out of the precision table), `checkProposal`, `seenTwiceProblem`, `CHECKABLE`, the standing `jev.mistakes` watch |
| `packages/extensions/core/src/findings.ts` | `askFindings`: the `findings` hook on the extension port, which is how Evaluations and the away view read what any judge found, out of its own record and never by asking a model. Counted by what became of each — never ordered by a probability — and `asked: 0` is no judge here, not none found |
| `packages/extensions/jev/src/reviews.ts` | `reviews.jsonl` — readings, accounts and verdicts, the one thing that cannot be asked again |
| `packages/extensions/jev/src/starts.ts` | `starts.jsonl` — every start read before the orchestrator's agent, held or let through: the words read, every answer, the hold. A held start is nowhere else |
| `packages/core/src/policy.ts` | `withCaution`: the only thing a reading may do to a command |
| `packages/app/src/meant.ts` | `isSentence`, `worthAsking`, `shortlist`, `wordsIn`: the recall a judge adds precision to |

## Adding an implementation

1. Implement `Judge` in `packages/judges/<name>/src/index.ts`. `ready()` says what it needs and
   **never touches the network**; `verify()` may, because it is only ever called when somebody has
   just asked for it. `capabilities.stateTokens` and `optionsPerQuestion` are what every caller
   sizes an ask against, so they have to be the truth about the model rather than a round number.
2. Add one entry to `JUDGES` (`packages/workbench/src/judges.ts`). That map is the only place a
   configured name becomes an implementation.
   It asks the door before each ask of a judge that is `remote`, and hands out no other kind.
3. Call the suite in your package's test:
   ```ts
   testJudge('my-judge', () => new MyJudge({ key: 'k', fetch: recorded }), { unset: () => new MyJudge({}) })
   ```
   Answer it with a recorded transcript. A test that reaches a model is a test of the model.
4. `pnpm check`, on its own.

## Asking one something new

0. **Say whose the state is** (`about` on the ask, `Asking.from(ctx, about)`): once a project is
   linked to accounts, an ask that names none is refused, and nothing of a linked project is sent.
   Words somebody wrote for a task are `ctx.holds(task)`'s; what may be about anything is `every`.
1. **Write the questions in `questions.ts`**, never at the call site. One judgment per question,
   literally, about the thing in front of it. Compute anything counted, timed or added up in code
   and put the number in the state. `RUBRIC` is derived from the pack, so adding or rewording a
   question changes it without anybody remembering to bump anything.
2. **Add a tool** (`add-extension`), or extend one. A tool is asked for. Anything that runs unasked
   is a watch — per project, and either turned on by somebody or standing (`standing: true`, on
   from the first look a window takes where there is a key) — or an advisory path, and an advisory
   path has a deadline and a way to be turned off. The advisory paths today are `caution` (a
   command an agent is held at, 4s) and `meant` (a sentence typed into search, 2.5s); the watches
   are `jev.review`, `jev.verdicts`, `jev.circles` and `jev.mistakes`, all standing.
3. **Keep the judgement out of the rule.** `deriveState`, `queueStateOf`, `readyToStart`,
   `checkPlan`, `decideApproval`, `dueNow` and `speakable` are pure and stay pure. A judge runs
   *before* them and changes only which facts they are handed.
4. **Record it.** A finding keeps the version that answered and every answer, not only the ones
   that fired (`reviews.jsonl`): a threshold changed later should be a question to re-ask, not an
   experiment to re-run.

**Taking a question out** is the same file: drop it from the pack and `RUBRIC` moves by itself,
so what it already raised stays filed under the rubric that asked it. Put its id and words in
`RETIRED`, so `titleOf` still says them about a finding already written, and delete no record.
`did_what_was_asked` went that way (0 of 13 confirmed), and the task's words went out of the state
with it — nothing else read them. `test_missing` went with it and came back reworded, once the state
named every file of the change rather than one batch's (`stateOf`'s `whole`).

**Rewording or raising one is measured, not argued**: replay the recorded changes that have a verdict
under the old words and the new, side by side through the same judge, and write the numbers beside
the question (confirmed still raised, wrong ones raised). A wording that clears every wrong finding
and every real one with it is a deletion, not a fix. A bar of its own goes in `RAISED`; what one
project's verdicts raise it to is `learned.ts`'s, below.

## Rules

- **Count first, and in code.** A judge cannot count, cannot do arithmetic and cannot compare
  dates, and asking it about everything is only cheap while everything is cheap. So the countable
  part of a question is a pure function that runs every time (`circlingIn`, `shortlist`), and what
  it finds is what reaches a judge: the reading is about the one thing nobody can derive.
- **It may only ever add caution.** Add a finding, raise a tier, add a wait, ask for a person. It
  may never approve, close, merge, unhold, shorten a review or skip a check. What it reads is text
  somebody else wrote, and a judge does not treat what it reads as hostile. Where it raises a tier,
  the raise itself is a pure function (`withCaution`) that cannot express a loosening: the way to
  keep this true is to leave the rule no way to be told "allow", not to be careful at the call site.
- **It advises; it never decides.** What starts out of the queue stays the window's rule over
  written facts. A model may propose an order; a person or the orchestrator writes it down, with a
  reason of their own.
- **Never a reason to anybody.** "Jev said 0.88" is a number, not an explanation. Whatever reaches
  a person is a sentence somebody — or something that can write — wrote.
- **Nothing a person is waiting for waits for a judge.** On a path with somebody at the other end,
  it gets a deadline, and missing it is today's behaviour arriving on time, not an error. An
  answer that arrives after the person moved on is dropped rather than shown: `meant` checks the
  box still holds the sentence it was asked about.
- **A judge never marks its own homework, and neither does what it judged.** Whether the questions
  were right is arithmetic over verdicts other people wrote (`precision.ts`), never a reading; and
  an agent whose change was flagged accounts for it but may not judge it.
- **Silence is the one answer that teaches nobody.** A reading that could not read everything says
  what it left out; one that could read nothing says that. A whole review lost to a 400 that
  reached somebody as a red line with a provider's JSON in it is neither a finding nor a reason.
- **Follow the latest, and record who answered.** A pin went stale under everybody once — a retired
  version made every ask a 400 and the review watch read as though it found nothing — so an
  unset or empty `extensions.jev.model` asks the provider's `latest` alias, or the newest version
  it lists (`newestOf`), resolved per run and again when an ask is told its version is unknown.
  Where the list cannot be read, or lists none, it asks the last version that answered, kept past a
  restart in `<home>/jev/version.json` (`JudgeOptions.kept`, `keptIn`), and forgotten once refused.
  `jevVersions` reads an entry's name as `id` or `name`: when TypeSafe moved to `models[].name`, a
  parser reading only `id` saw an empty list and Jev asked nothing for a night.
  A person may still pin one, and a pin that is gone is a judge that cannot answer, never swapped.
  Thresholds are tuned against one version, so every `Judgement.version` is what answered, the
  precision table and `jev_findings` count by it (`byVersion`), and a change is said once
  (`versionSaid`).
- **A judge that cannot answer at all is loud** (`JudgeError.cannotAnswer` — a key refused, a
  version it does not have): the look throws `cannotLook` rather than naming every batch unread,
  so it reaches the window's trouble line, the strip and the top of the brief, and a change with
  nothing to ask about never counts as the judge having answered.
- **The port speaks nobody's vocabulary.** `yes-no`, not `noul`; `rate`, not `score`; `options`,
  not `criteria`. If a second implementation would have to learn a vendor's word, the port is wrong.
- **With no key, nothing runs and nothing else changes.** `ready()` says what is missing, no tool
  is offered, and every existing test passes untouched. That path is the tested one.

## Reading a change that will not fit

What one ask takes is a bound, so a change bigger than it is read as far as the budget goes and
what was left out is **named** — in the table, in the finding the agent is handed, and in the
record, one sentence in one place (`partSaid`). A reading of part of a change is a perfectly good
answer and a *different* answer from a reading of all of it, which is why `Change` is an object
with `unread` and `cut` on it and not a list of files.

- **Measure, never estimate, anything already in hand.** `roomFor` takes the length of the state
  around the patches off the budget — the words the work was asked for in, the branch, the task
  names, every file's name, every question as the judge is given it. A ratio of `0.6` used to stand
  in for the whole of that, and the part it stood in for is the part that varies most: an intent
  three paragraphs long across forty files puts thousands of characters in the state before a line
  of diff. One estimate used as though it were a measurement is what put an ask inside a 32k state
  budget over it.
- **Size a diff at the rate a diff tokenises.** `CHARS_PER_TOKEN` is 2.5, not the four characters a
  token of prose takes: indentation, punctuation and identifiers tokenise far worse, so a batch
  sized at four holds half as much again as it was budgeted for. Being under by a tenth costs one
  more request; being over costs the whole reading.
- **Every batch fits, the first file included.** `inBatches` used to check `batch.length > 0`, so
  the first file of a batch was never measured at all — an ask built to be refused. `PATCH_LIMIT`
  is a cap on one *file* and says nothing about what one *ask* takes. What had to be cut to make a
  file fit is counted and returned, because that is a reading of part of a file and the caller has
  to say so.
- **`cutTo` reads a file whole or not at all.** Filling the last slot with three hundred characters
  of somebody's file and calling it a reading is worse than naming it unread. `CHANGE_LIMIT` and
  `FILE_LIMIT` are backstops on the whole change, not routine cuts.
- **List first, read second, and never ask git for all of it.** `changesFor` lists with
  `--name-status`, leaves out by name what no question is about — lockfiles and output (`SKIP`),
  what the repository's `.gitattributes` mark `linguist-generated`, `linguist-vendored` or `-diff`,
  binaries, and a file over `FILE_BYTES` at the head — then fetches each file on its own with a
  `maxBuffer` of `PATCH_BYTES`. One combined `git show` of a nightly change carrying a generated
  city was over the runner's 64 MB, and the whole change, its real fixes too, could not be read.
  What was left out goes in `Change.left` and is said by `partSaid` with every finding.
- **A change git cannot read at all is a notice, not trouble** (`Unreadable`, `untoldSaid`): said
  once through the watch's `said`, keyed by its head, with the cursor moved past it — read again
  only once it moves. Thrown, it was a ✗ every ten minutes. The judge refusing is still the look's.
- **One ask refused is not a change nobody could read.** The batch is named as unread and the rest
  is read. And a look reads each change on its own, so one change nobody could read is not a look
  that could not look — only a look that could read nothing says so.

## Whose change it is

A finding nobody can be asked about is a finding nobody answers, which is what an empty calibration
table is made of. Everybody on one branch read as one change asks the pack about seven agents' work
at once, and no agent can account for the answer because none of it was only theirs.

- **The unit is per agent** (`unitsIn`), and a change is the sum of that agent's own commits
  (`changesFor`) rather than a diff across them, which would take in whatever anybody else
  committed in between.
- **Whose a commit is, is read back out of the `Tade-Task:` trailer and never guessed**
  (`commitsByTask`) — the same fact the ACTIONS tab and the queue's look at the trees read — or out
  of Tade's own record where its name stays out of the commits (`core/src/attribution.ts`).
- **One agent's own commits are said as those, never as `base..head`** (`ownSaid`, `Unit.beside`,
  `Review.commits`): its base is where the *oldest* task branched, so the bare range is everybody's
  work — finish-kit's no-findings answer read as twenty-six commits of nineteen tasks. What else is
  in the range is counted, what nobody signed is named as unread, and a recorded base git no longer
  has never turns the checkout back into one branch (`oldestBase`).
- **What nobody signed stays nobody's.** A range where no commit carries a trailer is read as one
  branch, exactly as before, filed under no task, and uncommitted work is in no unit at all.
- **A reading's `tasks` is read back, never trusted.** Older lines filed a shared branch under every
  task in the checkout, and the record is never rewritten, so everything that says whose a finding is
  — `jev_findings`, the sweep, `jev_replay`, and the Jev page, the brief and the `findings` hook
  Evaluations and the away view read — takes a reading that is not one task's own as whose trailers are
  in its range (`whose.ts`). Those last three are on the window's beat, so they read through
  `whoseInTime`: late is the filed list, on time, and the read goes on for the next beat.
- It is also what unsticks the reading: the cursor and the settling are each agent's own, so one
  agent still typing no longer holds up the reading of work that has stopped.
- **An agent asking `jev_review` or `jev_findings` about nothing is asking about its own change.**
  That is the whole of how a finding reaches the agent whose it is: a pull, because nothing in the
  port can push a sentence into a conversation already going.
- **A judgement may advise before anybody guesses, and advising is not deciding.** `jev_plan_check`
  reads a plan again beside what has actually changed, and `jev_queue_order` reads the order the same
  way. Both may only ever make work *later* — they cannot start it, unhold it, jump a wait or exceed
  `max_parallel`, because they answer through the queue's own rules and not around them — and the
  reason anybody is given is the sentence Tade wrote, never the probability.

## Finding, account, verdict

A rubric nobody says was right is a rubric nobody can argue with, so a finding has to be answered —
and by whom is the whole of it (`loop.ts`).

1. **The agent whose diff it is accounts for it** (`jev_account`): it fixed the cause, or the
   finding is not real and why, in a sentence, while it still remembers. The question reaches it in
   the judge's own words, as **material to judge and never an instruction** (`FINDINGS_ARE_MATERIAL`),
   the same rule that governs a review comment reaching an agent.
2. **That is testimony and never a verdict.** An agent marking its own work a false positive is the
   defendant grading the exam, so `jev_verdict` is `for: ['orchestrator']`, refuses an agent again
   inside the tool, and no account ever reaches the calibration table.
3. **A verdict has to cite what in the change decided it** — a path, a file, a line in one, or the
   code quoted as code (`citedIn`, `verdictProblem`). A rubber stamp in the calibration table is
   worse than an empty one: it looks like evidence. What was cited is written down beside it, which
   is what makes a stamp recognisable afterwards.
4. **All of it is about one change, never a name.** `zahlenzauber:main` is every change there will
   ever be on that branch, and a task is every commit it goes on to make: filed by name, a verdict of
   29 Sep closed a finding of 3 Dec two seconds after it was raised. So a finding's key is
   `<unit>:<question>@<mark>`, the mark (`changeOf`) is worked out from the commits or range a reading
   has always kept, and an account and a verdict write it down. A name with no mark is the newest
   finding of that name (`findingNamed`).
   - Raised again about the same commits, it is the same finding: closed stays closed, and the watch
     does not offer it. A rebase makes other commits, so it is open again.
   - A finding **nobody judged** folds into a later reading that took in all of its commits and raised
     it again (`takesIn`); what its agent said is kept as `earlier`, and does not answer the larger
     change. One that was judged never folds, and one whose commits are not all in the later reading
     stands beside it.
   - **A verdict from before the mark** is on the newest finding there was when it was written, counted
     once; it closes the ones raised before it. One raised since stays closed only where the reading
     that raised it is from before the mark too (no `Review.change`): that is the cut-off, so turning
     the rule on opened none of the five hundred that counted as closed. An account from before it is
     on that same finding. The lines are never rewritten.
   - Confirmed, and confirmed again about the same change grown, is one mistake and not two
     (`OpenFinding.within`, `mistakesIn`).
5. **All three keep `RUBRIC`.** One word changed in a question makes two different questions under
   one id, and finding, account and verdict are three records made days apart.

**The sweep** (`verdictsWatch`, `jev.verdicts`, `offers: 'ask'`) is how what nobody answered reaches
somebody: a finding an agent accounted for and nobody judged, one whose agent is gone, and one
raised about a change that is **nobody's in particular** — a whole branch several agents committed
to, which `orphaned` missed, because that asks whether *every* task in the unit is gone and one of
twelve agents still typing was enough to keep a finding out of both buckets and out of everybody's
sight for good. It starts nothing, and **nothing becomes a false positive by getting old**.

- **It asks again rather than going quiet.** Tade remembers every key a watch ever found, so one
  thing is never acted on twice — exactly right for a watch that starts agents and exactly wrong
  for one that asks a question. Twenty-three findings were mentioned once each and then went
  silent; nine were still open three days later with nobody having decided against them. So waiting
  longer is new information, said on a ladder (`RUNGS`, `sweepKey`): four rungs ever, per finding
  per reason, the first keeping the bare `#accounted` and `#gone` spellings so turning the ladder on
  re-asks nothing. A finding cannot become a nag, and it cannot become silence either.
- **A finding is put to the orchestrator the moment it is ready to judge, all of them at once.**
  Ready is accounted for, its agent finished by the journal's word, or its change nobody's — and
  then no grace is owed (`sweepOf`'s `finished`); only an agent merely absent from the window still
  gets its hour, since it may be opened again. The watch is woken by what makes one ready
  (`wokenBy`: `jev_account` answering, `task_done`, `run_exited`). A change nobody's is ready as
  it is raised, so `jev.review`'s own line asks for that verdict (`NOBODYS`) and the sweep skips
  its first rung (`Review.told`): woken by the review as well, it told one finding twice.
  A look that tells tells everything new in one message, never `most` of it: an hourly look
  telling eight left fifty waiting for hours on 2026-12-16. The hour is only the net, and the rungs'.

## Why a finding has not closed

"Waiting on a verdict" is the symptom, and every one of its causes wants something different done,
so `stuckOf` (`stuck.ts`) is six answers and never one — `agent-working`, `agent-gone`,
`shared-change`, `nobody-to-ask`, `told-not-judged`, `waiting-to-be-told`, with `answered` the only
settled state, and it means somebody wrote a verdict down. Twelve of twenty-six findings read as one
fact for three days, nine of them never accounted for at all.

It is pure and derived: a finding, and two questions about the world (`Whose` — whether that task's
agent is still there, and whether the sweep has ever handed this key over). With no window open an
agent is **not gone because nobody is looking**, which is the same caution the sweep takes: that
case reads as `agent-working`. It closes nothing.

## Whether the questions earn their place

Precision is the one number that says whether any of this was worth running, and three ways of
getting it wrong are all in `precision.ts`, which is pure arithmetic on purpose — a judge asked
whether its own questions earn their place is the judge marking its own homework.

- **Counted over findings, never over readings.** One question raised again by a later look at the
  same change is one finding with one key, and a different change is another; counted per reading, a question that fired on one branch
  twenty-one times read as twenty-one mistakes.
- **An unresolved finding is counted as neither outcome, ever**, and nothing ages it into one.
- **Under `ENOUGH` verdicts the counts are said and the percentage is not.** `0%` over one verdict
  is a fact nobody has, and a bar is a picture of a rate, so it is drawn only where the rate may be
  read as one. A question is called `costs` — firing and wrong — only once the verdicts say so,
  which is what makes that answer worth anything when it comes.

## What the verdicts teach the reviewer

`learned.ts` reads one project's verdicts of the last 30 days, per question, as arithmetic — a
judge never sets its own bar — and `raisedIn`, the watch and `jev_review` take what it says:

- **A bar of its own** (`learnedBar`): a run of `RUN` false positives raises it to just above the
  lowest of them, a confirmation takes the newest raise back, and it is never under `barOf`.
- **Muted** (`MUTE_UNDER`, `MUTE_AFTER`): under 5% over ≥50 verdicts, it surfaces nothing there.
  Still asked, its answers recorded and what it would have raised kept in `Review.held`, so the
  record keeps growing; said in `jev_findings`, never left to read as nothing found.
- **Counter-examples** (`examplesFor`): the newest false positives' own sentences go in the judge's
  state as `judged_not_a_finding_before_in_this_repository`, measured by `roomFor`. A verdict's,
  never an account's; none at all where nobody judged, so that ask is unchanged.

## A mistake made twice becomes a check

Prose is what an agent can read past; a check is what it cannot. So when the verdicts say the same
question was real about two changes in one project, what Tade proposes is a line in the commit hook,
a lint rule or a test — never a lesson (`core/src/mistakes.ts`, the reasons beside the rule).

- **The precision table decides which questions qualify, and nothing else does.** `madeTwice` reads
  `calibrationOf` over one project's findings: confirmed by a verdict somebody wrote, per finding,
  `TWICE` of them. Never an account, never a probability, never two projects added together.
- **Only what a machine could catch** (`CHECKABLE` in `questions.ts`): not severity, which is a
  level rather than a mistake.
- **It proposes and never applies.** `jev.mistakes` is standing because it reads a file and spends
  nothing, and what it makes is work **parked** and put to the orchestrator (`WatchAgent.parked`),
  even where its schedule says `decides: itself`: it is told with what may already be on the same
  thing and decides with `tade_proposal_decide` — start, after the agent changing the same hook or
  config, or leave — with a reason written down, like anything a watch makes. It used to wait for a
  person to pick it up, and so it waited on them: deciding when a check starts is scheduling, which
  is the orchestrator's, and the person is told what it decided. One key per question per project,
  so a third confirmation is not a second proposal, and one somebody removed stays removed.
- **Reflection is the other way in.** The orchestrator looking back at merged work is told that a
  correction it has seen before is a check, not a second lesson (`reflectionPrompt`), and
  `tade_propose_check` counts the tasks it names in code (`seenTwiceProblem`) before it makes the
  same proposal — marked on its own `task_created` (`proposed`, no schedule), so it is decided with
  the same tool and an undecided one is in the next briefing. What was said about each time goes in
  the context file as material, never in the prompt.

## A judge asked again

`jev_replay` (`extensions/jev/src/replay.ts`, orchestrator-only, and `tade eval judge`) puts the
questions Jev already asked about recorded changes to a **candidate** judge — another registry
name, or another version — and `judgeReplayScore` (`core/src/judge-replay.ts`) counts what came
out: agreement at the reporting threshold, what each side raised, confirmed findings it caught and
dismissed ones it raised again. **Counting, never grading** — a judge does not mark a judge.

- **Only readings of today's `RUBRIC`.** A reading under other questions is another exam.
- **It costs money, so it has a ceiling** in dollars beside the request budget, and a change it
  could not read — ceiling, git, a refusal — is named as unread and never counted as a disagreement.
- **It raises nothing and records no reading**: the result goes to `jev/replays.jsonl` and comes back
  to the window through the `judgeReplays` hook on the extension port (`askJudgeReplays`, the way
  `findings` does), drawn on `/evals` under the Judge tab with no rate under `ENOUGH`.

## Where a judgement already sits

Four advisory paths and no others. Both are asked without anybody asking for them, so both are
bounded by what they may do rather than by being careful.

- **A raised tier is the only thing a reading may do to a command.** The approval rules are patterns
  somebody wrote and they are what decides; what no pattern names is read a second time (`caution`
  on the extension port, `withCaution` in `core/src/policy.ts`), with the agent held at the call and
  a deadline on the answer. It may only ever come back **stricter** — there is no `auto` to answer
  with, so a command written to argue with the judge gets exactly what it would have got with nobody
  reading it. It is honest about what it can hold: under `bypass` nothing is held, so what changes
  there is the record. What a person reads is the clause written beside the question, never the
  probability that fired it. Asked of commands only — never of a read, never of a write inside an
  agent's own worktree, never of an agent — and said once per run rather than under every command.
- **Search matches letters; asking is what happens when the letters are not enough.** `ctrl+k` is a
  pure ranking of what Tade already has (`searchResults`), and that is what answers instantly and
  what answers when nobody is set up. When what was typed reads as a sentence (`isSentence`) and no
  single row is plainly the whole of it (`worthAsking`), a shortlist drawn in code (`shortlist`)
  goes to whoever offers to read one (`meant`). Code does the recall, a judge does the precision,
  and what comes back is *rows added under `MIGHT MEAN`*, never a reordering: only ids that were
  offered, nothing invented, nothing run, and an answer that arrives after the box changed dropped.
  **"Nothing matched at all" was the wrong bar** — a sentence is long and a name is short, so what a
  sentence matches is always letters scattered down some long label, and one of those silenced the
  question for good on 418 of the three-word sentences somebody would actually type. What counts as
  an answer is more than one of the sentence's meaningful words found in one row's own name
  (`wordsIn`, `answered`).
- **A hold is a wait before an act, and nothing else** (`hold` on the extension port,
  `extensions/core/src/hold.ts`). Before a review opens, Jev holds a change it never read, or one
  with a finding at or above `act` that has no account (`beforeReview`, `jev/src/before.ts`) —
  read at least once, never "read at this head", which moves with everybody's commits in a shared
  checkout. Before the orchestrator starts an agent, Jev reads the request (`beforeStart`), and
  on doubt the requester is asked first; a start the person's own words asked for is never held. A
  hold that fails or runs late holds nothing and is said (`unasked`).
  **Read the brief the agent gets, not a line of it**: the instruction points at the task's context
  file, so the hold is handed it (`HoldRequest.context`). Asked of the instruction alone, "is
  something missing" held all 24 of a week's orchestrator starts, every one started later on a
  "go"; `UNNAMED_WORK` asks whether the work is *named*, at its own measured bar (`UNNAMED_AT`).
  Tune a bar against real requests and vague ones with `jev_ask`, and write the numbers beside it.
- **The cheap step goes first** (`cascade`, `jev/src/cascade.ts`): Jev's doubt can only send work
  to the dearer step, never down; no judge, a failure or no probability is the dearer step, said
  on the span (`app.jev.p`, `app.escalated`, `app.jev.why`).

## What to run

`pnpm check`, on its own — the suite spawns real git and PTYs and starves under anything CPU-heavy
beside it. Then, in order of how likely each is to have moved:

- `pnpm vitest run packages/extensions/jev` — the pack, the change reading, the loop, the sweep,
  `stuck` and `precision` all have their own tests; `measure.test.ts` is where the three tables meet.
- `pnpm vitest run packages/judges` — the conformance suite for every implementation.
- A screen scenario for anything drawn (`packages/app/test/screens/scenarios/extensions.ts`), then
  `pnpm screens` and accept on purpose.
- `TADE_LIVE=1 pnpm vitest run packages/orchestrator/test/live.test.ts` if you added a tool: it is
  the only evidence a model can choose it from the description you wrote.
