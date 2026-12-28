import type { ExtensionTool, ExtensionWatch } from '@tade/extensions-core'
import { agentProject, object, oneOf, string } from '@tade/extensions-core'
import { allowed, periodMs, project, thresholds } from './ask.ts'
import { learnedOf, learnedSaid } from './learned.ts'
import {
  citedIn,
  findingNamed,
  findingsAbout,
  findingsOf,
  gapSaid,
  keyParts,
  materialFor,
  type OpenFinding,
  projectOf,
  sweepFindings,
  sweepOf,
  verdictProblem,
} from './loop.ts'
import { findingsReport, whoseFrom } from './page.ts'
import { RUBRIC } from './questions.ts'
import { forgetRead, recordOf } from './record.ts'
import { statusLine } from './report.ts'
import { changeOf, readReviews, recordAccount, recordVerdict } from './reviews.ts'
import { oneAgents } from './stuck.ts'
import { whoseReadings } from './whose.ts'

// Closing the loop, as three tools and a sweep.
//
// `loop.ts` is the rule — who may say what about a finding, and what a verdict
// has to carry. This is where those rules meet a caller, and the three tools
// are here together because they are one subject read three ways: what was
// flagged, what the agent whose change it was makes of it, and what somebody
// else decided. The split from the rest of the extension is the one the
// modularity budget asked for; what they all share with the tools left behind
// is the project parameter and the project gate, which live in `ask.ts`.

const FINDING_NAMED =
  'the finding, as jev_findings lists it: <change>:<question>@<mark>; without the mark, the newest of that name'

/**
 * Findings without what the orchestrator wrote about them, for an agent of a
 * project linked to accounts: it has heard of every project (`core/src/links.ts`).
 * That there is a verdict, and which, stays.
 */
function withoutTheirWords(findings: readonly OpenFinding[]): OpenFinding[] {
  const words = 'in words that are not shown here'
  const said = <T extends { by: string; said: string }>(one: T): T =>
    one.by === 'orchestrator' ? { ...one, said: words } : one
  return findings.map((one) => ({
    ...one,
    ...(one.verdict ? { verdict: said(one.verdict) } : {}),
    ...(one.account ? { account: said(one.account) } : {}),
    ...(one.earlier ? { earlier: said(one.earlier) } : {}),
  }))
}

/** What was flagged, what the agent said about it, and what somebody else decided. */
export const loopTools: ExtensionTool[] = [
  {
    name: 'jev_findings',
    description:
      'What the review watch has looked at, what it flagged, what came of it, and whether it was right: where every finding stands and why the open ones are open, which questions earn their place, whether a probability means what it says, and how the looks themselves have gone. Precision is counted out of verdicts and stated as a rate only once there are enough of them, so read the counts rather than the percentage on a young question. It asks the judge nothing and costs nothing. Use it for "what did the overnight review turn up", to decide which questions are worth keeping, and — as an agent — to read what was flagged about your own change, which is what you answer with jev_account.',
    parameters: object({ project, task: string('only findings about this task') }, []),
    for: ['orchestrator', 'agent'],
    run: async (input, ctx) => {
      const named = input.project ? String(input.project) : null
      if (named) ctx.project(named)
      const record = await recordOf(ctx)
      const own = agentProject(ctx)
      const reviews = await whoseReadings(
        ctx,
        own === null ? record.reviews : record.reviews.filter((one) => one.project === own),
      )
      // An agent asking is asking about its own work unless it says
      // otherwise: that is the whole of how a finding reaches the agent
      // whose task it is, and it is a pull because nothing in the port can
      // push a sentence into a conversation already going.
      const mine = ctx.caller.kind === 'agent' ? ctx.caller.task : null
      const task = input.task ? String(input.task) : mine
      if (mine !== null) {
        const about = findingsAbout(findingsOf(reviews), task ?? mine)
        return {
          text: materialFor(
            ctx.linked?.own ? withoutTheirWords(findingsOf(reviews)) : findingsOf(reviews),
            task ?? mine,
            ctx.now(),
          ),
          said:
            gapSaid(about, ctx.now()) ??
            (about.length === 0
              ? 'Nothing flagged.'
              : `${about.length} flagged, all of them answered.`),
          data: { findings: about.length },
        }
      }
      const about = {
        ...(named ? { project: named } : {}),
        ...(task ? { task } : {}),
      }
      // What each project's verdicts taught the reviewer, said where somebody
      // decides which questions earn their place: a muted question is still
      // asked, and must not read as one that found nothing.
      const report = thresholds(ctx).report
      const folded = findingsOf(reviews)
      const taught = [...new Set(folded.map((one) => one.project))]
        .filter((name) => !named || name === named)
        .sort()
        .flatMap((name) => learnedSaid(name, report, learnedOf(folded, name, ctx.now())) ?? [])
      return {
        text: [
          findingsReport(
            { ...record, reviews },
            about,
            whoseFrom(record, ctx.tade?.agents() ?? null),
          ),
          ...taught,
        ].join('\n\n'),
        said: statusLine(record).text,
        data: { findings: record.findings.length, reviews: record.reviews.length },
      }
    },
  },
  {
    name: 'jev_account',
    description:
      'Say what you found when you read something Jev flagged about your own change: that you fixed it, or that it is not real and why, in a sentence somebody can read. This is your account of it and not a verdict — whether the rubric was right about your work is written down by the orchestrator or by a person, because you are the one being measured by it. Record it while you still remember why the code is the way it is: a finding nobody accounts for outlives its agent and has to be picked over by somebody who was never there.',
    parameters: object(
      {
        finding: string(FINDING_NAMED),
        did: oneOf(
          ['fixed', 'not real'],
          'what you did about it: fixed the cause, or found nothing to fix',
        ),
        said: string('why, in a sentence somebody who was not here can read'),
        project,
      },
      ['finding', 'did', 'said'],
    ),
    for: ['orchestrator', 'agent'],
    run: async (input, ctx) => {
      const named = String(input.finding)
      const { unit, question, change } = keyParts(named)
      const own = agentProject(ctx)
      if (own !== null && projectOf(unit) !== own) throw new Error('there is no such finding here')
      const did = String(input.did) === 'fixed' ? 'fixed' : 'not real'
      const said = String(input.said ?? '').trim()
      if (!said) throw new Error('say what you found, in a sentence somebody else can read')
      const reviews = readReviews(ctx.home)
      const newest = reviews.findLast((review) => review.unit === unit)
      if (!newest)
        throw new Error(`nothing was read about ${unit}, so there is no finding to account for`)
      // Where it was raised, about the change it was raised about; where it
      // never was, about what was last read, which is what an agent saying it
      // has nothing to fix has in front of it.
      const one = findingNamed(reviews, named)
      if (!one && change)
        throw new Error(
          `${question} was never raised about that change of ${unit}: jev_findings lists the ones that were`,
        )
      recordAccount(ctx.home, {
        project: input.project ? String(input.project) : projectOf(unit),
        unit,
        question,
        account: {
          did,
          by: ctx.caller.kind === 'agent' ? ctx.caller.task : ctx.caller.kind,
          said,
          at: new Date(ctx.now()).toISOString(),
          rubric: RUBRIC,
          change: one?.change ?? changeOf(newest),
        },
      })
      forgetRead()
      return {
        text: `Written down: you say ${unit}:${question} is ${did === 'fixed' ? 'fixed' : 'not real'}. That is your account of it, not a verdict — somebody else writes down whether the finding was right, and the sweep will put it in front of them.`,
        said: `Accounted for ${question}.`,
      }
    },
  },
  {
    name: 'jev_verdict',
    description:
      'Write down what a finding turned out to be, once you have read the change yourself: confirmed, or a false positive, and what in the diff decided it — a file, a line in one, or the code itself in backticks. This is the half of the record the judge cannot give, and without it there is no way to say whether any of this was worth running. It is never an agent’s to give about its own work, and nothing becomes a false positive by getting old: a finding nobody answers stays unanswered.',
    parameters: object(
      {
        finding: string(FINDING_NAMED),
        was: oneOf(['confirmed', 'false positive'], 'what it turned out to be'),
        said: string('what in the change decided it, in a sentence naming what you read'),
        project,
      },
      ['finding', 'was', 'said'],
    ),
    // The one line that holds this whole loop up. An agent may say what it
    // found (jev_account); it may not mark its own work a false positive,
    // any more than an agent judged by the caution reading gets to answer
    // it. The host refuses it before this runs — the check below is here so
    // that stays true if anybody ever widens the audience.
    for: ['orchestrator'],
    run: async (input, ctx) => {
      if (ctx.caller.kind === 'agent') {
        throw new Error(
          'a verdict on a finding is not an agent’s to give: it is about your own change, and the calibration it feeds must not be fed by what is being measured. Say what you found with jev_account instead; the orchestrator or a person writes the verdict.',
        )
      }
      const named = String(input.finding)
      const { unit, question, change } = keyParts(named)
      const own = agentProject(ctx)
      if (own !== null && projectOf(unit) !== own)
        throw new Error(`nothing was read about ${unit}, so there is no finding to answer`)
      const was = String(input.was) === 'confirmed' ? 'confirmed' : 'false positive'
      const said = String(input.said ?? '').trim()
      const reviews = readReviews(ctx.home)
      const one = findingNamed(reviews, named)
      if (!one) {
        throw new Error(
          reviews.some((review) => review.unit === unit)
            ? `${question} was never raised about ${change ? 'that change of ' : ''}${unit}, so there is no finding to answer: jev_findings lists the ones there are`
            : `nothing was read about ${unit}, so there is no finding to answer`,
        )
      }
      const problem = verdictProblem(said, one)
      if (problem) throw new Error(problem)
      recordVerdict(ctx.home, {
        project: input.project ? String(input.project) : projectOf(unit),
        unit,
        question,
        verdict: {
          was,
          by: ctx.caller.kind,
          said,
          at: new Date(ctx.now()).toISOString(),
          cited: citedIn(said) ?? '',
          rubric: RUBRIC,
          change: one.change,
        },
      })
      forgetRead()
      return {
        text: [
          `Written down: ${one.key} was ${was}, citing ${citedIn(said)}. It is about that change and no later one.`,
          one.rubric && one.rubric !== RUBRIC
            ? `It was flagged under questions ${one.rubric} and answered under ${RUBRIC}, which the record keeps: the question has been reworded since.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
        said: `${question} was ${was}.`,
      }
    },
  },
]

/**
 * The sweep: what nobody has answered, put in front of somebody who can.
 *
 * It only ever asks. Nothing it finds starts work, closes a finding or ages
 * one into a false positive — what to do about a finding is a decision, and a
 * decision is a person's or the orchestrator's.
 */
export const verdictsWatch: ExtensionWatch = {
  id: 'verdicts',
  title: 'Findings nobody has answered',
  means:
    'tells the orchestrator about each finding the moment it is ready to judge — accounted for by its agent, or its agent gone — and looks hourly for any it missed, and for a finding about a change nobody in particular wrote that the review did not ask about',
  every: '1h',
  // Nothing to start: what to do about a finding is a decision, and a
  // decision is a person's or the orchestrator's. This asks; it never
  // answers, and no finding here becomes a false positive by getting old.
  offers: 'ask',
  // Told the moment a finding is ready to judge, not at the next hour. Nine
  // sat open for three days while this told two an hour; fifty sat for hours
  // on 2026-12-16 while it told eight. So it starts nothing and caps nothing —
  // a look that tells, tells all it found, in one message (`Schedules`) — and
  // it is woken by each thing that makes a finding ready: an agent accounting
  // for one, and an agent finishing or its lane going. Not by `jev.review`: a
  // finding about a change nobody in particular wrote is ready the moment it
  // is raised, and the review's own line about it asks for the verdict
  // (`NOBODYS`), so being woken by it told the orchestrator the same finding
  // twice, seconds apart. The hour is the net for whatever a wake misses, and
  // what says the 1d, 3d and 7d rungs.
  wokenBy: {
    tools: ['jev_account'],
    events: ['task_done', 'run_exited'],
  },
  // On beside the reading it closes the loop on, because half a loop is what
  // an empty calibration table is: findings nobody answered, and no way to
  // say whether any of the questions were worth asking. It costs nothing —
  // it reads the journal and the review log and asks the judge nothing — and
  // with no key there is no reading to be waiting on and no schedule written.
  standing: true,
  input: object({
    after: string('how long an agent gets to answer for its own change first; 1h unless said'),
  }),
  check: async (ctx) => {
    const found = allowed(ctx, ctx.watching)
    const record = await recordOf(ctx)
    // A window says which agents are still there; without one, the
    // journal's `task_done` is all that may be concluded from — an agent
    // is not gone because nobody is looking.
    const agents = ctx.tade?.agents() ?? null
    // Nor is one the window is about to open again: an agent working when Tade
    // closed is marked `lost` and reopened where it left off, but a window's
    // first look runs the schedules before that reopen has listed it, and an
    // hour-old finding about it was told as its agent gone.
    const comingBack = (ctx.tade?.lanes() ?? [])
      .filter((lane) => lane.kind === 'agent' && lane.lost === true)
      .map((lane) => lane.task)
    const running = new Set([...(agents ?? []).map((agent) => agent.task), ...comingBack])
    // Whose a finding is, is whose commits the change holds, so a finding
    // about one agent's commit is never counted as thirty-three tasks'.
    const reviews = await whoseReadings(
      ctx,
      record.reviews.filter((one) => one.project === found.name),
    )
    const sweep = sweepOf(
      findingsOf(reviews).filter((one) => one.project === found.name),
      {
        now: ctx.now(),
        after: periodMs(ctx.input.after ?? '1h', 3_600_000),
        gone: (one) =>
          one.tasks.length === 0 ||
          one.tasks.every(
            (task) => record.finished.has(task) || (agents !== null && !running.has(task)),
          ),
        // The journal's word that nobody is left to answer: no grace is owed.
        // Only not in the window is not that — it may be opened again.
        finished: (one) =>
          one.tasks.length === 0 || one.tasks.every((task) => record.finished.has(task)),
        // A change that is one agent's own commits is somebody's to answer for;
        // a branch several agents share is nobody's, however many of them are
        // still at their desks. Without this the second kind fell between the
        // two buckets and was never mentioned at all.
        owned: oneAgents,
      },
    )
    return { found: sweepFindings(sweep, ctx.now()) }
  },
}
