import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { deflateSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket as Ws } from 'ws'
import type { z } from 'zod'
import {
  ATTACHMENT_PIECE,
  AttachmentSaid,
  HAND_PIECE,
  HANDED_ID,
  THUMB_BYTES,
  THUMB_EDGE,
} from './attachments.ts'
import { FILE_LINES_MOST, FileSaid } from './checkout.ts'
import {
  LinkClient,
  type LinkState,
  type NodeHandler,
  type NodeUplink,
  SESSION_REFUSED,
} from './client.ts'
import { COMMITS_READ_MOST, CommitsSaid } from './commits.ts'
import {
  DOCUMENT_FILE_PIECE,
  DOCUMENT_TILE_PICTURES,
  DocumentCaptionsSaid,
  DocumentFileSaid,
  DocumentFilesSaid,
  DocumentPieceSaid,
  DocumentSmallSaid,
  DocumentsSaid,
  DocumentTileSaid,
  DocumentVersionsSaid,
} from './documents.ts'
import {
  ACT_PATH,
  BACKLOG_BYTES,
  BACKLOG_MOST,
  BYE_CODE,
  type Capability,
  type ClientFrame,
  type Cursor,
  type DeviceKind,
  type Item,
  LEAVE_PATH,
  LINK_PATH,
  MAX_FRAME,
  type Opened,
  PROTOCOL,
  ServerFrame,
  sessionProof,
  TOOL_BRIEF_MOST,
  TOOL_PREVIEW_MOST,
  TOOL_TYPE,
  TURN_TYPE,
  toolOf,
  turnOf,
} from './frames.ts'
import { GateLooksSaid, GatePictureSaid } from './gate-looks.ts'
import { GroupSaid } from './groups.ts'
import { HUNK_BYTES_MOST, HUNK_LINES_MOST, HunksSaid } from './hunks.ts'
import { makeDeviceKey, signWith } from './keys.ts'
import { askToLink, pollOnce } from './linking.ts'
import { MenuSaid } from './menus.ts'
import type { FeedBatch, LaneDoing, ToolCall } from './node.ts'
import { NOTICE_HAPPENINGS, PostedNotice } from './notices.ts'
import {
  AnswerSaid,
  ChatFoundPageSaid,
  ChatPlaceSaid,
  DevicesSaid,
  DOCUMENT_DOWNLOAD_PIECE,
  DocumentDownloadSaid,
  DocumentShareSaid,
  LinkAddressSaid,
  ListsSaid,
  NotesSaid,
  PlainSaid,
  RootsSaid,
  SaidFoundPageSaid,
  SkillsSaid,
} from './pages.ts'
import {
  NotRelayed,
  PAGE_CAPS,
  PAGE_READS,
  type PageCap,
  type PageRead,
  type PlaceHandler,
  type PlaceReport,
  type PlaceSession,
  type PlaceShare,
  type PlaceUplink,
  type PlaceView,
  READ_MOST,
  type ReadName,
  SHARE_BY_LINK,
  type ShareAsk,
} from './place.ts'
import { SCRIPTED_LANE, ScriptedServer } from './scripted.ts'
import type { NodeSession } from './serve.ts'
import { SETTINGS_READ_PATHS, SettingsSaid } from './settings.ts'
import { ShellLinesSaid, ShellLook, ShellsSaid } from './shells.ts'
import { SPAN_KINDS } from './spans.ts'
import type { TaskStartSizes } from './standing.ts'
import {
  CatchUpSaid,
  CHANNEL_PAGE,
  ChannelSaid,
  MentionsSaid,
  PlacesSaid,
  RecentThreadsSaid,
  ThreadSearchSaid,
  ThreadsSaid,
  ThreadViewSaid,
  UnreadThreadsSaid,
} from './threads.ts'
import { TODO_PARTS_SAID, TODOS_READ_PAGE, TodosSaid } from './todos.ts'
import { TREE_SAID, TreeSourceSaid } from './trees.ts'
import { USAGE_BY, USAGE_WINDOWS, UsageSaid } from './usage.ts'

// `tade/1`'s two conformance suites (design §8.4): **every server against a
// scripted client, and every client against a scripted server**, so the two
// ends cannot drift apart.
//
// `serverConformance` speaks raw frames over a real socket — the scripted
// client is this file, and nothing of any client's own code — to whatever a
// server hands it as a `ServerUnderTest`. `clientConformance` runs a client
// against the scripted server (`scripted.ts`), which itself passes the server
// suite.
//
// The one step the prompt for this work asked for by name: **a server that
// restarts keeps its epoch**, so a client that comes back with its cursor
// resumes where it was — the lines it missed and nothing else, and no
// `resync` — rather than starting its streams over.

/** A server, as its suite drives it. */
export interface ServerUnderTest {
  url: string
  /** Approve a waiting link code as the person would: with their passkey, at a real server. */
  approve(code: string): Promise<void>
  /** Something happening on a task, as an agent's work would write: a line on the `tasks` stream. */
  happen(): Promise<void>
  /**
   * `count` lines on the `tasks` stream at once, each carrying about `bytes`
   * of words in its detail (none for nought): a long journal, and a stream
   * that sends faster than a slow reader takes it.
   */
  happenMany(count: number, bytes: number): Promise<void>
  /** Lines in `u_1`'s journal as their orchestrators' turns and tools write them (`TURN_TYPE`, `TOOL_TYPE`), in order. */
  conversed(
    lines: readonly {
      type: typeof TURN_TYPE | typeof TOOL_TYPE
      detail: Record<string, unknown>
    }[],
  ): Promise<void>
  /** The devices with a socket open now, as the server counts them: none it has said `bye` to. */
  connected(): string[]
  /** A task that may be parked now, and the revision it is at. */
  parkable(): Promise<{ task: string; was: string }>
  /** Revoke a device as the person would. */
  revoke(device: string): Promise<void>
  /** Stop and start again on the same home. */
  restart(): Promise<void>
  /** The history is lost — a restore: the epoch must change. */
  loseHistory(): Promise<void>
  /** A lane a device may open, where the server offers terminals. */
  lane: string | null
  /**
   * The node the server holds for a device linked as one, while its socket is
   * open; null where it holds none. Absent on a server that takes no nodes.
   */
  node?(device: string): NodeSession | null
  /**
   * The Server as hub (`place.ts`): the place it holds for a local Tade that
   * offered itself, while its socket is open (null where it holds none), and
   * what that Tade last reported of itself, past its link (undefined for
   * nothing). Absent on a server that is no hub, which must then say so in
   * its welcome rather than relay anything.
   */
  places?: {
    held(device: string): PlaceSession | null
    reported(device: string): PlaceReport | undefined
    /**
     * What that Tade last put up of its shares, whole, past its link
     * (undefined for nothing). Absent on a server that keeps no shares, which
     * must then say so in its welcome rather than relay a reader.
     */
    shares?(device: string): readonly PlaceShare[] | undefined
    /**
     * Its people, for a place's `pick`: somebody using the server who is not
     * the person the suite's devices are linked as, made now with this name,
     * and the tasks (their own names) of what that person's Shared with you
     * lists. Absent on a server that hands no place's share to its people,
     * which must then say so in its welcome rather than answer a `pick`.
     */
    picks?: {
      person(name: string): Promise<string>
      sharedWith(user: string): Promise<readonly string[]>
    }
  }
  /**
   * The tools a node's agents call, answered as the test says, and what the
   * server was last told of a lane's agent (`doing`): undefined for nothing
   * told, null for a lane told it has no run. Absent on a server that runs no
   * tools for its nodes' agents, which must then refuse a `call` in words.
   */
  agentTools?: {
    /** `signal` is aborted where the node says its agent gave the call up (`uncall`). */
    answerWith(answer: (call: ToolCall, signal?: AbortSignal) => Promise<string>): void
    told(lane: string): LaneDoing | null | undefined
  }
  /**
   * The person's orchestrator, thinking: from now on what is said to it begins
   * a turn that goes on until it is stopped. Absent on a server whose streams
   * carry no turn lines (`TURN_TYPE`), which must then refuse an `interrupt`
   * in words rather than end the socket.
   */
  thinking?(): Promise<void>
  /**
   * The person's orchestrator reached for a tool and it settled (`TOOL_CALLED`):
   * handed a key and a long argument, it failed, answering words that stay
   * home. Absent on a server whose conversation streams carry no tool lines
   * (`TOOL_TYPE`).
   */
  toolCalled?(): Promise<void>
  /**
   * A project of the person's that the server says stands somewhere: its
   * name, once something of it is queued or kept on a clock. Absent on a
   * server that says nothing of where a project stands, which must then
   * refuse a `look` in words rather than end the socket.
   */
  standing?(): Promise<string>
  /**
   * A task of the person's that waits on them, as the server says it: its id,
   * once something of theirs is up. Absent on a server that says nothing of
   * what waits on the person, which must then refuse a `glance` in words
   * rather than end the socket.
   */
  waiting?(): Promise<string>
  /**
   * A project of the person's whose checkout and notes the server says, as
   * the server names it, once there is one with a note. Absent on a server
   * that says nothing of a project's checkout, which must then refuse a
   * `peek` in words rather than end the socket.
   */
  peeking?(): Promise<string>
  /**
   * Make the server's own Tade read its agents' work (`work`, a `read` naming
   * its own place) and answer what an agent there said: the task it names.
   * Absent on a server that reads none, which must then refuse one in words.
   */
  working?(): Promise<string>
  /**
   * Make the server's own Tade hold a document an agent wrote that waits on
   * the person, and an unfinished agent that says what it runs on: what each
   * is, as the server names them. The document's words are `DOCUMENT_WORDS_SAID`
   * repeated `repeats` times, a line each, and the agent's model, thinking
   * level and tokens are `VITALS_SAID`'s. Beside the document, in its folder, is
   * `beside`, a file nobody handed over. Absent on a server that reads no
   * documents, which must then say so in its welcome and refuse one in words.
   */
  documenting?(): Promise<{
    document: { task: string; project: string; name: string; title: string; repeats: number }
    beside: string
    agent: string
  }>
  /**
   * Make the server's own Tade hold pictures beside a task's documents, as
   * Away's gallery draws them: `picture` alone, and `set`'s pictures in one
   * folder, more than one tile shows. Absent where the server draws no gallery.
   */
  galleried?(): Promise<{
    project: string
    task: string
    picture: string
    set: { name: string; pictures: number }
  }>
  /**
   * Make the server's own Tade hold a film of these bytes with captions beside it. Absent where
   * the server sends none.
   */
  filmed?(film: { bytes: Uint8Array; captions: string }): Promise<{ task: string; name: string }>
  /**
   * Make the server's own Tade hold a document handed over twice, its words then these, the older
   * first. Absent where the server reads no versions.
   */
  versioned?(words: [string, string]): Promise<{ task: string; name: string }>
  /**
   * Make the server's own Tade hold more than one page of to-do rows: how many
   * there are, and how many closed-project rows its capable read leaves out. Absent on a server
   * whose own list is not read (a Tade Server's people share one journal), which must say so in
   * its welcome and refuse the read in words.
   */
  todoing?(): Promise<{ all: number; leftOut?: number }>
  /**
   * Make the server's own Tade hold a to-do whose one agent was removed with
   * work main lacked: the to-do's `task`, and the removed task whose work is
   * kept. Absent on a server whose own list is not read, which must say why in
   * its welcome and bring nothing back.
   */
  keeping?(): Promise<{ item: string; task: string }>
  /**
   * Make the server's own Tade hold a task with `COMMITTED_MOST` commits of
   * its own — subjects `COMMIT_SUBJECT_SAID` and a number, newest the highest —
   * and one with none: what each is, as the server names it. Absent on a
   * server that reads no task's commits, which must then say so in its welcome
   * and refuse one in words.
   */
  committing?(): Promise<{ task: string; none: string }>
  /**
   * Make the server's own Tade hold an unfinished task whose checks were
   * looked at: the commit hook passed `CHECKED_AGO_MS` ago, the related tests
   * failed, and a CI step never ran here (`CHECK_ROWS_SAID`). What it is, as
   * the server names it. Absent on a server that says only a task's rollup,
   * which must then say so in its welcome.
   */
  checking?(): Promise<{ task: string }>
  /**
   * Put an unfinished task on another place on the person's rail, waiting on
   * them, and say what that place is called and the task's id there — or, on
   * a hub, null, for the suite to link a laptop as a place whose report says
   * one (`placeReportOf`'s `shop/a`). `partial` says whether that place's rows
   * are read from a report, which says no question, stall or checks. Absent on
   * a server that says no other place's tasks, which must say so in its welcome.
   */
  elsewhere?(): Promise<{ place: string; task: string; partial: boolean } | null>
  /**
   * Make the server's own Tade hold a task whose work changed one file
   * (`HUNKED_PATH`): `HUNKED_LINES` lines added, among them one that holds
   * `HUNKED_KEY` — a key's shape — and one that says `HUNKED_SAID`; and a
   * second file changed by `HUNKED_LONG` lines, more than one read carries.
   * What the task is, as the server names it. Absent on a server that reads
   * no file's diff, which must then say so in its welcome and refuse one in words.
   */
  hunking?(): Promise<{ task: string }>
  /**
   * Make the server's own Tade hold a project whose own checkout has
   * `SIDED_PATH` uncommitted — `SIDED_SAID` on one line, `HUNKED_KEY` on
   * another — and a file `SIDED_LONG_PATH` longer than one read carries, and
   * one schedule that last ran (`SIDED_SCHEDULE`). What the project is, as the
   * server names it. Absent on a server that opens no checkout in place, which
   * must then say so in its welcome and refuse a `file` read in words.
   */
  siding?(): Promise<{ project: string }>
  /**
   * Make the server's own Tade hold a channel `#THREADED_CHANNEL` the person
   * made, and in it a topic titled `THREADED_TITLE` (a thread the person
   * started there) — channels only, `#general` the default. Answers the
   * topic's key. Absent on a server that keeps no threads, which must then say
   * so in its welcome and refuse the reads in words.
   */
  threading?(): Promise<{ topic: string }>
  /**
   * Make the topic `threading` answered quiet past its channel's days and sweep
   * it, as the window's hourly sweep does (`threads.archive_after_days`):
   * archived by Tade, never deleted. Absent on a server that archives nothing by itself.
   */
  quieting?(topic: string): Promise<void>
  /**
   * Make the topic `threading` answered hold a line the person said with
   * `ATTACHED`'s picture, its id a handed file's 24 hex (`THREAD_FILE_ID`).
   * Absent on a server whose threads carry no pictures.
   */
  threadPicturing?(topic: string): Promise<void>
  /**
   * Make the topic `threading` answered hold a wait on CI by its own agent and the line that
   * settles it (#109): a `CI passed` notice saying how long it waited — `WAITED_MS` where the
   * server can say the time, else however long it took. Absent on a server whose threads say no waits.
   */
  threadWaiting?(topic: string): Promise<void>
  /**
   * Who is asked in the threads `threading` made, and how they answer (`channelStream`): `agent` is
   * a task's agent at work that may be mentioned as `@<its name>`, answering what it is asked with
   * words of its own; `elsewhere` an orchestrator that may not answer there; and `failing(true)`
   * makes the thread's orchestrator answer nothing until `failing(false)`. Tade's own answers every
   * question with `heard: ` and its words. Absent on a server that does not say `channelStream`.
   */
  answering?(): Promise<{
    agent: string
    elsewhere: string
    failing(on: boolean): void
  }>
  /**
   * Make the server's own Tade hold its notifications' details off
   * (`surfaces.web.push_details` false), its quiet hours `SETTING_QUIET`, and
   * `SETTING_KEY` as a key it keeps (`surfaces.web.apns_key`, or another
   * secret it has). Absent on a server that says none of its settings, which
   * must then say so in its welcome and refuse the read in words.
   */
  setting?(): Promise<void>
  /**
   * Make the server's own Tade hold Settings' card pages (`cards`): an account
   * named `CARDED_ACCOUNT` and a project `CARDED_PROJECT` that links it, in a group
   * `CARDED_GROUP`, and `SETTING_KEY` as a key it keeps. Absent on a server that shows its accounts and projects only
   * on its own page, which must then say so in its welcome and refuse the reads in words.
   */
  carding?(): Promise<void>
  /**
   * Make the server's own Tade hold what a phone's machine pill and an iPad's
   * machine card draw: two sign-ins — `GLANCED_PLAN`'s, read, and one nobody
   * could read — and `GLANCED_USD` billed today. And another place on its
   * rail: the name of one it holds itself (a laptop's linked Tade Server), or
   * null where it is a hub, for the suite to link a laptop as a place and
   * expect it there. Absent on a server whose glance says none of it, which
   * must then say so in its welcome.
   */
  glancing?(): Promise<{ elsewhere: string | null }>
  /**
   * Make the server's own Tade hold what its strip says along the bottom
   * (`FOOT_SAID`): the machine's processors, memory and disk as it last looked,
   * the orchestrator on `FOOT_SAID.model`, today's turns at list, `GLANCED_PLAN`
   * as its one plan, and Jev's line with its counts. Absent on a server whose
   * glance says none of it, which must then say so in its welcome.
   */
  footing?(): Promise<void>
  /**
   * The push tokens the server would push to for a device now — every one it
   * keeps for it that a revoke has not dropped. Absent on a server that keeps
   * none, which must then say so in its welcome and refuse a `push` in words.
   */
  pushTokens?(device: string): Promise<readonly string[]>
  /**
   * Make the server's own Tade decide one notification for this device, which
   * has a socket open that said `notices`: a transition on its own beat, as an
   * approval coming to wait on the person — nobody at the keyboard, outside
   * quiet hours, under the hour's budget. Absent on a server that posts none,
   * which must then say so in its welcome.
   */
  noticing?(device: string): Promise<void>
  /**
   * Make the server's own Tade put a question to the person that names no
   * task — the orchestrator's own `tade_ask` — between two beats, for this
   * device with a socket open that said `notices`. Absent on a server that
   * posts none.
   */
  questioning?(device: string): Promise<void>
  /**
   * Make the server's own Tade decide a thread reply notification for this
   * device, naming the thread its Reply action answers in. Absent on a server
   * that posts no reply notices.
   */
  replied?(device: string): Promise<void>
  /**
   * Make the server's own Tade take back the reply notification this device posted, the threads it
   * named having been read on another device. Absent on a server that posts no reply notices.
   */
  repliesRead?(device: string, threads: readonly string[]): Promise<void>
  /**
   * Make the server's own Tade find something with an automation the person
   * made loud (`found`), after its beat has looked once: a finding is no task,
   * so its notice names none. Absent on a server that posts none.
   */
  finding?(device: string): Promise<void>
  /**
   * Make the server's own Tade hold a company orchestrator beside its own,
   * `TALKED.id`, on `TALKED.project`, and today's tokens on `TALKED.model`:
   * what its glance lists (`Glance.talks`, `Glance.models`), and the
   * conversation a device says into as `orchestrator:<user>~<id>`. Absent on a
   * server that keeps no company's orchestrator, which must then say so in its
   * welcome and refuse such a conversation in words.
   */
  talking?(): Promise<void>
  /**
   * Make the server's own orchestrator leave one background job running,
   * `JOB_SAID`, which a device's `quit` stops (`Glance.jobs`). Absent on a
   * server that runs none, which must then refuse `quit` in words.
   */
  jobbing?(): Promise<void>
  /**
   * Make the server's own orchestrator hold `JOB_DETAIL`: one job running that
   * last printed `JOB_DETAIL.last`, and one that ended `JOB_DETAIL.ended`
   * (`GlanceJob.last`, `Glance.jobsEnded`). Absent on a server that says
   * neither, which must then say why in its welcome.
   */
  jobsDetailing?(): Promise<void>
  /**
   * Make the server's own Tade hold what the window's agent rows and SMART QUEUE say beyond a
   * mark (`FIGURED`): `FIGURED.agent` at work on `FIGURED.tokens` tokens, and two queued pieces
   * in `FIGURED.project`, `FIGURED.front` waiting behind the agent and `FIGURED.behind` behind
   * it, asked for by the orchestrator. Absent on a server whose glance says none of it, which
   * must then say so in its welcome.
   */
  figuring?(): Promise<void>
  /**
   * Make the server's own Tade hold two agents the conflict forecast says would collide
   * (`CLASHED`): `CLASHED.agent` and `CLASHED.other`, both having written `CLASHED.file` in one
   * shared checkout. Absent on a server whose glance says none of it, which must then say so in
   * its welcome.
   */
  clashing?(): Promise<void>
  /**
   * Make the server's own Tade hold a task that finished with words said (`FINISHED.task`,
   * `FINISHED.said`), and one that finished with none (`FINISHED.quiet`). Absent on a server
   * whose glance says none of it, which must then say so in its welcome.
   */
  finishing?(): Promise<void>
  /**
   * Make the server's own Tade hold a task a person started (`STARTED.first`) and one that task's
   * agent started (`STARTED.next`), which waited on the first (`STARTED.why`) and has started. Absent on a server whose glance says none of it, which must
   * then say so in its welcome.
   */
  starting?(): Promise<void>
  /**
   * Make the server's own Tade hold a thread in `#general` that a person began by asking their
   * orchestrator (`ASKED_IN.began`), a question in it after (`ASKED_IN.after`) and a note that
   * asks nobody (`ASKED_IN.note`): the thread's key. Absent on a server whose orchestrators'
   * lines say no thread, which must then say so in its welcome.
   */
  askingInThread?(): Promise<{ thread: string }>
  /**
   * Make the server's own Tade hold a person's line to their own orchestrator said with a
   * picture (`ATTACHED`): `ATTACHED.words`, and the picture `attachedPicture()` as
   * `ATTACHED.name`, which its conversation names and its `attachment` read answers. Absent on a
   * server that names none, which must then say so in its welcome.
   */
  attaching?(): Promise<void>
  /**
   * Make the server's own Tade hold a task with its agent running, to be steered from a device:
   * its name and revision, and what its agent was told since — each message's words and how many
   * pictures went with them (`steerFiles`). Absent on a server that steers no agent of its own.
   */
  steering?(): Promise<{
    task: string
    was: string
    told: () => readonly { said: string; pictures: number }[]
  }>
  /**
   * Its own terminals (`shells.ts`): a project a terminal may be opened in, an
   * agent's lane there whose keyboard a device takes, a known key that must
   * never reach a device, acting turned off and on as the person would, and the
   * journal's `web_did` lines about terminals. `terminalHere` says whether a
   * device the suite links reaches it at its own door — where `terminal` is
   * offered and the lane's own bytes sent — or from elsewhere, where it must be
   * refused in words. Absent on a server that shows its terminals to no device,
   * which must then say `shells` false with why. `opens` false is a server that
   * opens no new terminal from a device — a Tade Server, whose lanes are its
   * agents' in boxes — which refuses `open`, `rename` and `close` in words and
   * is followed, typed into and resized on its agent's lane alone. That lane is
   * listed too, marked `agent: true`; devices filter it out of Terminals lists and counts.
   */
  shells?: {
    project: string
    opens?: boolean
    agent(): Promise<{ id: string; since: number }>
    /** What is typed, and the key in it no device may ever be sent (`screenWithoutCredentials`). */
    secret: { typed: string; never: string }
    /**
     * Acting turned off and on as the person would. Absent on a server with no
     * such switch — a Tade Server, where a take is let go of when `people.yaml`
     * says the person may no longer act, which its own tests hold.
     */
    acting?(on: boolean): Promise<void>
    lines(): Promise<readonly Record<string, unknown>[]>
    terminalHere: boolean
  }
  /**
   * The rest of what its own Tade reads for a device (`pages.ts`): a note `PAGED_NOTE` it holds,
   * a settings group `PAGED_GROUP` among its plain pages, a known key `SETTING_KEY` that no answer
   * may carry, and — for `changed` — something moved that a glance shows, by `move`. Absent on a
   * server whose Tade reads none of them, which must then say each false with why.
   */
  pages?(): Promise<{ move: () => Promise<void> }>
  close(): Promise<void>
}

/** A note the server's own Tade holds for the `notes` read (`pages`). */
export const PAGED_NOTE = 'the refunds service retries three times'
/** A settings group every Tade's window draws, read as a plain page (`pages`). */
export const PAGED_GROUP = 'agents'

/** How long the wait on CI under test lasted (`threadWaiting`), where a server may say the time. */
export const WAITED_MS = 6 * 60_000 + 40_000

/** The id of the picture a thread line under test was said with (`threadPicturing`). */
export const THREAD_FILE_ID = 'abcdef0123456789abcdef01'

/** What a server under test holds said with a picture (`attaching`). */
export const ATTACHED = {
  words: 'The header is cut off here',
  name: 'header.png',
  width: 1_200,
  height: 300,
} as const

/**
 * The picture a server under test holds (`attaching`): a png of `ATTACHED.width` by
 * `ATTACHED.height`, in bands, made here so every server holds the same bytes. Another size is
 * for a server that cannot make one small itself (the scripted one).
 */
export function attachedPicture(
  width: number = ATTACHED.width,
  height: number = ATTACHED.height,
): Uint8Array {
  const crc = (bytes: Uint8Array) => {
    let sum = 0xffffffff
    for (const byte of bytes) {
      sum ^= byte
      for (let bit = 0; bit < 8; bit += 1) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
    }
    return (sum ^ 0xffffffff) >>> 0
  }
  const part = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2], 8)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      rows.set(y % 40 < 20 ? [230, 230, 224] : [40, 90, 160], y * (width * 3 + 1) + 1 + x * 3)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    part('IHDR', head),
    part('IDAT', deflateSync(rows)),
    part('IEND', Buffer.alloc(0)),
  ])
}

/** The company orchestrator a server under test holds (`talking`), and what its glance says. */
export const TALKED = { id: 'acme', name: 'Acme', project: 'acme-web', model: 'claude-opus-5-5' }

/** What a server under test holds for the agent rows and the queue's tree (`figuring`). */
export const FIGURED = {
  project: 'tree',
  agent: 'tree/schema',
  tokens: 4_100_000,
  front: 'tree/api',
  behind: 'tree/client',
  told: 'Build the API on the new schema',
  needs: 'xcode',
  madeAt: 1_798_624_800_000,
  persona: 'implementer',
} as const

/** What a server under test holds for two agents whose work would collide (`clashing`). */
export const CLASHED = {
  project: 'clash',
  agent: 'clash/charge',
  other: 'clash/mailer',
  file: 'src/charge.ts',
} as const

/** What a server under test holds of two tasks that finished (`finishing`): one said something. */
export const FINISHED = {
  project: 'app',
  task: 'app/charged-once',
  quiet: 'app/said-nothing',
  said: 'Refunds are charged once now, and the test that failed passes.',
} as const

/** What a server under test holds of two tasks, one started by the other's agent (`starting`). */
export const STARTED = {
  project: 'app',
  first: 'app/look-into-refunds',
  next: 'app/fix-what-it-found',
  /** Why the second waited on the first, which it goes on saying once started. */
  why: 'it fixes what that one finds',
} as const

/** What a server under test holds of a thread an orchestrator was asked in (`askingInThread`). */
export const ASKED_IN = {
  title: 'Checkout total off the edge',
  began: '@orch why is the total off the edge?',
  after: '@orch and on a phone?',
  note: 'it is only the narrow ones',
} as const

/** The background job a server under test holds (`jobbing`). */
export const JOB_SAID = { id: 'j-0a1b2c', what: 'pnpm build', kind: 'command' as const }

/** What `jobsDetailing` makes a server hold: a job running with its last line, and one that ended. */
export const JOB_DETAIL = {
  running: { id: 'j-1d2e3f', what: 'pnpm test', kind: 'command' as const },
  last: '✓ 412 passed · 3 left',
  ended: {
    id: 'j-4a5b6c',
    what: 'typecheck harbor-web',
    kind: 'command' as const,
    how: 'stopped' as const,
    said: 'stopped: past its time limit of 30m',
  },
} as const

const TIMEOUT = 5_000

/** One line of the document a server under test holds (`documenting`), repeated, a line each. */
export const DOCUMENT_WORDS_SAID = 'Refunds go out on fridays, and the cache is rebuilt nightly.'

/** How many commits the task a server under test holds (`committing`) has: past what one read carries. */
export const COMMITTED_MOST = 12

/** What each of those commits is called, before its number. */
export const COMMIT_SUBJECT_SAID = 'refunds: step'

/** What the agent a server under test holds (`documenting`) says it runs on and has used. */
export const VITALS_SAID = {
  model: 'claude-opus-5-5',
  thinking: 'high',
  input: 1200,
  output: 300,
} as const

/**
 * The sign-in a server under test reads a plan for (`glancing`): one window, part used.
 *
 * Its window resets long after any run of the suite: a server reads a plan
 * against the real clock, and a window whose reset has passed has started over
 * (`planStandings`), so a date that was ahead the day it was written turns this
 * case red the hour it goes by.
 */
export const GLANCED_PLAN = {
  harness: 'claude-code',
  label: '5h',
  used: 42,
  resetsAt: '2126-12-27T15:00:00.000Z',
} as const

/** The other sign-in a server under test holds (`glancing`): nobody could read its plan. */
export const GLANCED_UNREAD = 'codex'

/** How long ago the hook passed for the task a server under test holds (`checking`). */
export const CHECKED_AGO_MS = 5 * 60_000

/** The checks the task a server under test holds says (`checking`), and how each went. */
export const CHECK_ROWS_SAID = [
  { id: 'pre-commit', kind: 'hook', state: 'passed' },
  { id: 'related', kind: 'related', state: 'failed' },
  { id: 'deploy', kind: 'ci', state: 'not run' },
] as const

/** The file whose diff the task a server under test holds reads (`hunking`). */
export const HUNKED_PATH = 'src/refunds.ts'
/** And the one with more changed lines than a read carries. */
export const HUNKED_LONG_PATH = 'src/generated.ts'
/** How many lines the first file gained. */
export const HUNKED_LINES = 6
/** How many lines the second gained: past `HUNK_LINES_MOST`. */
export const HUNKED_LONG = 900
/** A line of the first file that says nothing secret. */
export const HUNKED_SAID = 'export const refundDays = 5'
/** A key's shape, on a line of the first file: never sent. */
export const HUNKED_KEY = 'ghp_0123456789abcdefABCDEF0123456789abcd'

/** The file a project's own checkout holds uncommitted (`siding`). */
export const SIDED_PATH = 'src/side.ts'
/** A line of it that says nothing secret. */
export const SIDED_SAID = 'export const sideDays = 3'
/** A file in it longer than one `file` read carries. */
export const SIDED_LONG_PATH = 'src/long.ts'
/** The schedule there that last ran, by its id. */
export const SIDED_SCHEDULE = 'nightly-side'

/** The channel a server under test holds (`threading`), by its name. */
export const THREADED_CHANNEL = 'releases'
/** The title of the topic it holds there. */
export const THREADED_TITLE = 'Release 0.6.0'

/** The quiet hours a server under test holds (`setting`). */
export const SETTING_QUIET = '23:00-07:00'
/** A key a server under test keeps beside them (`setting`): never in a settings read. */
export const SETTING_KEY = 'MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgSETTINGKEY0123456789'

/** The account and project `carding` makes a server hold, and the group the project is in. */
export const CARDED_ACCOUNT = 'work'
export const CARDED_PROJECT = 'shop'
export const CARDED_GROUP = 'retail'

/** What a server under test billed today, exactly (`glancing`). */
export const GLANCED_USD = 1.25

/** What the strip of a server under test says (`footing`): every figure a number or a few words. */
export const FOOT_SAID = {
  cpu: 37,
  memory: { used: 12 * 1024 ** 3, total: 32 * 1024 ** 3 },
  disk: { free: 200 * 1024 ** 3, total: 1024 ** 4 },
  model: 'claude-opus-5-5',
  /** Every turn today at list, subscriptions included: never what was billed. */
  atList: 41.2,
  /** Jev's line in the strip: three reviews read today, one finding flagged. */
  jev: 'jev 3/1 $0.12',
  reviews: 3,
  findings: 1,
} as const

/**
 * The tool a server under test's orchestrator reaches for (`toolCalled`): a
 * command carrying a key and far more than a row of arguments, which failed
 * answering `answer` — a first line that names the key and runs past a row,
 * then lines that stay home. Its line names the tool, says it failed, and
 * carries neither the key nor the rest of the answer nor more than
 * `TOOL_BRIEF_MOST` of the arguments; to a device that reads `toolPreview`, the
 * first line of the answer, cleaned, on one line, at most `TOOL_PREVIEW_MOST`.
 */
const TOOL_KEY = 'sk-tadeconformance0123456789abcdef'
export const TOOL_CALLED = {
  tool: 'run_command',
  key: TOOL_KEY,
  input: { command: `deploy --token ${TOOL_KEY} ${'refunds '.repeat(200)}` },
  answer: `deploy refused with token ${TOOL_KEY} ${'because '.repeat(30)}\nthe whole answer stays on the machine`,
  /** What the preview begins with, and what never reaches it: the lines after the first. */
  begins: 'deploy refused with token',
  stays: 'the whole answer stays on the machine',
  /** How long it ran, in ms, where the server saw it answer (#109). */
  took: 4_200,
} as const

/** A device as the scripted client holds it. */
interface Held {
  id: string
  privateKey: string
}

/** A line of about this many bytes: a long one, well inside a frame. */
const LONG_LINE = 48_000

/** Unread bytes past which a server that has not let a slow reader go fails: four times `FAR_BEHIND`. */
const BEHIND_MOST = 64 << 20

/**
 * A socket that can stop reading, as a phone on a slow network does: `ws`'s
 * own, whose `pause` stops taking bytes off the wire, so what the server sends
 * waits in its buffer. Frames are parsed as they are read, and kept only up to
 * the one waited for.
 */
class SlowReader {
  private readonly socket: Ws
  private readonly heard: ServerFrame[] = []
  private closed: { code: number } | null = null
  private wake: (() => void) | null = null
  /** Settles once the socket is open, or with why not: listened for at once, since it may open before anybody waits. */
  private readonly open: Promise<Error | null>

  constructor(url: string) {
    const ws = new URL(LINK_PATH, url)
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:'
    this.socket = new Ws(ws)
    this.open = new Promise<Error | null>((resolve) => {
      this.socket.once('open', () => resolve(null))
      this.socket.once('error', (cause) =>
        resolve(new Error(`the socket would not open: ${cause}`)),
      )
    })
    this.socket.on('message', (data, binary) => {
      if (binary) return
      const frame = ServerFrame.parse(JSON.parse(String(data)))
      // A stream's lines are not kept: a megabyte each, and nothing waits on them.
      if (frame.t !== 'ev') this.heard.push(frame)
      this.wake?.()
    })
    this.socket.on('close', (code) => {
      this.closed = { code }
      this.wake?.()
    })
    this.socket.on('error', () => {})
  }

  async welcomed(token: string): Promise<void> {
    const failed = await this.open
    if (failed) throw failed
    this.send({ t: 'hello', v: PROTOCOL, session: token, caps: { streams: true }, why: {} })
    await this.until((frame) => frame.t === 'welcome', 'a welcome')
  }

  send(frame: ClientFrame): void {
    this.socket.send(JSON.stringify(frame))
  }

  pause(): void {
    this.socket.pause()
  }

  resume(): void {
    this.socket.resume()
  }

  /** The first frame heard that passes, waited for; a slow read of many megabytes gets longer. */
  async until(pass: (frame: ServerFrame) => boolean, label: string): Promise<ServerFrame> {
    const until = Date.now() + TIMEOUT * 4
    for (;;) {
      const found = this.heard.find(pass)
      if (found) return found
      if (this.closed) throw new Error(`the socket closed (${this.closed.code}) before ${label}`)
      if (Date.now() > until) throw new Error(`no ${label} within ${TIMEOUT * 4} ms`)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 50)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }

  async ended(): Promise<{ code: number }> {
    const until = Date.now() + TIMEOUT
    while (!this.closed) {
      if (Date.now() > until) throw new Error(`the socket did not close within ${TIMEOUT} ms`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return this.closed
  }

  close(): void {
    this.socket.resume()
    this.socket.terminate()
  }
}

/** One socket, raw: frames in, frames out, and a wait for the one wanted. */
class Raw {
  readonly frames: ServerFrame[] = []
  readonly bytes: Uint8Array[] = []
  closed: { code: number } | null = null
  private readonly socket: WebSocket
  private wake: (() => void) | null = null

  constructor(url: string) {
    const ws = new URL(LINK_PATH, url)
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:'
    this.socket = new WebSocket(ws)
    this.socket.binaryType = 'arraybuffer'
    this.socket.onmessage = (message) => {
      if (typeof message.data === 'string')
        this.frames.push(ServerFrame.parse(JSON.parse(message.data)))
      else this.bytes.push(new Uint8Array(message.data as ArrayBuffer))
      this.wake?.()
    }
    this.socket.onclose = (event) => {
      this.closed = { code: event.code }
      this.wake?.()
    }
  }

  opened(): Promise<void> {
    if (this.socket.readyState === WebSocket.OPEN) return Promise.resolve()
    return new Promise((resolve, reject) => {
      this.socket.onopen = () => resolve()
      this.socket.onerror = () => reject(new Error('the socket would not open'))
    })
  }

  send(frame: ClientFrame | Record<string, unknown>): void {
    this.socket.send(JSON.stringify(frame))
  }

  sendBytes(bytes: Uint8Array): void {
    this.socket.send(bytes)
  }

  /** Wait until a frame that passes has been heard, and leave it where it is. */
  async heard(pass: (frame: ServerFrame) => boolean, label: string): Promise<number> {
    const until = Date.now() + TIMEOUT
    for (;;) {
      const i = this.frames.findIndex(pass)
      if (i >= 0) return i
      if (this.closed) throw new Error(`the socket closed (${this.closed.code}) before ${label}`)
      if (Date.now() > until) throw new Error(`no ${label} within ${TIMEOUT} ms`)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 50)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }

  /** The first frame of a kind that passes, taken out of what was heard. */
  async next<T extends ServerFrame['t']>(
    t: T,
    pass: (frame: Extract<ServerFrame, { t: T }>) => boolean = () => true,
  ): Promise<Extract<ServerFrame, { t: T }>> {
    const i = await this.heard(
      (one) => one.t === t && pass(one as Extract<ServerFrame, { t: T }>),
      `a ${t} frame`,
    )
    return this.frames.splice(i, 1)[0] as Extract<ServerFrame, { t: T }>
  }

  /** Waits for the close. */
  async ended(): Promise<{ code: number }> {
    const until = Date.now() + TIMEOUT
    while (!this.closed) {
      if (Date.now() > until) throw new Error(`the socket did not close within ${TIMEOUT} ms`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return this.closed
  }

  close(): void {
    this.socket.close()
  }
}

async function post(
  url: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
): Promise<{ status: number; json: any }> {
  // A connection of its own each time, never fetch's pool: one pooled from before a restart is
  // handed out before its close is noticed, and answers "other side closed".
  const text = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const asked = request(
      new URL(path, url),
      {
        method: 'POST',
        agent: false,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(text),
          ...headers,
        },
      },
      (answer) => {
        let said = ''
        answer.setEncoding('utf8')
        answer.on('data', (chunk: string) => {
          said += chunk
        })
        answer.on('end', () => {
          let json: unknown = null
          try {
            json = JSON.parse(said)
          } catch {}
          resolve({ status: answer.statusCode ?? 0, json })
        })
        answer.on('error', reject)
      },
    )
    asked.on('error', reject)
    asked.end(text)
  })
}

/** Link a new device through the server's own flow, approved as the person would. */
async function linkDevice(server: ServerUnderTest, kind: DeviceKind = 'local'): Promise<Held> {
  const key = makeDeviceKey()
  const given = await askToLink({
    url: server.url,
    key: key.publicKey,
    label: 'conformance',
    kind,
  })
  await server.approve(given.user_code)
  const polled = await pollOnce(server.url, given.device_code)
  if (!('linked' in polled)) throw new Error('the device was not linked once approved')
  return { id: polled.linked.device, privateKey: key.privateKey }
}

/** A session for a device: the server's nonce, signed. */
async function sessionOf(server: ServerUnderTest, device: Held): Promise<string> {
  const origin = new URL(server.url).origin
  const asked = await post(server.url, '/v1/sessions/challenge', { device: device.id })
  expect(asked.status).toBe(200)
  const nonce = asked.json.nonce as string
  const minted = await post(server.url, '/v1/sessions', {
    device: device.id,
    nonce,
    signature: signWith(device.privateKey, sessionProof(origin, device.id, nonce)),
  })
  expect(minted.status).toBe(201)
  return minted.json.token as string
}

/** A socket that has said hello and been welcomed. */
async function welcomed(
  server: ServerUnderTest,
  token: string,
  caps: Partial<Record<Capability, boolean>> = { streams: true },
): Promise<{ raw: Raw; welcome: Extract<ServerFrame, { t: 'welcome' }> }> {
  const raw = new Raw(server.url)
  await raw.opened()
  raw.send({ t: 'hello', v: PROTOCOL, session: token, caps, why: {} })
  return { raw, welcome: await raw.next('welcome') }
}

/** `count` tool lines of one conversation, each told apart by its `brief`: `from`, `from + 1`, … */
const toolLines = (conversation: string, from: number, count: number, bytes = 0) =>
  Array.from({ length: count }, (_, i) => ({
    type: TOOL_TYPE as typeof TOOL_TYPE,
    detail: {
      conversation,
      tool: 'status',
      brief: `${from + i}`,
      outcome: 'ok',
      ...(bytes > 0 ? { words: 'x'.repeat(bytes) } : {}),
    },
  }))

const briefs = (items: readonly Item[]) =>
  items.flatMap((one) => (one.type === TOOL_TYPE ? [Number(one.detail.brief)] : []))

const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Every `ev` of one subscription before its `caught`, and where it caught up. */
async function backlog(
  raw: Raw,
  sub: string,
): Promise<{ items: Item[]; caught: Cursor; opened?: Opened }> {
  const at = await raw.heard((one) => one.t === 'caught' && one.sub === sub, `${sub} caught`)
  const caught = raw.frames[at] as Extract<ServerFrame, { t: 'caught' }>
  const items: Item[] = []
  const kept: ServerFrame[] = []
  for (const one of raw.frames.slice(0, at))
    if (one.t === 'ev' && one.sub === sub) items.push(one.item)
    else kept.push(one)
  raw.frames.splice(0, at + 1, ...kept)
  return { items, caught: caught.at, ...(caught.opened ? { opened: caught.opened } : {}) }
}

export const startSizesFor = (task: string): TaskStartSizes => ({
  task,
  current: 'large',
  choices: [
    { size: 'small', model: 'server-flash' },
    { size: 'medium', model: 'server-sol' },
    { size: 'large', model: 'server-opus' },
  ],
})

const key = () => Math.random().toString(36).slice(2).padEnd(12, 'x')

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/**
 * A batch of a node's journal as a node gives one: two lines after the start,
 * the chain over them as the feed rules make it (`sha256(h ‖ '\n' ‖ line)`).
 */
export function batchOf(node: string, seqs: readonly number[] = [1, 2]): FeedBatch {
  let h = '0'.repeat(64)
  const lines = seqs.map((seq) =>
    JSON.stringify({
      seq,
      ts: '2026-12-09T10:00:00.000Z',
      type: 'warning',
      urgency: 'notable',
      task: null,
      lane: null,
      run: null,
      actor: `node:${node}`,
      detail: { message: `line ${seq}` },
    }),
  )
  for (const line of lines)
    h = createHash('sha256').update(h).update('\n').update(line).digest('hex')
  return {
    node,
    epoch: { id: 'c0ffee00c0ffee00', at: '2026-12-09T09:00:00.000Z' },
    after: 0,
    h: '0'.repeat(64),
    lines,
    to: { seq: seqs.at(-1) ?? 0, h },
  }
}

/** What a local Tade reports of itself as a place, as one would: a project, an agent that asks, a line said. */
export function placeReportOf(name: string): PlaceReport {
  return {
    name,
    rev: 3,
    inbox: 1,
    projects: [
      {
        name: 'shop',
        title: 'Shop',
        rev: 'p1',
        can: ['add'],
        cannot: [],
        agents: [
          {
            task: 'shop/a',
            title: 'Fix the cart',
            mark: 'needs-you',
            reason: 'a command waits on your yes',
            movedAt: '2026-12-16T09:12:00.000Z',
            rev: 'r1',
            queued: false,
            parked: false,
            can: ['park', 'stop'],
            cannot: [{ verb: 'merge', why: 'nothing to merge yet' }],
          },
        ],
        agentsMore: 0,
      },
    ],
    projectsMore: 0,
    talk: [
      { who: 'person', text: 'how is the cart going?', cut: 0, at: '2026-12-16T09:10:00.000Z' },
    ],
    talkMore: 0,
  }
}

/** One live share of a place's, as it would put it up: a task's document, for a week from now. */
export function placeShareOf(n: number, task = 'shop/a'): PlaceShare {
  const at = Date.now()
  return {
    id: n.toString(16).padStart(16, '0'),
    digest: createHash('sha256').update(`token ${n}`).digest('hex'),
    task,
    document: 'plan.md',
    changes: n % 2 === 0,
    comments: true,
    at: new Date(at).toISOString(),
    until: new Date(at + 7 * 24 * 60 * 60_000).toISOString(),
  }
}

/** One agent of a place, looked at, as that place would answer: a screen and a turn. */
export function placeViewOf(task: string): PlaceView {
  return {
    task,
    here: true,
    screen: {
      lines: ['$ pnpm test', 'ok'],
      at: '2026-12-16T09:12:00.000Z',
      above: 0,
      cut: 0,
      taken: 0,
    },
    why: null,
    conversation: {
      rev: 'c2',
      turns: [
        {
          id: '1',
          at: '2026-12-16T09:11:00.000Z',
          kind: 'reply',
          text: 'The tests pass.',
          tool: null,
          brief: null,
          outcome: null,
          more: false,
        },
      ],
      more: 0,
      earlier: false,
      taken: 0,
    },
    unread: null,
  }
}

/** Wait until something is so, or say what never was. */
async function until(what: () => boolean, label: string): Promise<void> {
  const end = Date.now() + TIMEOUT
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** The server suite: any `tade/1` server, driven by raw frames. */
export function serverConformance(name: string, open: () => Promise<ServerUnderTest>): void {
  describe(`tade/1 server conformance: ${name}`, () => {
    let server: ServerUnderTest
    const sockets: Raw[] = []
    const socket = async (token: string, caps?: Partial<Record<Capability, boolean>>) => {
      const got = await welcomed(server, token, caps)
      sockets.push(got.raw)
      return got
    }

    beforeEach(async () => {
      server = await open()
    })
    afterEach(async () => {
      for (const one of sockets.splice(0)) one.close()
      await server.close()
    })

    it('links a device by its code: waiting, linked once, then gone', async () => {
      const keys = makeDeviceKey()
      const given = await askToLink({
        url: server.url,
        key: keys.publicKey,
        label: 'a laptop',
        kind: 'local',
      })
      expect(given.user_code).toMatch(/^[B-Z]{4}-[B-Z]{4}$/)
      expect(await pollOnce(server.url, given.device_code)).toEqual({ waiting: true })
      await server.approve(given.user_code)
      const polled = await pollOnce(server.url, given.device_code)
      expect('linked' in polled && polled.linked.user).toMatch(/^u_/)
      expect(await pollOnce(server.url, given.device_code)).toEqual({ ended: 'expired_or_refused' })
    })

    it('refuses a key that is not a device key, and a browser asking for a code', async () => {
      expect(
        (
          await post(server.url, '/v1/devices/link', {
            key: 'x'.repeat(60),
            label: 'x',
            kind: 'local',
          })
        ).status,
      ).toBe(400)
      const keys = makeDeviceKey()
      expect(
        (
          await post(server.url, '/v1/devices/link', {
            key: keys.publicKey,
            label: 'x',
            kind: 'browser',
          })
        ).status,
      ).toBe(400)
    })

    it('mints a session only for a signature by the device, over a nonce used once', async () => {
      const device = await linkDevice(server)
      const other = makeDeviceKey()
      const origin = new URL(server.url).origin
      const asked = await post(server.url, '/v1/sessions/challenge', { device: device.id })
      const forged = await post(server.url, '/v1/sessions', {
        device: device.id,
        nonce: asked.json.nonce,
        signature: signWith(other.privateKey, sessionProof(origin, device.id, asked.json.nonce)),
      })
      expect(forged.status).toBe(401)
      expect(forged.json.why).toBe(SESSION_REFUSED.signature)
      // The nonce went with the failed try.
      const again = await post(server.url, '/v1/sessions', {
        device: device.id,
        nonce: asked.json.nonce,
        signature: signWith(device.privateKey, sessionProof(origin, device.id, asked.json.nonce)),
      })
      expect(again.status).toBe(401)
      expect(again.json.why).toBe(SESSION_REFUSED.nonce)
      expect(await sessionOf(server, device)).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    })

    it('says a nonce lost to a restart apart from a device that is gone, so its client asks again', async () => {
      const device = await linkDevice(server)
      const origin = new URL(server.url).origin
      const asked = await post(server.url, '/v1/sessions/challenge', { device: device.id })
      const nonce = asked.json.nonce as string
      await server.restart()
      const lost = await post(server.url, '/v1/sessions', {
        device: device.id,
        nonce,
        signature: signWith(device.privateKey, sessionProof(origin, device.id, nonce)),
      })
      expect(lost.status).toBe(401)
      expect(lost.json.why).toBe(SESSION_REFUSED.nonce)
      expect(await sessionOf(server, device)).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    })

    it('mints a session for each of one device’s clients asking at once, the second ask not taking the first’s nonce', async () => {
      const device = await linkDevice(server)
      const origin = new URL(server.url).origin
      const ask = () => post(server.url, '/v1/sessions/challenge', { device: device.id })
      const [first, second] = [await ask(), await ask()]
      for (const asked of [second, first]) {
        const nonce = asked.json.nonce as string
        const minted = await post(server.url, '/v1/sessions', {
          device: device.id,
          nonce,
          signature: signWith(device.privateKey, sessionProof(origin, device.id, nonce)),
        })
        expect(minted.status).toBe(201)
      }
    })

    it('welcomes a hello with a session, and says who, which device and its epoch', async () => {
      const device = await linkDevice(server)
      const { welcome } = await socket(await sessionOf(server, device))
      expect(welcome.v).toBe(PROTOCOL)
      expect(welcome.device).toBe(device.id)
      expect(welcome.epoch.length).toBeGreaterThan(0)
      // Declared, never sniffed: each capability it lacks has a sentence.
      for (const [cap, has] of Object.entries(welcome.caps))
        if (has === false) expect(welcome.why[cap as keyof typeof welcome.why]).toBeTruthy()
    })

    it('ends a socket whose first frame is not a hello with a session, and one that sends nonsense', async () => {
      const first = new Raw(server.url)
      sockets.push(first)
      await first.opened()
      first.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      expect((await first.next('bye')).why).toBe('no_session')
      expect((await first.ended()).code).toBe(BYE_CODE)

      const forged = new Raw(server.url)
      sockets.push(forged)
      await forged.opened()
      forged.send({ t: 'hello', v: PROTOCOL, session: 'x'.repeat(43), caps: {}, why: {} })
      expect((await forged.next('bye')).why).toBe('no_session')

      const device = await linkDevice(server)
      const { raw } = await socket(await sessionOf(server, device))
      raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null, extra: true })
      expect((await raw.next('bye')).why).toBe('malformed')
    })

    it('serves a stream from its start: the backlog, caught, then live', async () => {
      const device = await linkDevice(server)
      const { raw } = await socket(await sessionOf(server, device))
      raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { caught } = await backlog(raw, 's1')
      await server.happen()
      const live = await raw.next('ev', (frame) => frame.sub === 's1')
      expect(live.at.seq).toBeGreaterThan(caught.seq)
      expect(live.at.epoch).toBe(caught.epoch)
      expect(live.item.task).not.toBeNull()
    })

    it('hands over at most the newest lines of a long journal’s tasks from null, and stays open', async () => {
      await server.happenMany(BACKLOG_MOST + 40, 0)
      const device = await linkDevice(server)
      const { raw } = await socket(await sessionOf(server, device))
      raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { items, caught } = await backlog(raw, 's1')
      expect(items.length).toBeGreaterThan(0)
      expect(items.length).toBeLessThanOrEqual(BACKLOG_MOST)
      // The newest, in order, and nothing older than the bound let through. `caught`
      // may be past the last line handed over: a line the stream does not keep
      // (linking this device wrote one, with no task) is read past, not sent.
      expect(items.length).toBe(BACKLOG_MOST)
      expect(items.at(-1)?.seq).toBeLessThanOrEqual(caught.seq)
      expect(items.map((one) => one.seq)).toEqual(
        [...items.map((one) => one.seq)].sort((a, b) => a - b),
      )
      expect(raw.frames.some((one) => one.t === 'resync')).toBe(false)
      // And about a megabyte of long lines, however few of them that is.
      await server.happenMany(40, LONG_LINE)
      raw.send({ t: 'sub', id: 's2', stream: 'tasks', from: null })
      const long = await backlog(raw, 's2')
      expect(long.items.length).toBeLessThan(40)
      const sent = long.items.reduce((sum, one) => sum + JSON.stringify(one).length, 0)
      expect(sent).toBeLessThanOrEqual(BACKLOG_BYTES + 2 * LONG_LINE)
      // Still open, and live.
      await server.happen()
      const live = await raw.next('ev', (frame) => frame.sub === 's2')
      expect(live.at.seq).toBeGreaterThan(long.caught.seq)
      expect(raw.closed).toBeNull()
    })

    it('answers a cursor further back than a tasks backlog reaches with resync, then the newest lines', async () => {
      await server.happen()
      const device = await linkDevice(server)
      const { raw } = await socket(await sessionOf(server, device))
      raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { caught } = await backlog(raw, 's1')
      raw.send({ t: 'unsub', id: 's1' })
      await server.happenMany(BACKLOG_MOST + 40, 0)
      raw.send({ t: 'sub', id: 's2', stream: 'tasks', from: caught })
      const resync = await raw.next('resync', (frame) => frame.sub === 's2')
      expect(resync.epoch).toBe(caught.epoch)
      const { items } = await backlog(raw, 's2')
      expect(items.length).toBeGreaterThan(0)
      expect(items.length).toBeLessThanOrEqual(BACKLOG_MOST)
      expect(items.every((one) => one.seq > caught.seq)).toBe(true)
    })

    /** A socket of a device that opens a conversation on its newest lines, and its person's own conversation. */
    const opener = async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const { raw, welcome } = await socket(token, { streams: true, earlier: true })
      const own = `orchestrator:${welcome.user}`
      return { token, raw, welcome, own, stream: `conversation/${own}` }
    }

    /** Every page before `earlier`, oldest first, asked `most` at a time until it says there is no more. */
    const pagesBack = async (
      raw: Raw,
      stream: string,
      epoch: string,
      from: number | null,
      most: number,
    ) => {
      const items: Item[] = []
      let asks = 0
      for (let before = from; before !== null; asks++) {
        const id = `back${asks}`
        raw.send({ t: 'page', id, stream, before: { epoch, seq: before }, most })
        const page = await raw.next('paged', (frame) => frame.id === id)
        expect(page.items.length).toBeLessThanOrEqual(most)
        expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(MAX_FRAME)
        for (const one of page.items) expect(one.seq).toBeLessThan(before)
        if (page.earlier !== null) expect(page.earlier).toBeLessThan(before)
        items.unshift(...page.items)
        before = page.earlier
      }
      return { items, asks }
    }

    it('opens a conversation on its newest lines, and pages back to its start with none lost or said twice', async () => {
      const { token, raw, welcome, own, stream } = await opener()
      expect(welcome.caps.earlier).toBe(true)
      await server.conversed(toolLines(own, 1, 60))
      // Another orchestrator's lines among them are none of these.
      await server.conversed(toolLines(`${own}~${TALKED.id}`, 900, 30))
      await server.conversed(toolLines(own, 61, 60))
      raw.send({ t: 'sub', id: 'n1', stream, from: null, newest: 25 })
      const first = await backlog(raw, 'n1')
      expect(briefs(first.items)).toEqual(upTo(96, 120))
      expect(first.items).toHaveLength(25)
      expect(first.opened?.earlier).toBeGreaterThan(0)
      // What is said while earlier pages are read comes on the stream alone.
      await server.conversed(toolLines(own, 121, 2))
      const back = await pagesBack(
        raw,
        stream,
        first.caught.epoch,
        first.opened?.earlier ?? null,
        20,
      )
      await raw.heard(
        (one) => one.t === 'ev' && one.sub === 'n1' && one.item.detail.brief === '122',
        'the live lines',
      )
      const live = raw.frames.flatMap((one) =>
        one.t === 'ev' && one.sub === 'n1' ? [one.item] : [],
      )
      const all = [...back.items, ...first.items, ...live]
      expect(briefs(all)).toEqual(upTo(1, 122))
      expect(all.map((one) => one.seq)).toEqual(
        [...new Set(all.map((one) => one.seq))].sort((a, b) => a - b),
      )
      // And it is what a device that reads the whole conversation is sent, line for line.
      const older = await socket(token, { streams: true })
      older.raw.send({ t: 'sub', id: 'o1', stream, from: null })
      const whole = await backlog(older.raw, 'o1')
      expect(whole.opened).toBeUndefined()
      expect(whole.items).toEqual(all)
      expect(raw.closed).toBeNull()
    })

    it('says there is nothing earlier where the newest lines are all there is', async () => {
      const { raw, own, stream } = await opener()
      await server.conversed(toolLines(own, 1, 3))
      raw.send({ t: 'sub', id: 'n1', stream, from: null, newest: BACKLOG_MOST })
      const { items, opened } = await backlog(raw, 'n1')
      expect(briefs(items)).toEqual([1, 2, 3])
      expect(opened).toEqual({ earlier: null, turn: null })
    })

    it('goes on from a cursor with what came after it, and with too much after it says resync and opens on the newest', async () => {
      const { raw, own, stream } = await opener()
      await server.conversed(toolLines(own, 1, 40))
      raw.send({ t: 'sub', id: 'n1', stream, from: null, newest: 10 })
      const { caught } = await backlog(raw, 'n1')
      raw.send({ t: 'unsub', id: 'n1' })
      // More than it opens on, and not too much: every one of them.
      await server.conversed(toolLines(own, 41, 30))
      raw.send({ t: 'sub', id: 'n2', stream, from: caught, newest: 10 })
      const since = await backlog(raw, 'n2')
      expect(briefs(since.items)).toEqual(upTo(41, 70))
      expect(since.opened).toBeUndefined()
      expect(raw.frames.some((one) => one.t === 'resync')).toBe(false)
      raw.send({ t: 'unsub', id: 'n2' })
      await server.conversed(toolLines(own, 71, BACKLOG_MOST + 1))
      raw.send({ t: 'sub', id: 'n3', stream, from: since.caught, newest: 10 })
      await raw.next('resync', (frame) => frame.sub === 'n3')
      const again = await backlog(raw, 'n3')
      expect(briefs(again.items)).toEqual(upTo(BACKLOG_MOST + 62, BACKLOG_MOST + 71))
      expect(again.opened?.earlier).toBeGreaterThan(0)
    })

    it('opens on the newest after a resync for an epoch it does not know, and refuses a page of one', async () => {
      const { raw, own, stream } = await opener()
      await server.conversed(toolLines(own, 1, 30))
      const gone = { epoch: 'not-this-one', seq: 5 }
      raw.send({ t: 'sub', id: 'n1', stream, from: gone, newest: 10 })
      await raw.next('resync', (frame) => frame.sub === 'n1')
      const { items, opened } = await backlog(raw, 'n1')
      expect(briefs(items)).toEqual(upTo(21, 30))
      expect(opened?.earlier).toBeGreaterThan(0)
      raw.send({ t: 'page', id: 'p1', stream, before: gone, most: 10 })
      expect((await raw.next('refused', (frame) => frame.id === 'p1')).why).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('says which turn is in flight where it began before the newest lines, and not once it ended', async () => {
      const { raw, own, stream } = await opener()
      await server.conversed([{ type: TURN_TYPE, detail: { conversation: own, busy: true } }])
      await server.conversed(toolLines(own, 1, 30))
      raw.send({ t: 'sub', id: 'n1', stream, from: null, newest: 10 })
      const { caught, opened } = await backlog(raw, 'n1')
      const { items } = await pagesBack(raw, stream, caught.epoch, opened?.earlier ?? null, 100)
      const began = items.findLast((one) => turnOf(one)?.busy === true)
      expect(began).toBeDefined()
      expect(opened?.turn).toBe(began?.seq)
      await server.conversed([{ type: TURN_TYPE, detail: { conversation: own, busy: false } }])
      await server.conversed(toolLines(own, 31, 30))
      raw.send({ t: 'sub', id: 'n2', stream, from: null, newest: 10 })
      expect((await backlog(raw, 'n2')).opened?.turn).toBeNull()
    })

    it('cuts a page of long lines to what a frame carries, and the next goes on from there', async () => {
      const { raw, own, stream } = await opener()
      await server.conversed(toolLines(own, 1, 12, 20_000))
      raw.send({ t: 'sub', id: 'n1', stream, from: null, newest: 2 })
      const { items, caught, opened } = await backlog(raw, 'n1')
      const back = await pagesBack(raw, stream, caught.epoch, opened?.earlier ?? null, 100)
      expect(back.asks).toBeGreaterThan(1)
      expect(briefs([...back.items, ...items])).toEqual(upTo(1, 12))
    })

    it('refuses in words the newest lines of anything but a conversation, and to a device whose hello does not read them', async () => {
      const { token, raw, stream, welcome } = await opener()
      const before = { epoch: welcome.epoch, seq: 1 }
      raw.send({ t: 'sub', id: 'n1', stream: 'tasks', from: null, newest: 10 })
      expect((await raw.next('refused', (frame) => frame.id === 'n1')).why).toBeTruthy()
      raw.send({ t: 'page', id: 'p1', stream: 'tasks', before, most: 10 })
      expect((await raw.next('refused', (frame) => frame.id === 'p1')).why).toBeTruthy()
      const theirs = 'conversation/orchestrator:u_zz'
      raw.send({ t: 'page', id: 'p2', stream: theirs, before, most: 10 })
      expect((await raw.next('refused', (frame) => frame.id === 'p2')).why).toBeTruthy()
      expect(raw.closed).toBeNull()
      const older = await socket(token, { streams: true })
      older.raw.send({ t: 'sub', id: 'n2', stream, from: null, newest: 10 })
      expect((await older.raw.next('refused', (frame) => frame.id === 'n2')).why).toBeTruthy()
      older.raw.send({ t: 'page', id: 'p3', stream, before, most: 10 })
      expect((await older.raw.next('refused', (frame) => frame.id === 'p3')).why).toBeTruthy()
      expect(older.raw.closed).toBeNull()
    })

    it('lets a reader that falls far behind go with bye behind, never closing', async () => {
      const device = await linkDevice(server)
      const slow = new SlowReader(server.url)
      try {
        await slow.welcomed(await sessionOf(server, device))
        slow.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
        await slow.until((frame) => frame.t === 'caught', 'the backlog')
        // It stops reading; the stream goes on, a megabyte at a time, until the server lets it go.
        slow.pause()
        let written = 0
        while (server.connected().includes(device.id)) {
          if (written > BEHIND_MOST) throw new Error(`still open after ${written} bytes unread`)
          await server.happenMany(20, LONG_LINE)
          written += 20 * LONG_LINE
        }
        slow.resume()
        const bye = await slow.until((frame) => frame.t === 'bye', 'a bye')
        expect(bye).toEqual({ t: 'bye', why: 'behind' })
        expect((await slow.ended()).code).toBe(BYE_CODE)
      } finally {
        slow.close()
      }
    })

    it('resumes a stream from a cursor: exactly what was missed', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const first = await socket(token)
      first.raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { items: before, caught } = await backlog(first.raw, 's1')
      first.raw.close()
      await server.happen()
      await server.happen()
      const second = await socket(token)
      second.raw.send({ t: 'sub', id: 's2', stream: 'tasks', from: caught })
      const { items } = await backlog(second.raw, 's2')
      expect(items).toHaveLength(2)
      expect(items.every((one) => one.seq > caught.seq)).toBe(true)
      expect(items.some((one) => before.some((old) => old.seq === one.seq))).toBe(false)
      expect(second.raw.frames.some((one) => one.t === 'resync')).toBe(false)
    })

    it('answers a cursor of another epoch with resync, then the stream from its start', async () => {
      await server.happen()
      const device = await linkDevice(server)
      const { raw } = await socket(await sessionOf(server, device))
      raw.send({ t: 'sub', id: 's0', stream: 'tasks', from: null })
      const whole = await backlog(raw, 's0')
      expect(whole.items.length).toBeGreaterThan(0)
      raw.send({
        t: 'sub',
        id: 's1',
        stream: 'tasks',
        from: { epoch: 'not-this-one', seq: whole.caught.seq },
      })
      const resync = await raw.next('resync', (frame) => frame.sub === 's1')
      const { items } = await backlog(raw, 's1')
      // From its start: every line the stream has, not those after the stale cursor.
      expect(items.map((one) => one.seq)).toEqual(whole.items.map((one) => one.seq))
      expect(resync.epoch).not.toBe('not-this-one')
    })

    it('keeps its epoch across a restart, so a client resumes rather than starting over', async () => {
      await server.happen()
      const device = await linkDevice(server)
      const first = await socket(await sessionOf(server, device))
      first.raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { items: before, caught } = await backlog(first.raw, 's1')
      expect(before.length).toBeGreaterThan(0)
      first.raw.close()

      await server.restart()
      await server.happen()

      // The device is still linked, and mints a session again by signing.
      const second = await socket(await sessionOf(server, device))
      expect(second.welcome.epoch).toBe(caught.epoch)
      second.raw.send({ t: 'sub', id: 's2', stream: 'tasks', from: caught })
      const { items } = await backlog(second.raw, 's2')
      expect(second.raw.frames.some((one) => one.t === 'resync')).toBe(false)
      expect(items.length).toBeGreaterThan(0)
      expect(items.every((one) => one.seq > caught.seq)).toBe(true)
    })

    it('changes its epoch when its history is lost, and a returning cursor is resynced', async () => {
      const device = await linkDevice(server)
      const first = await socket(await sessionOf(server, device))
      first.raw.send({ t: 'sub', id: 's1', stream: 'tasks', from: null })
      const { caught } = await backlog(first.raw, 's1')
      first.raw.close()
      await server.loseHistory()
      const second = await socket(await sessionOf(server, device))
      expect(second.welcome.epoch).not.toBe(caught.epoch)
      second.raw.send({ t: 'sub', id: 's2', stream: 'tasks', from: caught })
      expect((await second.raw.next('resync', (frame) => frame.sub === 's2')).epoch).toBe(
        second.welcome.epoch,
      )
    })

    it('takes a say once per key, and answers the same key with the first answer', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!welcome.caps.says) {
        expect(welcome.why.says).toBeTruthy()
        return
      }
      const conversation = `orchestrator:${welcome.user}`
      // Somebody else's orchestrator is theirs alone: refused, not an empty stream.
      raw.send({ t: 'sub', id: 's0', stream: 'conversation/orchestrator:u_zz', from: null })
      expect((await raw.next('refused', (frame) => frame.id === 's0')).why).toBeTruthy()
      raw.send({ t: 'sub', id: 's1', stream: `conversation/${conversation}`, from: null })
      const { caught } = await backlog(raw, 's1')
      const words = key()
      raw.send({ t: 'say', id: 'y1', conversation, text: 'what is running?', key: words })
      const said = await raw.next('said', (frame) => frame.id === 'y1')
      expect(said.again).toBe(false)
      expect(said.at.seq).toBeGreaterThan(caught.seq)
      const heard = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && frame.at.seq === said.at.seq,
      )
      expect(heard.item.message).toMatchObject({
        conversation,
        role: 'person',
        text: 'what is running?',
      })
      raw.send({ t: 'say', id: 'y2', conversation, text: 'what is running?', key: words })
      const again = await raw.next('said', (frame) => frame.id === 'y2')
      expect(again).toMatchObject({ again: true, at: said.at })
    })

    it('says the orchestrator’s turn on its conversation, and stops only the turn it was asked to', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const conversation = `orchestrator:${welcome.user}`
      if (!server.thinking) {
        raw.send({ t: 'interrupt', id: 'i1', conversation, turn: 1 })
        expect((await raw.next('refused', (frame) => frame.id === 'i1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      await server.thinking()
      raw.send({ t: 'sub', id: 's1', stream: `conversation/${conversation}`, from: null })
      await backlog(raw, 's1')
      raw.send({ t: 'say', id: 'y1', conversation, text: 'think it over', key: key() })
      await raw.next('said', (frame) => frame.id === 'y1')
      const began = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && turnOf(frame.item)?.busy === true,
      )
      expect(began.item.detail.conversation).toBe(conversation)
      // Somebody else's conversation is theirs, and a turn that is not this one is not stopped.
      raw.send({ t: 'interrupt', id: 'i2', conversation: 'orchestrator:u_zz', turn: began.at.seq })
      expect((await raw.next('refused', (frame) => frame.id === 'i2')).why).toBeTruthy()
      raw.send({ t: 'interrupt', id: 'i3', conversation, turn: began.at.seq + 1_000 })
      expect((await raw.next('refused', (frame) => frame.id === 'i3')).why).toBeTruthy()
      raw.send({ t: 'interrupt', id: 'i4', conversation, turn: began.at.seq })
      await raw.next('interrupted', (frame) => frame.id === 'i4')
      const ended = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && turnOf(frame.item)?.busy === false,
      )
      expect(ended.at.seq).toBeGreaterThan(began.at.seq)
      // Over: the same press again stops nothing, and says so.
      raw.send({ t: 'interrupt', id: 'i5', conversation, turn: began.at.seq })
      expect((await raw.next('refused', (frame) => frame.id === 'i5')).why).toBeTruthy()
    })

    it('says each tool the orchestrator reached for on its conversation, never a key or its answer', async () => {
      if (!server.toolCalled) return
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const conversation = `orchestrator:${welcome.user}`
      raw.send({ t: 'sub', id: 's1', stream: `conversation/${conversation}`, from: null })
      await backlog(raw, 's1')
      await server.toolCalled()
      const heard = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && frame.item.type === TOOL_TYPE,
      )
      const line = toolOf(heard.item)
      expect(line).toMatchObject({ tool: TOOL_CALLED.tool, outcome: 'failed' })
      expect(heard.item.detail.conversation).toBe(conversation)
      expect(heard.item.message).toBeUndefined()
      const brief = line?.brief ?? ''
      expect(brief).toMatch(/^"?deploy --token/)
      expect([...brief].length).toBeLessThanOrEqual(TOOL_BRIEF_MOST)
      expect(brief.endsWith('…')).toBe(true)
      const said = JSON.stringify(heard.item)
      expect(said).not.toContain(TOOL_CALLED.key)
      expect(said).not.toContain(TOOL_CALLED.stays)
      // A device that did not say `toolPreview` is handed no field it does not know.
      expect(Object.hasOwn(heard.item.detail, 'preview')).toBe(false)
      expect(Object.hasOwn(heard.item.detail, 'took')).toBe(false)
    })

    it('says what a tool answered in one cleaned line, only to a device that reads it', async () => {
      if (!server.toolCalled) return
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device), {
        streams: true,
        toolPreview: true,
      })
      if (welcome.caps.toolPreview !== true) {
        expect(welcome.why.toolPreview).toBeTruthy()
        return
      }
      const conversation = `orchestrator:${welcome.user}`
      raw.send({ t: 'sub', id: 's1', stream: `conversation/${conversation}`, from: null })
      await backlog(raw, 's1')
      await server.toolCalled()
      const heard = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && frame.item.type === TOOL_TYPE,
      )
      const preview = toolOf(heard.item)?.preview ?? ''
      expect(preview.startsWith(TOOL_CALLED.begins)).toBe(true)
      expect(preview).not.toMatch(/[\n\r]/)
      expect(preview.length).toBeLessThanOrEqual(TOOL_PREVIEW_MOST)
      expect(preview.endsWith('…')).toBe(true)
      // How long it ran, where the server saw it answer (#109): never a duration of nothing.
      const took = toolOf(heard.item)?.took ?? null
      if (took !== null) expect(took).toBe(TOOL_CALLED.took)
      const said = JSON.stringify(heard.item)
      expect(said).not.toContain(TOOL_CALLED.key)
      expect(said).not.toContain(TOOL_CALLED.stays)
    })

    it('says where a project of yours stands, and refuses one it has not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!server.standing) {
        expect(welcome.caps.looks).not.toBe(true)
        raw.send({ t: 'look', id: 'l1', project: 'demo' })
        expect((await raw.next('refused', (frame) => frame.id === 'l1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.looks).toBe(true)
      const project = await server.standing()
      raw.send({ t: 'look', id: 'l2', project })
      // Read against the schema by the socket: every revision a verb echoes is there.
      const looked = await raw.next('looked', (frame) => frame.id === 'l2')
      expect(looked.standing.project).toBe(project)
      expect(looked.standing.queued.length + looked.standing.schedules.length).toBeGreaterThan(0)
      raw.send({ t: 'look', id: 'l3', project: 'no-such-project' })
      expect((await raw.next('refused', (frame) => frame.id === 'l3')).why).toBeTruthy()
      // Only clients that can parse the new field get it on the same frame.
      expect(looked.standing).not.toHaveProperty('startSizes')
      const modern = await socket(await sessionOf(server, device), { startSizes: true })
      modern.raw.send({ t: 'look', id: 'l4', project })
      expect((await modern.raw.next('looked')).standing.startSizes).toEqual([
        startSizesFor(`${project}/next`),
      ])
    })

    it('says a project’s whole queue and its schedules’ revision only to a device that reads them', async () => {
      if (!server.standing) return
      const device = await linkDevice(server)
      const project = await server.standing()
      // An older device reads neither field on a strict `looked` frame, so it is sent neither.
      const older = await socket(await sessionOf(server, device))
      older.raw.send({ t: 'look', id: 'q1', project })
      const before = (await older.raw.next('looked', (frame) => frame.id === 'q1')).standing
      expect(before).not.toHaveProperty('queue')
      expect(before).not.toHaveProperty('schedulesRev')
      const newer = await socket(await sessionOf(server, device), { queuePresses: true })
      newer.raw.send({ t: 'look', id: 'q2', project })
      const after = (await newer.raw.next('looked', (frame) => frame.id === 'q2')).standing
      if (newer.welcome.caps.queuePresses !== true) {
        // A server that does not say it says why, and sends neither field all the same.
        expect(newer.welcome.why.queuePresses).toBeTruthy()
        expect(after).not.toHaveProperty('queue')
        expect(after).not.toHaveProperty('schedulesRev')
        return
      }
      // Read against the schema by the socket: what `queues` and `schedule` echo as `was`.
      expect(after.queue?.rev).toBeTruthy()
      expect(typeof after.queue?.paused).toBe('boolean')
      expect(after.schedulesRev).toBeTruthy()
    })

    it('says what waits on you, each task with the revision its verbs echo', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!server.waiting) {
        expect(welcome.caps.glances).not.toBe(true)
        raw.send({ t: 'glance', id: 'g1' })
        expect((await raw.next('refused', (frame) => frame.id === 'g1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.glances).toBe(true)
      const task = await server.waiting()
      raw.send({ t: 'glance', id: 'g2' })
      // Read against the schema by the socket: every row carries its revision.
      const glanced = await raw.next('glanced', (frame) => frame.id === 'g2')
      const row = glanced.glance.tasks.find((one) => one.task === task)
      expect(row?.wantsYou || row?.question || row?.approval !== null).toBe(true)
      expect(row?.rev).toBeTruthy()
      expect(glanced.glance.projects.map((one) => one.name)).toContain(row?.project)
    })

    it('says the whole Inbox only to a device whose hello says `inbox`, and why where it does not', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const newer = await socket(token, { streams: true, inbox: true })
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      if (newer.welcome.caps.inbox !== true) {
        // A server that cannot say it says why, and puts no Inbox on a glance.
        expect(newer.welcome.why.inbox).toBeTruthy()
        expect((await glanceOn(newer.raw, 'i0'))?.waiting).toBeUndefined()
        expect(newer.raw.closed).toBeNull()
        return
      }
      if (server.waiting) await server.waiting()
      const glance = await glanceOn(newer.raw, 'i1')
      expect(newer.raw.closed).toBeNull()
      const rows = glance?.waiting ?? []
      // What waits on the person is in it, each with its group, whose it is and the card's presses.
      if (server.waiting) expect(rows.some((one) => one.owner === 'person')).toBe(true)
      for (const one of rows) {
        expect(one.key).toBeTruthy()
        // A question's presses are its options, as the window's card offers them.
        if (one.options.length > 0 && one.kind === 'asked') expect(one.answers).toEqual(one.options)
        if (one.kind === 'approval') expect(one.answers.slice(0, 2)).toEqual(['Allow', 'Deny'])
        if (one.sort === 'leftovers') expect(one.answers).toEqual(['Start each', 'Leave all'])
        if (one.sort === 'capped') expect(one.answers).toEqual(['Resume'])
      }
      expect(glance?.waitingMore).toBeGreaterThanOrEqual(0)
      // A device whose hello does not say `inbox` is sent none of it: it would refuse the frame.
      const older = await socket(token, { streams: true })
      const plain = await glanceOn(older.raw, 'i2')
      expect(plain).not.toHaveProperty('waiting')
      expect(plain).not.toHaveProperty('waitingMore')
      expect(older.raw.closed).toBeNull()
    })

    it('reads one agent’s menu as its window builds it where it says `menus`, and says why where it does not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const read = async (id: string, task: string, query = '') => {
        raw.send({ t: 'read', id, place: 'here', ask: { name: 'menu', task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const { task } = await server.parkable()
      if (welcome.caps.menus !== true) {
        expect(welcome.why.menus).toBeTruthy()
        const refused = await read('m0', task)
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      const said = MenuSaid.parse(JSON.parse((await read('m1', task)).body ?? '{}'))
      expect(said.task).toBe(task)
      expect(said.here).toBe(true)
      // The window's own list: its items in its order, each off with a reason or pressable.
      const ids = said.items.map((one) => one.id)
      for (const id of ['open', 'start', 'stop', 'rename', 'model', 'remove'])
        expect(ids, id).toContain(id)
      for (const one of said.items) {
        if (one.act.kind === 'verb' || one.act.kind === 'type' || one.act.kind === 'choose')
          expect(one.act.verb).toMatch(/^[a-z][a-z-]*$/)
      }
      expect(said.items.find((one) => one.id === 'rename')?.act.kind).toBe('type')
      expect(said.items.find((one) => one.id === 'model')?.act.kind).toBe('choose')
      // A task nobody has is no menu, said as a task this device does not read; a query is refused.
      const none = MenuSaid.parse(JSON.parse((await read('m2', 'app/nobody-here')).body ?? '{}'))
      expect(none.items).toEqual([])
      for (const [id, name, query] of [
        ['m3', task, 'x=1'],
        ['m4', '../etc', ''],
      ] as const) {
        const refused = await read(id, name, query)
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(raw.closed).toBeNull()
    })

    it('reads what a project’s work has come to where it says `trees`, and says why where it does not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const read = async (id: string, task: string, query: string) => {
        raw.send({ t: 'read', id, place: 'here', ask: { name: 'tree', task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (welcome.caps.trees !== true || !server.committing) {
        if (welcome.caps.trees !== true) {
          expect(welcome.why.trees).toBeTruthy()
          const refused = await read('t0', 'demo', 'kind=checks')
          expect(refused.body).toBeNull()
          expect(refused.refused).toBeTruthy()
        }
        expect(raw.closed).toBeNull()
        return
      }
      const { task } = await server.committing()
      const project = task.split('/')[0] ?? ''
      const answer = async <K extends keyof typeof TREE_SAID>(
        id: string,
        of: string,
        kind: K,
        rest = '',
      ): Promise<z.infer<(typeof TREE_SAID)[K]>> => {
        const got = await read(id, of, `kind=${kind}${rest}`)
        expect(got.refused, `${kind}: ${got.refused}`).toBeNull()
        // Each kind's own shape, which indexing by a generic key widens to the union of them all.
        return TREE_SAID[kind].parse(JSON.parse(got.body ?? '{}')) as z.infer<(typeof TREE_SAID)[K]>
      }
      // A tree's checks, with the revision its `check` and `overrule` compare, and `unknown` never green.
      const checks = await answer('t1', task, 'checks')
      expect(checks.rev).toBeTruthy()
      expect(['pass', 'fail', 'unknown']).toContain(checks.state)
      // One commit of its own, as the Desk opens it, named by the id the `commits` read said.
      raw.send({
        t: 'read',
        id: 't2',
        place: 'here',
        ask: { name: 'commits', task, n: null, query: '' },
      })
      const sha = CommitsSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 't2')).body ?? '{}'),
      ).commits[0]?.sha
      // `committing` made commits carrying the task's trailer, so there is one to open.
      expect(sha).toBeDefined()
      const commit = await answer('t3', task, 'commit', `&sha=${sha}`)
      expect(commit.why).toBeNull()
      expect(commit.commit?.sha).toBe(sha)
      expect(commit.commit?.task).toBe(task)
      // A log no run named is not there: said in words, never read as a path.
      const log = await answer('t4', task, 'log', '&check=nothing-ran&log=x')
      expect(log.words).toBe('')
      expect(log.why).toBeTruthy()
      // The findings and a project's reviews each answer, with why where nothing reads them.
      const findings = await answer('t5', task, 'findings')
      expect(findings.judge === 'none' ? findings.findings : []).toEqual([])
      const reviews = await answer('t6', project, 'reviews')
      // A project with no reviews read says why, which is never an empty list said as none.
      expect(reviews.reviews.length > 0 || reviews.why !== null).toBe(true)
      // A kind it has not, a tree named in the query, and a review of a task's own are refused.
      for (const [id, of, query] of [
        ['t7', task, 'kind=folder&path=a'],
        ['t8', task, `kind=checks&project=${project}`],
        ['t9', task, 'kind=reviews'],
        ['ta', '../etc', 'kind=checks'],
        ['tb', task, 'kind=checks&skip=1'],
      ] as const) {
        const refused = await read(id, of, query)
        expect(refused.body, query).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(raw.closed).toBeNull()
    })

    it('reads usage over a window, grouped, where it says `usage`, and says why where it does not', async () => {
      // Its own Tade running, where a server's reads wait on one (`committing` holds it).
      await server.committing?.()
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const read = async (id: string, query: string, task = 'here') => {
        raw.send({ t: 'read', id, place: 'here', ask: { name: 'usage', task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (welcome.caps.usage !== true) {
        expect(welcome.why.usage).toBeTruthy()
        const refused = await read('u0', 'window=7d&by=agent')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      for (const [id, window, by] of [
        ['u1', '7d', 'agent'],
        ['u2', '30d', 'project'],
        ['u3', 'all', 'model'],
      ] as const) {
        const got = await read(id, `window=${window}&by=${by}`)
        expect(got.refused).toBeNull()
        const said = UsageSaid.parse(JSON.parse(got.body ?? '{}'))
        expect([said.window, said.by]).toEqual([window, by])
        // The tabs in the panel's own words, every window and grouping.
        expect(said.windows.map((one) => one.id)).toEqual([...USAGE_WINDOWS])
        expect(said.bys.map((one) => one.id)).toEqual([...USAGE_BY])
        // Nothing priced is never drawn as nought: a total with no cost says so.
        if (!said.hasCost) expect(said.usd).toBe(0)
      }
      // Left out, the panel's first tab; a window or grouping it has not, or a task, is refused.
      const plain = UsageSaid.parse(JSON.parse((await read('u4', '')).body ?? '{}'))
      expect([plain.window, plain.by]).toEqual(['7d', 'agent'])
      for (const [id, query, task] of [
        ['u5', 'window=year', 'here'],
        ['u6', 'by=harness', 'here'],
        ['u7', 'window=7d&x=1', 'here'],
        ['u8', '', 'app/a'],
      ] as const) {
        const refused = await read(id, query, task)
        expect(refused.body, query).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(raw.closed).toBeNull()
    })

    it('reads the rest of its own pages each where it says it, and says why where it does not', async () => {
      const held = server.pages ? await server.pages() : null
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      let n = 0
      const read = async (name: PageRead, task: string, query: string) => {
        const id = `pg${n++}`
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      // Every read of them is said, or refused in words, never left unsaid.
      for (const cap of PAGE_CAPS) {
        if (welcome.caps[cap] === true) continue
        expect(welcome.why[cap], cap).toBeTruthy()
      }
      for (const [name, cap] of Object.entries(PAGE_READS) as [PageRead, PageCap][]) {
        if (welcome.caps[cap] === true) continue
        const refused = await read(name, 'here', '')
        expect(refused.body, name).toBeNull()
        expect(refused.refused, name).toBeTruthy()
      }
      const said = async <T>(name: PageRead, task: string, query: string, schema: z.ZodType<T>) => {
        const got = await read(name, task, query)
        expect(got.refused, `${name}: ${got.refused}`).toBeNull()
        // No answer carries a key the machine knows, whatever page it is.
        expect(got.body ?? '').not.toContain(SETTING_KEY)
        return schema.parse(JSON.parse(got.body ?? '{}'))
      }
      if (welcome.caps.plainPages === true && held !== null) {
        // A settings group as the page draws it: rows, each change with the `was` `set` takes.
        const group = await said('plain', 'settings', `at=${PAGED_GROUP}`, PlainSaid)
        expect(group.page).toBe('settings')
        const rows = group.parts.flatMap((part) => part.rows)
        expect(rows.length).toBeGreaterThan(0)
        for (const one of rows) if (one.edit) expect(one.edit.press.was).toBeTruthy()
        // Extensions: one read carries every one there is, extensions, tool servers and Tade's own,
        // each row opening its own page. Turning one on is only ever the press of the page that
        // shows all of it: its switch opens that, and carries nothing that could be sent.
        const list = await said('plain', 'extensions', '', PlainSaid)
        expect(list.why === null || list.parts.length === 0).toBe(true)
        const listed = list.parts.filter((part) => part.list === true)
        for (const row of listed.flatMap((part) => part.rows)) {
          expect(row.to?.page, row.key).toBe('extensions')
          expect(row.icon, row.key).toBeTruthy()
        }
        const ones = listed
          .flatMap((part) => part.rows)
          .filter((row) => row.to?.at.startsWith('one/') === true)
        for (const row of ones) {
          const one = await said('plain', 'extensions', `at=${row.to?.at}`, PlainSaid)
          expect(one.name, row.key).toBe(row.name)
          expect(one.up?.at, row.key).toBe('')
          const flips = one.parts.flatMap((part) => part.rows).filter((each) => 'switch' in each)
          for (const flip of flips) {
            const press = flip.presses[0]
            if (flip.switch === true)
              expect(press, row.key).toMatchObject({ verb: 'tool', to: null })
            else if (press?.off === '')
              expect(press, row.key).toMatchObject({
                verb: 'enable',
                was: '',
                to: { page: 'extensions', at: row.to?.at.replace(/^one/, 'on') },
              })
          }
        }
        // A page it has not, or a key it does not take, is refused.
        expect((await read('plain', 'nothing', '')).body).toBeNull()
        expect((await read('plain', 'settings', 'x=1')).body).toBeNull()
      }
      if (welcome.caps.notes === true && held !== null) {
        const notes = await said('notes', 'here', '', NotesSaid)
        const one = notes.notes.find((note) => note.text === PAGED_NOTE)
        expect(one?.key).toMatch(/^n[0-9a-f]{16}$/)
        // Found by its words, and only those.
        const found = await said('notes', 'here', 'find=refunds', NotesSaid)
        expect(found.notes.every((note) => note.text.includes('refunds'))).toBe(true)
        expect((await read('notes', 'app/a', '')).body).toBeNull()
      }
      if (welcome.caps.skills === true) {
        const skills = await said('skills', 'here', '', SkillsSaid)
        expect(skills.skills.length + skills.commands.length > 0 || skills.why !== null).toBe(true)
        expect((await read('skills', 'here', 'x=1')).body).toBeNull()
      }
      if (welcome.caps.answers === true) {
        // A call no record holds is said as not here, never an empty answer.
        const none = await said('answer', 'here', 'call=nothing-called', AnswerSaid)
        expect(none.says).not.toBe('words')
        expect((await read('answer', 'here', '')).body).toBeNull()
      }
      if (welcome.caps.chatFind === true) {
        const found = await said('chat find', 'here', 'q=refunds&before=~', ChatFoundPageSaid)
        expect(Array.isArray(found.found)).toBe(true)
        expect((await read('chat find', 'here', 'before=~')).body).toBeNull()
        const page = await said('chat page', 'here', 'page=end', ChatPlaceSaid)
        expect(Array.isArray(page.rows)).toBe(true)
      }
      if (welcome.caps.saidFind === true) {
        const found = await said('said find', 'here', 'q=refunds', SaidFoundPageSaid)
        expect(found.found.length > 0 || found.why !== null || found.behind >= 0).toBe(true)
        expect((await read('said find', 'here', '')).body).toBeNull()
      }
      if (welcome.caps.lists === true) {
        const lists = await said('lists', 'here', '', ListsSaid)
        // A section is drawn with rows or a problem, never as an empty heading.
        for (const one of lists.sections)
          expect(one.rows.length > 0 || one.problem !== null).toBe(true)
        expect((await read('lists', 'here', 'project=../x')).body).toBeNull()
      }
      if (welcome.caps.devices === true) {
        const devices = await said('devices', 'here', '', DevicesSaid)
        // The device asking is among them, said as itself; nothing about any is a key.
        expect(devices.devices.filter((one) => one.you)).toHaveLength(1)
      }
      if (welcome.caps.roots === true) {
        const roots = await said('roots', 'here', '', RootsSaid)
        expect(roots.roots.length > 0 || roots.why !== null).toBe(true)
      }
      if (welcome.caps.jobOpen === true) {
        // A job is opened by its id and nothing else: none by that id is said, never an empty one.
        const none = await read('job', 'here', 'id=j-000000')
        expect(none.body).toBeNull()
        expect(none.refused).toBeTruthy()
        for (const query of ['', 'id=../x', 'id=j-000000&from=1&before=2', 'id=j-000000&path=/etc'])
          expect((await read('job', 'here', query)).body, query).toBeNull()
      }
      if (welcome.caps.gateLooks === true) {
        // A task no gate looked at says no looks; a project that is nobody's here may be refused in words.
        const none = await read('gate looks', 'nowhere/nothing', '')
        if (none.body === null) expect(none.refused).toBeTruthy()
        else expect(GateLooksSaid.parse(JSON.parse(none.body))).toEqual({ looks: [], open: null })
        for (const query of ['at=x', 'path=/etc', 'at=1&at=2'])
          expect((await read('gate looks', 'nowhere/nothing', query)).body, query).toBeNull()
        // A picture is one name of one look: none by it is `gone`, and a path is no name.
        const gone = await read('gate picture', 'nowhere/nothing', 'at=1&file=a.png')
        if (gone.body === null) expect(gone.refused).toBeTruthy()
        else
          expect(GatePictureSaid.parse(JSON.parse(gone.body))).toMatchObject({
            type: null,
            data: '',
            why: 'gone',
          })
        for (const query of ['', 'at=1&file=../a.png', 'at=1&file=/etc/a.png'])
          expect((await read('gate picture', 'nowhere/nothing', query)).body, query).toBeNull()
      }
      expect(raw.closed).toBeNull()
    })

    it('nudges only a device whose hello says `changed` when a glance moves, at most once a second', async () => {
      const held = server.pages ? await server.pages() : null
      const token = await sessionOf(server, await linkDevice(server))
      const older = await socket(token)
      const newer = await socket(token, { streams: true, changed: true })
      if (newer.welcome.caps.changed !== true || held === null) {
        if (newer.welcome.caps.changed !== true) expect(newer.welcome.why.changed).toBeTruthy()
        return
      }
      await held.move()
      await newer.raw.next('changed')
      // An older device is never sent a frame it would read as malformed.
      expect(older.raw.frames.some((frame) => frame.t === 'changed')).toBe(false)
      expect(older.raw.closed).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    it('says the questions waiting on you only to a device whose hello reads them', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const older = await socket(token)
      if (!server.waiting) {
        older.raw.send({ t: 'glance', id: 'g1' })
        expect((await older.raw.next('refused', (frame) => frame.id === 'g1')).why).toBeTruthy()
        return
      }
      await server.waiting()
      // An older device reads the frame as it always has: no questions on it.
      older.raw.send({ t: 'glance', id: 'g1' })
      const before = await older.raw.next('glanced', (frame) => frame.id === 'g1')
      expect(before.glance).not.toHaveProperty('asked')
      expect(older.raw.closed).toBeNull()
      // One that says `asks` reads each open question, with the id an answer names.
      const asks = await socket(token, { streams: true, asks: true })
      asks.raw.send({ t: 'glance', id: 'g2' })
      const after = await asks.raw.next('glanced', (frame) => frame.id === 'g2')
      expect(after.glance.asked).toEqual([
        expect.objectContaining({
          id: 'q-route',
          question: 'Which model route?',
          options: ['A', 'B'],
        }),
      ])
    })

    it('says what an option of a question changes only to a device whose hello reads it, and why where it cannot', async () => {
      if (!server.waiting) return
      await server.waiting()
      const token = await sessionOf(server, await linkDevice(server))
      // A device that reads questions and not their changes reads each as it always has.
      const asks = await socket(token, { streams: true, asks: true })
      asks.raw.send({ t: 'glance', id: 'g1' })
      const before = await asks.raw.next('glanced', (frame) => frame.id === 'g1')
      for (const one of before.glance.asked ?? []) expect(one).not.toHaveProperty('sets')
      const newer = await socket(token, { streams: true, asks: true, asksSets: true })
      newer.raw.send({ t: 'glance', id: 'g2' })
      const after = await newer.raw.next('glanced', (frame) => frame.id === 'g2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.asksSets !== true) {
        // One that cannot say them says why, and puts none on a question.
        expect(newer.welcome.why.asksSets).toBeTruthy()
        for (const one of after.glance.asked ?? []) expect(one).not.toHaveProperty('sets')
        return
      }
      // Read against the schema by the socket: one entry per option, each answered at its own `was`.
      for (const one of after.glance.asked ?? []) {
        if (one.sets === undefined) continue
        expect(one.sets.length).toBeLessThanOrEqual(one.options.length)
        for (const option of one.sets) expect(option.was).toBeTruthy()
      }
    })

    it('says what a project of yours holds in its checkout and notes, and refuses one it has not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const ask = (project: string) => ({ project, task: null, open: null })
      if (!server.peeking) {
        expect(welcome.caps.peeks).not.toBe(true)
        raw.send({ t: 'peek', id: 'k1', ask: ask('demo') })
        expect((await raw.next('refused', (frame) => frame.id === 'k1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.peeks).toBe(true)
      const project = await server.peeking()
      raw.send({ t: 'peek', id: 'k2', ask: ask(project) })
      // Read against the schema by the socket: about what was asked, notes and all.
      const peeked = await raw.next('peeked', (frame) => frame.id === 'k2')
      expect(peeked.peek.project).toBe(project)
      expect(peeked.peek.task).toBeNull()
      expect(peeked.peek.notes.length).toBeGreaterThan(0)
      raw.send({ t: 'peek', id: 'k3', ask: ask('no-such-project') })
      expect((await raw.next('refused', (frame) => frame.id === 'k3')).why).toBeTruthy()
    })

    it('keeps where a phone is pushed beside it, for it alone, and drops it when it is revoked', async () => {
      const phone = await linkDevice(server, 'phone')
      const { raw, welcome } = await socket(await sessionOf(server, phone))
      const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32)
      if (!server.pushTokens) {
        expect(welcome.caps.pushes).not.toBe(true)
        raw.send({ t: 'push', id: 'p1', ask: { kind: 'forget' } })
        expect((await raw.next('refused', (frame) => frame.id === 'p1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.pushes).toBe(true)
      raw.send({
        t: 'push',
        id: 'p1',
        ask: { kind: 'register', service: 'apns', token: token(1), sandbox: true },
      })
      expect((await raw.next('pushed', (frame) => frame.id === 'p1')).outcome.did).toBe(true)
      raw.send({ t: 'push', id: 'p2', ask: { kind: 'start', token: token(2), sandbox: true } })
      await raw.next('pushed', (frame) => frame.id === 'p2')
      raw.send({
        t: 'push',
        id: 'p3',
        ask: { kind: 'activity', task: null, token: token(3), sandbox: true },
      })
      await raw.next('pushed', (frame) => frame.id === 'p3')
      // The same token again is a visit, not a change.
      raw.send({
        t: 'push',
        id: 'p4',
        ask: { kind: 'register', service: 'apns', token: token(1), sandbox: true },
      })
      expect((await raw.next('pushed', (frame) => frame.id === 'p4')).outcome.did).toBe(false)
      expect([...(await server.pushTokens(phone.id))].sort()).toEqual([
        token(1),
        token(2),
        token(3),
      ])
      // An activity that ended on the phone is let go.
      raw.send({ t: 'push', id: 'p5', ask: { kind: 'ended', task: null } })
      await raw.next('pushed', (frame) => frame.id === 'p5')
      expect([...(await server.pushTokens(phone.id))].sort()).toEqual([token(1), token(2)])
      // An ask naming a device is no ask: that socket ends as malformed, and nothing is kept.
      const naming = await socket(await sessionOf(server, phone))
      naming.raw.send({
        t: 'push',
        id: 'p7',
        ask: { kind: 'start', token: token(8), sandbox: false, device: phone.id },
      })
      await naming.raw.ended()
      expect(await server.pushTokens(phone.id)).not.toContain(token(8))
      // Another device is no phone: refused in words, and nothing is kept for it.
      const laptop = await linkDevice(server, 'local')
      const other = await socket(await sessionOf(server, laptop))
      expect(other.welcome.caps.pushes).not.toBe(true)
      other.raw.send({
        t: 'push',
        id: 'p6',
        ask: { kind: 'start', token: token(9), sandbox: false },
      })
      expect((await other.raw.next('refused', (frame) => frame.id === 'p6')).why).toBeTruthy()
      expect(await server.pushTokens(laptop.id)).toEqual([])
      // Revoked, it is pushed nothing at all.
      await server.revoke(phone.id)
      await until(() => raw.closed !== null, 'the revoked phone’s socket closing')
      expect(await server.pushTokens(phone.id)).toEqual([])
    })

    it('keeps where a desktop app is pushed as a phone’s, and no Tade’s', async () => {
      // The Mac app linked to a machine other than its own (THREADS.md §7.10):
      // pushed through APNs as the phone in its owner's pocket is.
      const desktop = await linkDevice(server, 'desktop')
      const { raw, welcome } = await socket(await sessionOf(server, desktop))
      const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32)
      if (!server.pushTokens) {
        expect(welcome.caps.pushes).not.toBe(true)
        return
      }
      expect(welcome.caps.pushes).toBe(true)
      // A desktop app is no Tade: never a place, a node, or lent the server's tools.
      expect(welcome.caps.hub).not.toBe(true)
      expect(welcome.caps.node).not.toBe(true)
      expect(welcome.caps.tools).not.toBe(true)
      raw.send({
        t: 'push',
        id: 'd1',
        ask: { kind: 'register', service: 'apns', token: token(4), sandbox: false },
      })
      expect((await raw.next('pushed', (frame) => frame.id === 'd1')).outcome.did).toBe(true)
      expect(await server.pushTokens(desktop.id)).toEqual([token(4)])
      // Revoked, it is pushed nothing at all.
      await server.revoke(desktop.id)
      await until(() => raw.closed !== null, 'the revoked desktop’s socket closing')
      expect(await server.pushTokens(desktop.id)).toEqual([])
    })

    it('sends a notice down the socket of a device that posts its own, and to no other', async () => {
      // The Mac app on its own machine, or on a Server: a socket that said
      // `notices` is sent what the machine's beat decided, as a frame.
      const mac = await linkDevice(server, 'local')
      const posting = await socket(await sessionOf(server, mac), { streams: true, notices: true })
      // The same device's second socket, which said nothing of notices: sent none.
      const quiet = await socket(await sessionOf(server, mac))
      expect(quiet.welcome.caps.notices).not.toBe(true)
      expect(quiet.welcome.why.notices).toBeTruthy()
      if (!server.noticing) {
        expect(posting.welcome.caps.notices).not.toBe(true)
        expect(posting.welcome.why.notices).toBeTruthy()
        return
      }
      expect(posting.welcome.caps.notices).toBe(true)
      await server.noticing(mac.id)
      const { notice } = await posting.raw.next('notice')
      // What a push may say and nothing more: Tade's own title, one tag, and the Inbox kind.
      expect(notice.title).toBe('Tade')
      expect(notice.tag).toBe('tade')
      expect(notice.happening).toBe('wants')
      expect(notice.category).toBe('approval')
      expect(notice.says.length).toBeGreaterThan(0)
      // A revision goes only beside the address of the work it names.
      if (notice.rev !== undefined) expect(notice.opens).toMatch(/^\//)
      // The socket that did not say `notices` heard none, and nothing ended either.
      quiet.raw.send({ t: 'glance', id: 'g-after' })
      await quiet.raw.heard(
        (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === 'g-after',
        'the glance after the notice',
      )
      expect(quiet.raw.frames.some((frame) => frame.t === 'notice')).toBe(false)
      expect(quiet.raw.closed).toBeNull()
      expect(posting.raw.closed).toBeNull()
    })

    it('tells a device of a question that names no task, as a question', async () => {
      // The orchestrator's own `tade_ask` waits in the Inbox with no task, so
      // no task's transition says it: the item itself is the news, of its own kind.
      const mac = await linkDevice(server, 'local')
      const posting = await socket(await sessionOf(server, mac), { streams: true, notices: true })
      if (!server.questioning) {
        expect(server.noticing === undefined || posting.welcome.caps.notices === true).toBe(true)
        return
      }
      expect(posting.welcome.caps.notices).toBe(true)
      await server.questioning(mac.id)
      const { notice } = await posting.raw.next('notice')
      expect(notice).toMatchObject({ happening: 'wants', category: 'asked', title: 'Tade' })
      // No task, so no address and no revision of one.
      expect(notice.opens).toBeUndefined()
      expect(notice.rev).toBeUndefined()
      expect(posting.raw.closed).toBeNull()
    })

    it('takes back a reply’s notice once it was read elsewhere, only where the hello reads catchUp', async () => {
      if (!server.repliesRead) {
        expect(server.replied).toBeUndefined()
        return
      }
      const mac = await linkDevice(server, 'local')
      const token = await sessionOf(server, mac)
      const posts = { streams: true, notices: true }
      const older = await socket(token, posts)
      const posting = await socket(token, { ...posts, catchUp: true })
      expect(posting.welcome.caps.catchUp).toBe(true)
      await server.repliesRead(mac.id, ['topic:fan-noise'])
      expect((await posting.raw.next('clear')).threads).toEqual(['topic:fan-noise'])
      // Told down the same way after, so what the older socket was sent before it is known.
      await server.replied?.(mac.id)
      await older.raw.next('notice')
      expect(older.raw.frames.filter((one) => one.t === 'clear')).toEqual([])
    })

    it('carries the thread a replied notice answers in, which an older reader ignores', async () => {
      const mac = await linkDevice(server, 'local')
      const posting = await socket(await sessionOf(server, mac), { streams: true, notices: true })
      if (!server.replied) {
        expect(server.noticing).toBeUndefined()
        return
      }
      expect(posting.welcome.caps.notices).toBe(true)
      await server.replied(mac.id)
      const { notice } = await posting.raw.next('notice')
      expect(notice).toMatchObject({
        happening: 'replied',
        category: 'replied',
        thread: 'topic:fan-noise',
      })
      // A reply is not a task: its thread is independent of opens and rev.
      expect(notice.opens).toBeUndefined()
      expect(notice.rev).toBeUndefined()
      // A reader from before thread was added drops the unknown key, rather
      // than refusing the whole notice.
      const older = PostedNotice.omit({ thread: true }).parse(notice)
      expect(older.happening).toBe('replied')
      expect(older).not.toHaveProperty('thread')
      expect(posting.raw.closed).toBeNull()
    })

    it('sends a loud automation’s finding as a notice of its own, naming no task', async () => {
      const mac = await linkDevice(server, 'local')
      const posting = await socket(await sessionOf(server, mac), { streams: true, notices: true })
      if (!server.finding) {
        expect(server.noticing).toBeUndefined()
        return
      }
      expect(posting.welcome.caps.notices).toBe(true)
      await server.finding(mac.id)
      const { notice } = await posting.raw.next('notice')
      // Its own happening, and the Inbox kind a proposal's actions hang off.
      expect(notice.happening).toBe('found')
      expect(notice.category).toBe('proposal')
      expect(notice.title).toBe('Tade')
      expect(notice.tag).toBe('tade')
      expect(notice.says.length).toBeGreaterThan(0)
      // A finding is no task: no address to open, and so no revision either.
      expect(notice.opens).toBeUndefined()
      expect(notice.rev).toBeUndefined()
      expect(posting.raw.closed).toBeNull()
    })

    it('reads its own agents’ work for a device, by a read naming its own place, and says why it cannot', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const ask = (task: string) => ({ name: 'work' as const, task, n: null, query: 'limit=5' })
      if (!server.working) {
        expect(welcome.caps.work).not.toBe(true)
        raw.send({ t: 'read', id: 'w1', place: 'here', ask: ask('demo/one') })
        const said = await raw.next('readed', (frame) => frame.id === 'w1')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.work).toBe(true)
      const task = await server.working()
      raw.send({ t: 'read', id: 'w2', place: 'here', ask: ask(task) })
      const readed = await raw.next('readed', (frame) => frame.id === 'w2')
      expect(readed.refused).toBeNull()
      expect(JSON.parse(readed.body ?? '{}').events.length).toBeGreaterThan(0)
    })

    it('says the documents waiting on you and what each agent runs on, only to a device whose hello reads them', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      if (!server.documenting) {
        const { raw, welcome } = await socket(token, { streams: true, documents: true })
        expect(welcome.caps.documents).not.toBe(true)
        expect(welcome.why.documents).toBeTruthy()
        // A glance, where it says one, carries none; where it says none, it is refused in words.
        raw.send({ t: 'glance', id: 'g0' })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === 'g0',
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        if (answer?.t === 'glanced') expect(answer.glance).not.toHaveProperty('documents')
        expect(raw.closed).toBeNull()
        return
      }
      const { document, agent } = await server.documenting()
      // An older device reads the frame as it always has: no documents, and no vitals on a row.
      const older = await socket(token)
      older.raw.send({ t: 'glance', id: 'g1' })
      const before = await older.raw.next('glanced', (frame) => frame.id === 'g1')
      expect(before.glance).not.toHaveProperty('documents')
      expect(before.glance.tasks.every((one) => one.vitals === undefined)).toBe(true)
      expect(older.raw.closed).toBeNull()
      // One that says both reads the document waiting, with what a read and `decide` name it by.
      const newer = await socket(token, { streams: true, documents: true, vitals: true })
      expect(newer.welcome.caps.documents).toBe(true)
      newer.raw.send({ t: 'glance', id: 'g2' })
      const after = await newer.raw.next('glanced', (frame) => frame.id === 'g2')
      const waiting = after.glance.documents?.find(
        (one) => one.task === document.task && one.name === document.name,
      )
      expect(waiting).toMatchObject({
        project: document.project,
        title: document.title,
        name: document.name,
      })
      expect(waiting?.rev).toBeTruthy()
      expect(waiting?.bytes).toBeGreaterThan(0)
      // And what the agent runs on, off the same row the away view's vitals are read from.
      const row = after.glance.tasks.find((one) => one.task === agent)
      expect(row?.vitals).toMatchObject({
        model: VITALS_SAID.model,
        thinking: VITALS_SAID.thinking,
        tokens: { input: VITALS_SAID.input, output: VITALS_SAID.output },
      })
    })

    it('says the places you talk to it at, how its plans stand and what it billed today, only to a device whose hello reads them', async () => {
      const device = await linkDevice(server, 'phone')
      const token = await sessionOf(server, device)
      const reads = { streams: true, places: true, limits: true, spend: true }
      if (!server.glancing) {
        const { raw, welcome } = await socket(token, reads)
        for (const cap of ['places', 'limits', 'spend'] as const) {
          expect(welcome.caps[cap]).not.toBe(true)
          expect(welcome.why[cap]).toBeTruthy()
        }
        raw.send({ t: 'glance', id: 'g0' })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === 'g0',
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        if (answer?.t === 'glanced') {
          expect(answer.glance).not.toHaveProperty('places')
          expect(answer.glance).not.toHaveProperty('limits')
          expect(answer.glance).not.toHaveProperty('spend')
        }
        expect(raw.closed).toBeNull()
        return
      }
      const { elsewhere } = await server.glancing()
      // A hub's other place is a laptop linked as one, which the suite links and reports itself.
      let there = elsewhere
      if (there === null) {
        const laptop = await linkDevice(server)
        const place = await socket(await sessionOf(server, laptop), { streams: true, hub: true })
        expect(place.welcome.caps.hub).toBe(true)
        place.raw.send({ t: 'report', place: placeReportOf('glanced-laptop') })
        await until(
          () => server.places?.reported(place.welcome.device) !== undefined,
          'the report kept',
        )
        there = 'glanced-laptop'
      }
      // An older device reads the frame as it always has: none of the three.
      const older = await socket(token)
      older.raw.send({ t: 'glance', id: 'g1' })
      const before = await older.raw.next('glanced', (frame) => frame.id === 'g1')
      expect(before.glance).not.toHaveProperty('places')
      expect(before.glance).not.toHaveProperty('limits')
      expect(before.glance).not.toHaveProperty('spend')
      expect(older.raw.closed).toBeNull()
      // One that reads them is told it can, and reads each.
      const newer = await socket(token, reads)
      expect(newer.welcome.caps).toMatchObject({ places: true, limits: true, spend: true })
      newer.raw.send({ t: 'glance', id: 'g2' })
      const { glance } = await newer.raw.next('glanced', (frame) => frame.id === 'g2')
      // The machine answering first, live, then the other place with its link said.
      const places = glance.places ?? []
      expect(places[0]).toMatchObject({ id: 'here', kind: 'this', link: 'live' })
      const other = places.find((one) => one.name === there)
      expect(other).toBeDefined()
      expect(other?.kind).not.toBe('this')
      expect(['live', 'stale', 'down']).toContain(other?.link)
      // A count is a count, or null where nobody could make it: never a number for nobody knows.
      for (const one of places) if (one.wantsYou === null) expect(one.working).toBeNull()
      expect(glance.placesMore).toBe(0)
      // A plan read is its window's share and when it starts over; one nobody read is a sentence.
      const limits = glance.limits ?? []
      const read = limits.find((one) => one.harness === GLANCED_PLAN.harness)
      expect(read).toMatchObject({
        pays: 'plan',
        cannotTell: null,
        windows: [
          {
            label: GLANCED_PLAN.label,
            used: GLANCED_PLAN.used,
            resetsAt: GLANCED_PLAN.resetsAt,
          },
        ],
      })
      const unread = limits.find((one) => one.harness === GLANCED_UNREAD)
      expect(unread?.windows).toEqual([])
      expect(unread?.cannotTell).toBeTruthy()
      // Today's money is what keys billed, exactly, with nothing of a plan in it.
      expect(glance.spend).toMatchObject({ usd: GLANCED_USD, mark: '', floor: false })
    })

    it('says what its orchestrator left running only to a device whose hello reads it, and says why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      /** A glance's answer: what it said, or null where it refused (nothing could say yet). */
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: no jobs at all, which is not "none".
      const older = await socket(token)
      expect((await glanceOn(older.raw, 'j1'))?.jobs).toBeUndefined()
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, jobs: true })
      const glance = await glanceOn(newer.raw, 'j2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.jobs !== true) {
        // A server that cannot say them says why, and puts none on a glance.
        expect(newer.welcome.why.jobs).toBeTruthy()
        expect(glance?.jobs).toBeUndefined()
        return
      }
      // Each one a job a Stop can name, its own few words, and when it started.
      for (const one of glance?.jobs ?? []) {
        expect(one.id).toMatch(/^j-[0-9a-f]{6}$/)
        expect(['command', 'helper']).toContain(one.kind)
        expect(Number.isFinite(Date.parse(one.at))).toBe(true)
      }
    })

    it('says each job’s last line and the jobs that ended only to a device whose hello says `jobsDetail`', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      const newer = await socket(token, { streams: true, jobs: true, jobsDetail: true })
      if (newer.welcome.caps.jobsDetail !== true) {
        // A server that cannot say them says why, and puts neither on a glance.
        expect(newer.welcome.why.jobsDetail).toBeTruthy()
        const glance = await glanceOn(newer.raw, 'd0')
        expect(glance?.jobsEnded).toBeUndefined()
        for (const one of glance?.jobs ?? []) expect(one.last).toBeUndefined()
        return
      }
      // A server with no way to make its orchestrator hold these here still answers in a frame
      // every device can read: whatever it has, under the caps.
      if (!server.jobsDetailing) {
        const glance = await glanceOn(newer.raw, 'd0')
        expect(newer.raw.closed).toBeNull()
        expect((glance?.jobsEnded ?? []).length).toBeLessThanOrEqual(8)
        return
      }
      await server.jobsDetailing()
      const glance = await glanceOn(newer.raw, 'd1')
      const running = glance?.jobs?.find((one) => one.id === JOB_DETAIL.running.id)
      expect(running?.last).toBe(JOB_DETAIL.last)
      expect(glance?.jobsEnded?.[0]).toMatchObject(JOB_DETAIL.ended)
      for (const one of glance?.jobsEnded ?? []) {
        expect(Date.parse(one.endedAt)).toBeGreaterThanOrEqual(Date.parse(one.at))
        expect(one.said.length).toBeLessThanOrEqual(200)
      }
      // Newest first.
      const ends = (glance?.jobsEnded ?? []).map((one) => Date.parse(one.endedAt))
      expect(ends).toEqual([...ends].sort((a, b) => b - a))
      // A device that reads `jobs` and not `jobsDetail` is sent neither: it would refuse the frame.
      const older = await socket(token, { streams: true, jobs: true })
      const plain = await glanceOn(older.raw, 'd2')
      expect(older.raw.closed).toBeNull()
      expect(plain?.jobs?.map((one) => one.id)).toContain(JOB_DETAIL.running.id)
      for (const one of plain?.jobs ?? []) expect(one.last).toBeUndefined()
      expect(plain?.jobsEnded).toBeUndefined()
      expect(newer.raw.closed).toBeNull()
    })

    it('stops a background job by `quit` once per key, and only one still running', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device), {
        streams: true,
        acts: true,
        jobs: true,
      })
      const body = (job: string, was = 'running') => ({
        machine: 'here',
        job,
        was,
        key: key(),
        rev: 0,
      })
      if (!welcome.caps.acts || !server.jobbing) {
        // A server that runs none refuses a stop in words, never a yes, and keeps the socket.
        raw.send({ t: 'act', id: 'q0', verb: 'quit', body: body(JOB_SAID.id) })
        const acted = await raw.next('acted', (frame) => frame.id === 'q0')
        expect(acted.outcome?.did ?? false).toBe(false)
        expect(acted.refused ?? acted.outcome?.said).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      await server.jobbing()
      raw.send({ t: 'glance', id: 'g1' })
      const glanced = await raw.next('glanced', (frame) => frame.id === 'g1')
      expect(glanced.glance.jobs?.map((one) => one.id)).toContain(JOB_SAID.id)
      // A body the verb table would not take is refused, not run.
      raw.send({ t: 'act', id: 'q1', verb: 'quit', body: { ...body(JOB_SAID.id), job: 'nope' } })
      expect((await raw.next('acted', (frame) => frame.id === 'q1')).refused).toBeTruthy()
      // Stopped once; the same key again is the first answer.
      const once = body(JOB_SAID.id)
      raw.send({ t: 'act', id: 'q2', verb: 'quit', body: once })
      const stopped = await raw.next('acted', (frame) => frame.id === 'q2')
      expect(stopped).toMatchObject({ again: false, refused: null, outcome: { did: true } })
      raw.send({ t: 'act', id: 'q3', verb: 'quit', body: once })
      expect(await raw.next('acted', (frame) => frame.id === 'q3')).toMatchObject({
        again: true,
        outcome: stopped.outcome,
      })
      // A new press on one already over stops nothing, and says so.
      raw.send({ t: 'act', id: 'q4', verb: 'quit', body: body(JOB_SAID.id) })
      const over = await raw.next('acted', (frame) => frame.id === 'q4')
      expect(over.outcome?.did).toBe(false)
      expect(over.outcome?.said).toBeTruthy()
      raw.send({ t: 'glance', id: 'g2' })
      const after = await raw.next('glanced', (frame) => frame.id === 'g2')
      expect(after.glance.jobs?.map((one) => one.id) ?? []).not.toContain(JOB_SAID.id)
      expect(raw.closed).toBeNull()
    })

    it('lists its orchestrators and the tokens by model only to a device whose hello reads them, and says why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.talking?.()
      /** A glance's answer: what it said, or null where it refused (nothing could say yet). */
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: neither field, which is not "none".
      const older = await socket(token)
      const old = await glanceOn(older.raw, 'm1')
      expect(old?.talks).toBeUndefined()
      expect(old?.models).toBeUndefined()
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, talks: true, models: true })
      const glance = await glanceOn(newer.raw, 'm2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.talks !== true) {
        expect(newer.welcome.why.talks).toBeTruthy()
        expect(glance?.talks).toBeUndefined()
      }
      if (newer.welcome.caps.models !== true) {
        expect(newer.welcome.why.models).toBeTruthy()
        expect(glance?.models).toBeUndefined()
      }
      if (!server.talking || glance === null) return
      if (newer.welcome.caps.talks === true) {
        // Tade's own first, then the company's, with its project.
        expect(glance.talks?.[0]?.id).toBeNull()
        expect(glance.talks?.find((one) => one.id === TALKED.id)).toMatchObject({
          name: TALKED.name,
          projects: [TALKED.project],
        })
      }
      if (newer.welcome.caps.models === true)
        expect(glance.models?.rows.map((one) => one.model)).toContain(TALKED.model)
    })

    it('names what went with a message only to a device whose hello reads it, and reads it small or whole in pieces', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const read = async (raw: Raw, id: string, query: string) => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'attachment', task: 'here', n: null, query },
        })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const said = async (raw: Raw, sub: string, user: string) => {
        raw.send({ t: 'sub', id: sub, stream: `conversation/orchestrator:${user}`, from: null })
        const { items } = await backlog(raw, sub)
        return items.find((one) => one.message?.text === ATTACHED.words) ?? null
      }
      const newer = await socket(token, { streams: true, says: true, attachments: true })
      if (newer.welcome.caps.attachments !== true || !server.attaching) {
        // A server that names none says why, and refuses the read in words — never ends the socket.
        if (newer.welcome.caps.attachments !== true)
          expect(newer.welcome.why.attachments).toBeTruthy()
        const refused = await read(newer.raw, 'a0', 'id=1-0-0&size=thumb')
        expect(
          refused.body === null || AttachmentSaid.parse(JSON.parse(refused.body)).why,
        ).toBeTruthy()
        expect(newer.raw.closed).toBeNull()
        return
      }
      await server.attaching()
      // An older device reads the line as it always has: its words, and no `files`.
      const older = await socket(token, { streams: true, says: true })
      const old = await said(older.raw, 'o1', older.welcome.user)
      expect(old?.message?.text).toBe(ATTACHED.words)
      expect(old?.message).not.toHaveProperty('files')
      expect(older.raw.closed).toBeNull()
      const line = await said(newer.raw, 'n1', newer.welcome.user)
      const files = line?.message?.files ?? []
      expect(files).toHaveLength(1)
      expect(files[0]).toMatchObject({ name: ATTACHED.name, picture: true })
      const id = files[0]?.id ?? ''
      // Small, in one frame: no more than THUMB_EDGE on its long side and THUMB_BYTES in all.
      const small = await read(newer.raw, 'a1', `id=${id}&size=thumb`)
      expect(small.refused).toBeNull()
      const thumb = AttachmentSaid.parse(JSON.parse(small.body ?? '{}'))
      expect(thumb).toMatchObject({ id, size: 'thumb', from: 0, why: null })
      expect(thumb.type).toMatch(/^image\/(png|jpeg|gif|webp)$/)
      expect(Math.max(thumb.width ?? 0, thumb.height ?? 0)).toBeLessThanOrEqual(THUMB_EDGE)
      expect(Math.max(thumb.width ?? 0, thumb.height ?? 0)).toBeGreaterThan(0)
      expect(thumb.bytes).toBeLessThanOrEqual(THUMB_BYTES)
      expect(Buffer.from(thumb.data, 'base64').length).toBe(thumb.bytes)
      // Whole, in pieces of at most ATTACHMENT_PIECE: put together, the picture's own bytes.
      const whole: Buffer[] = []
      let from = 0
      let size = Number.POSITIVE_INFINITY
      for (let piece = 0; from < size && piece < 64; piece += 1) {
        const got = await read(newer.raw, `w${piece}`, `id=${id}&size=whole&from=${from}`)
        const one = AttachmentSaid.parse(JSON.parse(got.body ?? '{}'))
        expect(one).toMatchObject({ id, size: 'whole', from, why: null })
        const bytes = Buffer.from(one.data, 'base64')
        expect(bytes.length).toBeGreaterThan(0)
        expect(bytes.length).toBeLessThanOrEqual(ATTACHMENT_PIECE)
        whole.push(bytes)
        from += bytes.length
        size = one.bytes
      }
      expect(Buffer.concat(whole).equals(Buffer.from(attachedPicture()))).toBe(true)
      // An id that is no file of its, a path, or a query it does not take: nothing, never a file.
      for (const [at, query] of [
        'id=1-0-9&size=thumb',
        `id=${encodeURIComponent('../../etc/passwd')}&size=whole`,
        `id=${id}&size=huge`,
        `id=${id}&size=thumb&path=/etc/passwd`,
      ].entries()) {
        const got = await read(newer.raw, `x${at}`, query)
        if (got.body === null) expect(got.refused).toBeTruthy()
        else expect(AttachmentSaid.parse(JSON.parse(got.body)).why).toBe('gone')
      }
      expect(newer.raw.closed).toBeNull()
    })

    it('takes a device’s own file in pieces and its words naming it, only where its welcome says hands', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const { raw, welcome } = await socket(token, {
        streams: true,
        says: true,
        attachments: true,
        hands: true,
      })
      const bytes = Buffer.from(attachedPicture())
      const piece = (id: string, key: string, from: number, last: boolean, data = bytes) => {
        raw.send({
          t: 'hand',
          id,
          key,
          name: ATTACHED.name,
          from,
          data: data.subarray(from, from + HAND_PIECE).toString('base64'),
          last,
        })
        return raw
          .heard(
            (frame) => (frame.t === 'handed' || frame.t === 'refused') && frame.id === id,
            'an answer to a hand',
          )
          .then((at) => raw.frames.splice(at, 1)[0] as ServerFrame)
      }
      if (welcome.caps.hands !== true) {
        // A server that keeps none says why, and refuses a piece in words — never ends the socket.
        expect(welcome.why.hands).toBeTruthy()
        const refused = await piece('h0', 'hand_key_0001', 0, true)
        expect(refused.t).toBe('refused')
        expect(raw.closed).toBeNull()
        return
      }
      // In pieces of at most HAND_PIECE, the last naming the id it was kept by; a piece sent again is kept once.
      let from = 0
      let kept: string | null = null
      for (let at = 0; from < bytes.length && at < 64; at += 1) {
        const last = from + HAND_PIECE >= bytes.length
        const got = await piece(`h${at}`, 'hand_key_0001', from, last)
        expect(got.t).toBe('handed')
        if (got.t !== 'handed') return
        if (at === 0 && !last) {
          const again = await piece('h0b', 'hand_key_0001', 0, false)
          expect(again.t === 'handed' && again.held).toBe(got.held)
        }
        from = got.held
        kept = got.file
      }
      expect(from).toBe(bytes.length)
      expect(kept).toMatch(HANDED_ID)
      // A piece past where the file was held to is refused in words, and the socket stays open.
      const gap = await piece('hx', 'hand_key_0002', HAND_PIECE, true)
      expect(gap.t).toBe('refused')
      expect(raw.closed).toBeNull()
    })

    it('steers a running agent with a device’s own file only where its welcome says steerFiles, and refuses it in words where not', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const { raw, welcome } = await socket(token, { streams: true, acts: true, hands: true })
      const steer = (id: string, body: Record<string, unknown>) => {
        raw.send({ t: 'act', id, verb: 'steer', body: { rev: 0, key: key(), ...body } })
        return raw.next('acted', (frame) => frame.id === id)
      }
      if (welcome.caps.steerFiles !== true) {
        // Words alone, then: files on a steer are refused in words, and the socket stays open.
        expect(welcome.why.steerFiles).toBeTruthy()
        const refused = await steer('s0', {
          task: 'demo/one',
          was: '-',
          said: 'look at this',
          files: [THREAD_FILE_ID],
        })
        expect(refused.outcome).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      // Never without `hands`: the ids it names are the ones `handed` gave.
      expect(welcome.caps.hands).toBe(true)
      if (!server.steering) return
      const agent = await server.steering()
      const bytes = Buffer.from(attachedPicture())
      expect(bytes.length).toBeLessThanOrEqual(HAND_PIECE)
      raw.send({
        t: 'hand',
        id: 'h1',
        key: 'hand_key_steer',
        name: ATTACHED.name,
        from: 0,
        data: bytes.toString('base64'),
        last: true,
      })
      const handed = await raw.next('handed', (frame) => frame.id === 'h1')
      expect(handed.file).toMatch(HANDED_ID)
      const said = 'what is wrong with this header?'
      const told = await steer('s1', {
        task: agent.task,
        was: agent.was,
        said,
        files: [handed.file],
      })
      expect(told.outcome?.did).toBe(true)
      // Its agent got the words and the picture with them, never a path from the device.
      const got = agent.told().find((one) => one.said.startsWith(said))
      expect(got?.pictures).toBe(1)
      // A file this machine never kept is refused before anything is said.
      const before = agent.told().length
      const gone = await steer('s2', {
        task: agent.task,
        was: agent.was,
        said: 'and this one',
        files: ['0123456789abcdef01234567'],
      })
      expect(gone.outcome?.did ?? false).toBe(false)
      expect(agent.told().length).toBe(before)
      expect(raw.closed).toBeNull()
    })

    it('says each agent’s figures and the queue’s tree only to a device whose hello reads them, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.figuring?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: neither field, which is not "none".
      const older = await socket(token, { streams: true, vitals: true })
      const old = await glanceOn(older.raw, 'f1')
      for (const one of old?.tasks ?? []) expect(one).not.toHaveProperty('figures')
      for (const one of old?.queue ?? []) expect(one).not.toHaveProperty('tree')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, figures: true })
      const glance = await glanceOn(newer.raw, 'f2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.figures !== true) {
        expect(newer.welcome.why.figures).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('figures')
        for (const one of glance?.queue ?? []) expect(one).not.toHaveProperty('tree')
        return
      }
      if (!server.figuring || glance === null) return
      // The agent row: its tokens, and what it is doing in the window's words.
      const agent = glance.tasks.find((one) => one.task === FIGURED.agent)
      expect(agent?.figures?.tokens).toBe(FIGURED.tokens)
      expect(agent?.figures?.doing).toBeTruthy()
      // The tree: the front behind the agent, one ahead; the next hung from it, a column right.
      const front = glance.queue.find((one) => one.task === FIGURED.front)
      const behind = glance.queue.find((one) => one.task === FIGURED.behind)
      expect(front?.tree).toMatchObject({ parent: null, ahead: 1, told: FIGURED.told })
      expect(front?.tree?.by.kind).toBe('orchestrator')
      expect(behind?.tree).toMatchObject({ parent: FIGURED.front })
      expect(behind?.tree?.depth).toBe((front?.tree?.depth ?? 0) + 1)
      expect(behind?.tree?.at).toBeGreaterThan(front?.tree?.at ?? 0)
    })

    it('says what a queued piece’s own page says before it starts only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.figuring?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: no `page` on any piece.
      const older = await socket(token, { streams: true, figures: true })
      const old = await glanceOn(older.raw, 'q1')
      for (const one of old?.queue ?? []) expect(one).not.toHaveProperty('page')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, queuedPages: true })
      const glance = await glanceOn(newer.raw, 'q2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.queuedPages !== true) {
        expect(newer.welcome.why.queuedPages).toBeTruthy()
        for (const one of glance?.queue ?? []) expect(one).not.toHaveProperty('page')
        return
      }
      if (!server.figuring || glance === null) return
      const front = glance.queue.find((one) => one.task === FIGURED.front)
      const behind = glance.queue.find((one) => one.task === FIGURED.behind)
      expect(front?.page).toMatchObject({
        needs: [FIGURED.needs],
        madeAt: FIGURED.madeAt,
        persona: FIGURED.persona,
      })
      expect(behind?.page).toBeDefined()
      expect(behind?.page).not.toHaveProperty('madeAt')
      expect(behind?.page).not.toHaveProperty('persona')
      // Only what is over is in `finished`: what still holds it is said by its absence.
      const open = front?.state.kind === 'waiting' ? front.state.on : []
      for (const one of front?.page?.finished ?? []) expect(open).not.toContain(one.task)
    })

    it('says which work would collide — the window’s ⇄ — only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.clashing?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: no `conflicts`, which is not "none".
      const older = await socket(token, { streams: true, figures: true })
      const old = await glanceOn(older.raw, 'x1')
      for (const one of old?.tasks ?? []) expect(one).not.toHaveProperty('conflicts')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, conflicts: true })
      const glance = await glanceOn(newer.raw, 'x2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.conflicts !== true) {
        expect(newer.welcome.why.conflicts).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('conflicts')
        return
      }
      if (!server.clashing || glance === null) return
      // Both sides wear it, each naming the other and the file.
      const agent = glance.tasks.find((one) => one.task === CLASHED.agent)
      const other = glance.tasks.find((one) => one.task === CLASHED.other)
      expect(agent?.conflicts).toEqual([
        { kind: 'hunks', with: CLASHED.other, files: [CLASHED.file] },
      ])
      expect(other?.conflicts?.[0]).toMatchObject({ with: CLASHED.agent, files: [CLASHED.file] })
      // Work nothing collides with says nothing: absent, never an empty list.
      for (const one of glance.tasks)
        if (one.task !== CLASHED.agent && one.task !== CLASHED.other)
          expect(one).not.toHaveProperty('conflicts')
    })

    it('says what was said when a task finished only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.finishing?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: no `finishSaid` on any task.
      const older = await socket(token, { streams: true, conflicts: true })
      const old = await glanceOn(older.raw, 'e1')
      if (server.finishing) expect(old?.tasks.map((one) => one.task)).toContain(FINISHED.task)
      for (const one of old?.tasks ?? []) expect(one).not.toHaveProperty('finishSaid')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, finishSaid: true })
      const glance = await glanceOn(newer.raw, 'e2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.finishSaid !== true) {
        expect(newer.welcome.why.finishSaid).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('finishSaid')
        return
      }
      if (!server.finishing || glance === null) return
      const of = (task: string) => glance.tasks.find((one) => one.task === task)
      expect(of(FINISHED.task)?.finishSaid).toBe(FINISHED.said)
      // One that finished with nothing said says nothing: absent, never an empty string.
      expect(of(FINISHED.quiet)).toBeDefined()
      expect(of(FINISHED.quiet)).not.toHaveProperty('finishSaid')
    })

    it('says who started each task only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.starting?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      // An older device reads the frame as it always has: no `origin` on any task.
      const older = await socket(token, { streams: true, finishSaid: true })
      const old = await glanceOn(older.raw, 'g1')
      if (server.starting) expect(old?.tasks.map((one) => one.task)).toContain(STARTED.next)
      for (const one of old?.tasks ?? []) expect(one).not.toHaveProperty('origin')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, origin: true })
      const glance = await glanceOn(newer.raw, 'g2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.origin !== true) {
        expect(newer.welcome.why.origin).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('origin')
        return
      }
      if (!server.starting || glance === null) return
      const of = (task: string) => glance.tasks.find((one) => one.task === task)
      expect(of(STARTED.first)?.origin).toEqual({ kind: 'you', name: 'you' })
      // The name is the other row's own `task`, which is how a device finds it.
      expect(of(STARTED.next)?.origin).toEqual({ kind: 'agent', name: STARTED.first })
    })

    it('says which thread an orchestrator was asked in only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const lines = async (raw: Raw, sub: string, user: string) => {
        raw.send({ t: 'sub', id: sub, stream: `conversation/orchestrator:${user}`, from: null })
        return (await backlog(raw, sub)).items
      }
      const newer = await socket(token, { streams: true, inThread: true })
      if (newer.welcome.caps.inThread !== true || !server.askingInThread) {
        if (newer.welcome.caps.inThread !== true) expect(newer.welcome.why.inThread).toBeTruthy()
        for (const one of await lines(newer.raw, 'h0', newer.welcome.user))
          expect(one.message ?? {}).not.toHaveProperty('inThread')
        expect(newer.raw.closed).toBeNull()
        return
      }
      const { thread } = await server.askingInThread()
      // An older device: no line says a thread, and none it never had is sent.
      const older = await socket(token, { streams: true })
      const old = await lines(older.raw, 'h1', older.welcome.user)
      for (const one of old) expect(one.message ?? {}).not.toHaveProperty('inThread')
      expect(old.map((one) => one.type)).not.toContain('thread_started')
      expect(old.map((one) => one.message?.text)).toContain(ASKED_IN.after)
      expect(older.raw.closed).toBeNull()
      const now = await lines(newer.raw, 'h2', newer.welcome.user)
      const said = (text: string) => now.find((one) => one.message?.text === text)?.message
      const place = { key: thread, channel: '#general', title: ASKED_IN.title }
      expect(said(ASKED_IN.began)).toMatchObject({
        conversation: `thread:${thread}`,
        role: 'person',
        inThread: { ...place, fresh: true },
      })
      expect(said(ASKED_IN.after)?.inThread).toEqual({ ...place, fresh: false })
      // A note asked nobody, so it names no thread.
      expect(said(ASKED_IN.note) ?? {}).not.toHaveProperty('inThread')
      expect(newer.raw.closed).toBeNull()
    })

    it('talks to a company’s orchestrator on its own conversation, and refuses one it does not keep in words', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device), {
        streams: true,
        says: true,
        talks: true,
      })
      const company = `orchestrator:${welcome.user}~${TALKED.id}`
      const own = `orchestrator:${welcome.user}`
      if (welcome.caps.talks !== true || !server.talking) {
        // A server that keeps none says why, and refuses such a conversation — never ends the socket.
        if (welcome.caps.talks !== true) expect(welcome.why.talks).toBeTruthy()
        raw.send({ t: 'say', id: 'c0', conversation: company, text: 'hello', key: key() })
        expect((await raw.next('refused', (frame) => frame.id === 'c0')).why).toBeTruthy()
        raw.send({ t: 'sub', id: 'c1', stream: `conversation/${company}`, from: null })
        expect((await raw.next('refused', (frame) => frame.id === 'c1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      await server.talking()
      // Somebody else's company conversation is theirs, and a company that is not here is none.
      raw.send({
        t: 'sub',
        id: 'c2',
        stream: `conversation/orchestrator:u_zz~${TALKED.id}`,
        from: null,
      })
      expect((await raw.next('refused', (frame) => frame.id === 'c2')).why).toBeTruthy()
      raw.send({ t: 'say', id: 'c3', conversation: `${own}~no-such-co`, text: 'hi', key: key() })
      expect((await raw.next('refused', (frame) => frame.id === 'c3')).why).toBeTruthy()
      raw.send({ t: 'sub', id: 's1', stream: `conversation/${company}`, from: null })
      await backlog(raw, 's1')
      raw.send({ t: 'sub', id: 's2', stream: `conversation/${own}`, from: null })
      await backlog(raw, 's2')
      raw.send({ t: 'say', id: 'c4', conversation: company, text: 'how is acme?', key: key() })
      const said = await raw.next('said', (frame) => frame.id === 'c4')
      const heard = await raw.next(
        'ev',
        (frame) => frame.sub === 's1' && frame.at.seq === said.at.seq,
      )
      expect(heard.item.message).toMatchObject({ conversation: company, text: 'how is acme?' })
      // Not on Tade's own: each orchestrator's conversation is its own.
      raw.send({ t: 'say', id: 'c5', conversation: own, text: 'and you?', key: key() })
      const mine = await raw.next('said', (frame) => frame.id === 'c5')
      await raw.next('ev', (frame) => frame.sub === 's2' && frame.at.seq === mine.at.seq)
      expect(
        raw.frames.some(
          (frame) => frame.t === 'ev' && frame.sub === 's2' && frame.at.seq === said.at.seq,
        ),
      ).toBe(false)
      expect(raw.closed).toBeNull()
    })

    it('says what its strip shows only to a device whose hello reads it, and says why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'desktop'))
      /** A glance's answer: what it said, or null where it refused (nothing could say yet). */
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      if (!server.footing) {
        // A server that cannot say it says why, and puts none on a glance.
        const { raw, welcome } = await socket(token, { streams: true, foot: true })
        expect(welcome.caps.foot).not.toBe(true)
        expect(welcome.why.foot).toBeTruthy()
        expect((await glanceOn(raw, 'f0'))?.foot).toBeUndefined()
        expect(raw.closed).toBeNull()
        return
      }
      await server.footing()
      // An older device reads the frame as it always has: no foot at all, which is not "nothing".
      const older = await socket(token)
      expect(await glanceOn(older.raw, 'f1')).not.toHaveProperty('foot')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, foot: true })
      expect(newer.welcome.caps.foot).toBe(true)
      const foot = (await glanceOn(newer.raw, 'f2'))?.foot
      expect(newer.raw.closed).toBeNull()
      // The machine as it last looked: its processors, its memory, the room on its disk.
      expect(foot?.cpu).toBe(FOOT_SAID.cpu)
      expect(foot?.memory).toEqual(FOOT_SAID.memory)
      expect(foot?.disk).toEqual(FOOT_SAID.disk)
      // Whether it can be reached away is a fact, said; its model as the strip names it.
      expect(typeof foot?.away?.on).toBe('boolean')
      expect(foot?.model).toBe(FOOT_SAID.model)
      // Today at list is never what was billed; the tightest plan window, whose, and its share.
      expect(foot?.atList).toEqual({ usd: FOOT_SAID.atList, floor: false })
      expect(foot?.plan).toMatchObject({
        label: GLANCED_PLAN.label,
        used: GLANCED_PLAN.used,
        resetsAt: GLANCED_PLAN.resetsAt,
        remembered: false,
      })
      expect(foot?.plan?.name).toBeTruthy()
      // Jev's line, and its counts as numbers a device draws without reading the words.
      expect(foot?.jev).toMatchObject({
        reviews: FOOT_SAID.reviews,
        findings: FOOT_SAID.findings,
        said: FOOT_SAID.jev,
      })
      // Small: a few hundred bytes, numbers and short words, never a list.
      expect(JSON.stringify(foot).length).toBeLessThan(1_024)
      for (const value of Object.values(foot ?? {})) expect(Array.isArray(value)).toBe(false)
    })

    it('reads its own documents: which there are, and one in pieces that fit a frame, and says why it cannot', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const list = (project: string, query = 'from=0') => ({
        name: 'documents' as const,
        task: project,
        n: null,
        query,
      })
      const piece = (task: string, name: string, from = 0, file = '') => ({
        name: 'document piece' as const,
        task,
        n: null,
        query: new URLSearchParams({ name, from: String(from), file }).toString(),
      })
      if (!server.documenting) {
        expect(welcome.caps.documents).not.toBe(true)
        raw.send({ t: 'read', id: 'r0', place: 'here', ask: list('demo') })
        const said = await raw.next('readed', (frame) => frame.id === 'r0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.documents).toBe(true)
      const { document } = await server.documenting()
      // Which there are in its project: the one waiting first, with its title and size.
      raw.send({ t: 'read', id: 'r1', place: 'here', ask: list(document.project) })
      const listed = await raw.next('readed', (frame) => frame.id === 'r1')
      expect(listed.refused).toBeNull()
      const page = DocumentsSaid.parse(JSON.parse(listed.body ?? '{}'))
      expect(page.why).toBeNull()
      expect(page.waiting).toBeGreaterThan(0)
      expect(page.documents[0]).toMatchObject({
        task: document.task,
        name: document.name,
        title: document.title,
        waiting: true,
        decided: null,
      })
      // Its words, a piece at a time: each fits a frame, and together they are the whole of it.
      const whole = `${DOCUMENT_WORDS_SAID}\n`.repeat(document.repeats)
      let words = ''
      let from: number | null = 0
      let file = ''
      let pieces = 0
      while (from !== null) {
        const id = `p${++pieces}`
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: piece(document.task, document.name, from, file),
        })
        const readed = await raw.next('readed', (frame) => frame.id === id)
        expect(readed.refused).toBeNull()
        expect(new TextEncoder().encode(JSON.stringify(readed.body)).length).toBeLessThanOrEqual(
          READ_MOST,
        )
        const one = DocumentPieceSaid.parse(JSON.parse(readed.body ?? '{}'))
        expect(one.why).toBeNull()
        expect(one.document).toMatchObject({ task: document.task, name: document.name })
        expect(one.from).toBe(from)
        words += one.words
        from = one.next
        file = one.file
        if (pieces > 50) throw new Error('a document never came to its end')
      }
      expect(pieces).toBeGreaterThan(1)
      expect(words.endsWith(whole.slice(-DOCUMENT_WORDS_SAID.length - 1))).toBe(true)
      expect(words.split(DOCUMENT_WORDS_SAID).length - 1).toBe(document.repeats)
      // A piece asked of a writing other than the one read is said, never joined onto what was read.
      raw.send({
        t: 'read',
        id: 'm1',
        place: 'here',
        ask: piece(document.task, document.name, 0, 'another-writing'),
      })
      const moved = await raw.next('readed', (frame) => frame.id === 'm1')
      const movedSaid = DocumentPieceSaid.parse(JSON.parse(moved.body ?? '{}'))
      expect(movedSaid.words).toBe('')
      expect(movedSaid.why).toBeTruthy()
      // A document there is not, and a name that climbs out of its folder, are said rather than read.
      raw.send({ t: 'read', id: 'n1', place: 'here', ask: piece(document.task, 'nowhere.md') })
      const nowhere = await raw.next('readed', (frame) => frame.id === 'n1')
      expect(
        nowhere.body === null || DocumentPieceSaid.parse(JSON.parse(nowhere.body)).why,
      ).toBeTruthy()
      raw.send({ t: 'read', id: 'n2', place: 'here', ask: piece(document.task, '../secret.md') })
      const climbed = await raw.next('readed', (frame) => frame.id === 'n2')
      expect(climbed.body).toBeNull()
      expect(climbed.refused).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('lists the files beside its documents, marked, only to a device whose hello says looseDocuments', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const newer = await socket(token, { looseDocuments: true })
      if (!server.documenting) {
        expect(newer.welcome.caps.looseDocuments).not.toBe(true)
        return
      }
      const { document, beside } = await server.documenting()
      const read = async (
        raw: Raw,
        id: string,
        name: 'documents' | 'document piece',
        query: string,
      ) => {
        const task = name === 'documents' ? document.project : document.task
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        const said = await raw.next('readed', (frame) => frame.id === id)
        expect(said.refused).toBeNull()
        return JSON.parse(said.body ?? '{}')
      }
      const piece = new URLSearchParams({ name: beside, from: '0', file: '' }).toString()
      const listed = DocumentsSaid.parse(await read(newer.raw, 'l1', 'documents', 'from=0'))
      const loose = listed.documents.filter((one) => one.loose === true)
      if (newer.welcome.caps.looseDocuments !== true) {
        expect(newer.welcome.why.looseDocuments).toBeTruthy()
        expect(loose).toEqual([])
        return
      }
      // After every document, with nothing to decide, and counted with them but never as waiting.
      expect(loose).toMatchObject([
        { task: document.task, name: beside, waiting: false, decided: null, asked: null },
      ])
      expect(listed.documents.at(-1)?.loose).toBe(true)
      expect(listed.documents[0]).not.toHaveProperty('loose')
      expect(listed.waiting).toBe(listed.documents.filter((one) => one.waiting).length)
      const read1 = DocumentPieceSaid.parse(await read(newer.raw, 'l2', 'document piece', piece))
      expect(read1.document).toMatchObject({ name: beside, loose: true })
      expect(read1.words).not.toBe('')
      // An older device reads the list it always did, however it asks: no such row, no such count, no mark.
      const older = await socket(token, {})
      for (const [id, query] of [
        ['o1', 'from=0'],
        ['o2', 'from=0&loose=1'],
      ] as const) {
        const body = await read(older.raw, id, 'documents', query)
        expect(body.all).toBe(listed.all - loose.length)
        expect(body.documents.map((one: { name: string }) => one.name)).not.toContain(beside)
        expect(JSON.stringify(body)).not.toContain('"loose"')
      }
      expect(JSON.stringify(await read(older.raw, 'o3', 'document piece', piece))).not.toContain(
        '"loose"',
      )
    })

    it('lists the pictures and draws each small only to a device whose hello says documentGallery', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const read = async (raw: Raw, id: string, name: ReadName, task: string, query: string) => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const older = await socket(token, { looseDocuments: true })
      // However an older device asks, a preview is refused in words and the connection stays.
      for (const [id, name] of [
        ['t0', 'document tile'],
        ['s0', 'document small'],
      ] as const) {
        const refused = await read(older.raw, id, name, 'demo/plan', 'name=a.png')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      const newer = await socket(token, { looseDocuments: true, documentGallery: true })
      if (!server.galleried || newer.welcome.caps.documentGallery !== true) {
        if (newer.welcome.caps.documentGallery !== true)
          expect(newer.welcome.why.documentGallery).toBeTruthy()
        expect(newer.raw.closed).toBeNull()
        return
      }
      const { project, task, picture, set } = await server.galleried()
      const listOf = async (raw: Raw, id: string, query: string) => {
        const said = await read(raw, id, 'documents', project, query)
        expect(said.refused).toBeNull()
        return DocumentsSaid.parse(JSON.parse(said.body ?? '{}'))
      }
      const drawn = (await listOf(newer.raw, 'l1', 'from=0')).documents
      expect(drawn.map((one) => one.name)).toContain(picture)
      const folder = drawn.filter((one) => one.set !== undefined)
      expect(folder.map((one) => one.set)).toEqual([set])
      expect(folder[0]?.name.startsWith(`${set.name}/`)).toBe(true)
      const tile = await read(newer.raw, 't1', 'document tile', task, `name=${folder[0]?.name}`)
      const tileSaid = DocumentTileSaid.parse(JSON.parse(tile.body ?? '{}'))
      expect(tileSaid.pictures.length).toBeGreaterThan(1)
      expect(tileSaid.pictures.length).toBeLessThanOrEqual(DOCUMENT_TILE_PICTURES)
      const small = await read(newer.raw, 's1', 'document small', task, `name=${picture}`)
      const smallSaid = DocumentSmallSaid.parse(JSON.parse(small.body ?? '{}'))
      expect(smallSaid.why).toBeNull()
      expect(smallSaid.type).toMatch(/^image\//)
      expect(Buffer.from(smallSaid.data, 'base64').length).toBe(smallSaid.bytes)
      // A name that climbs out of its folder is refused rather than read.
      const climbed = await read(newer.raw, 's2', 'document small', task, 'name=../secret.png')
      expect(climbed.body).toBeNull()
      expect(climbed.refused).toBeTruthy()
      // An older device's list, however it asks, names no picture and no folder.
      for (const [id, query] of [
        ['o1', 'from=0'],
        ['o2', 'from=0&gallery=1'],
      ] as const) {
        const body = await listOf(older.raw, id, query)
        expect(body.documents.map((one) => one.name)).not.toContain(picture)
        expect(JSON.stringify(body)).not.toContain('"set"')
      }
      expect(older.raw.closed).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    it('sends a film a part at a time, and its captions, only to a device whose hello says documentFiles', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const read = async (raw: Raw, id: string, name: ReadName, task: string, query: string) => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const older = await socket(token, { looseDocuments: true, documentGallery: true })
      for (const [id, name] of [
        ['f0', 'document file'],
        ['c0', 'document captions'],
      ] as const) {
        const refused = await read(older.raw, id, name, 'demo/plan', 'name=a.mp4')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { documentFiles: true })
      if (!server.filmed || newer.welcome.caps.documentFiles !== true) {
        if (newer.welcome.caps.documentFiles !== true)
          expect(newer.welcome.why.documentFiles).toBeTruthy()
        return
      }
      const whole = Uint8Array.from({ length: DOCUMENT_FILE_PIECE + 5 }, (_, n) => n % 251)
      const { task, name } = await server.filmed({ bytes: whole, captions: 'WEBVTT\n' })
      const part = async (id: string, query: string) =>
        DocumentFileSaid.parse(
          JSON.parse(
            (await read(newer.raw, id, 'document file', task, `name=${name}${query}`)).body ?? '{}',
          ),
        )
      // A full piece fits its frame, and the next starts where it ended.
      const first = await part('f1', '')
      expect(first).toMatchObject({ type: 'video/mp4', from: 0, bytes: whole.length, why: null })
      const last = await part('f2', `&from=${DOCUMENT_FILE_PIECE}&file=${first.file}`)
      expect(
        Buffer.concat([first, last].map((one) => Buffer.from(one.data, 'base64'))).equals(whole),
      ).toBe(true)
      // The rest of another writing is never joined onto this one.
      const moved = await part('f3', '&from=1&file=another')
      expect(moved.data).toBe('')
      expect(moved.why).toBeTruthy()
      const said = await read(newer.raw, 'c1', 'document captions', task, `name=${name}`)
      expect(DocumentCaptionsSaid.parse(JSON.parse(said.body ?? '{}'))).toEqual({
        words: 'WEBVTT\n',
        from: 0,
        next: null,
        why: null,
      })
      const climbed = await read(newer.raw, 'f4', 'document file', task, 'name=../a.mp4')
      expect(climbed.body).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    /** One read of this machine, and its answer. */
    const readOf = async (raw: Raw, id: string, name: ReadName, task: string, query: string) => {
      raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
      return raw.next('readed', (frame) => frame.id === id)
    }

    it('sends any document’s own bytes in parts that join, and never another writing’s', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token)
      if (!server.versioned || welcome.caps.documentDownloads !== true) {
        if (welcome.caps.documentDownloads !== true)
          expect(welcome.why.documentDownloads).toBeTruthy()
        return
      }
      const words = `# A plan\n\n${'é'.repeat(DOCUMENT_DOWNLOAD_PIECE / 2)}the end\n`
      const { task, name } = await server.versioned(['was', words])
      const part = async (id: string, query: string) =>
        DocumentDownloadSaid.parse(
          JSON.parse(
            (await readOf(raw, id, 'document download', task, `name=${name}${query}`)).body ?? '{}',
          ),
        )
      const whole = Buffer.from(words)
      const first = await part('dl1', '')
      expect(first).toMatchObject({ from: 0, bytes: whole.length, why: null })
      const last = await part('dl2', `&from=${DOCUMENT_DOWNLOAD_PIECE}&file=${first.file}`)
      const joined = Buffer.concat([first, last].map((one) => Buffer.from(one.data, 'base64')))
      expect(joined.equals(whole)).toBe(true)
      const moved = await part('dl3', '&from=1&file=another')
      expect(moved.data).toBe('')
      expect(moved.why).toBeTruthy()
      for (const query of ['name=../a.md', `name=${name}&version=1`, ''])
        expect((await readOf(raw, `dl${query}`, 'document download', task, query)).body).toBeNull()
      expect(raw.closed).toBeNull()
    })

    it('makes a document’s link, says it has one without saying it, and takes it back', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token)
      const share = async (id: string, body: object) => {
        raw.send({ t: 'act', id, verb: 'share', body })
        return raw.next('acted', (frame) => frame.id === id)
      }
      if (welcome.caps.documentShares !== true) {
        expect(welcome.why.documentShares).toBeTruthy()
        const refused = await share('sh0', {
          key: 'sharekey-none',
          press: 'make',
          task: 'demo/plan',
          document: 'a.md',
        })
        expect(refused.refused).toBeTruthy()
        expect(refused.made).toBeUndefined()
        return
      }
      if (!server.versioned) return
      const { task, name } = await server.versioned(['was', '# A plan'])
      const look = async (id: string) =>
        DocumentShareSaid.parse(
          JSON.parse((await readOf(raw, id, 'document share', task, `name=${name}`)).body ?? '{}'),
        )
      expect(await look('sl1')).toMatchObject({ cannot: null, shares: [] })
      const make = { key: 'sharekey-made', press: 'make', task, document: name }
      const made = await share('sh1', make)
      expect(made).toMatchObject({ refused: null, again: false, outcome: { did: true } })
      expect(made.made?.link).toMatch(/^https?:\/\/[^/]+\/s#\S+$/)
      expect(await share('sh2', make)).toMatchObject({ again: true, made: made.made })
      const held = await look('sl2')
      expect(held.shares.map((one) => one.id)).toEqual([made.made?.id])
      expect(JSON.stringify(held)).not.toContain(made.made?.link.split('#')[1] ?? 'no link')
      const none = await share('sh3', { ...make, key: 'sharekey-none', document: 'gone.md' })
      expect(none.made).toBeUndefined()
      expect(none.outcome?.did).toBe(false)
      expect(none.outcome?.said).toBeTruthy()
      const back = { key: 'sharekey-back', press: 'revoke', id: made.made?.id }
      expect(await share('sh4', back)).toMatchObject({ outcome: { did: true } })
      expect((await look('sl3')).shares).toEqual([])
      expect(raw.closed).toBeNull()
    })

    it('switches a link already made and hands it on, only to a device whose hello says shareEdits', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token, { shareEdits: true })
      const share = async (on: Raw, id: string, body: object) => {
        on.send({ t: 'act', id, verb: 'share', body })
        return on.next('acted', (frame) => frame.id === id)
      }
      const nobody = { press: 'people', id: '0'.repeat(16), to: null }
      if (welcome.caps.shareEdits !== true) {
        expect(welcome.why.shareEdits).toBeTruthy()
        const refused = await share(raw, 'se0', { key: 'editkey-none', ...nobody })
        expect(refused).toMatchObject({ outcome: null })
        expect(refused.refused).toBeTruthy()
        return
      }
      expect(welcome.caps.documentShares).toBe(true)
      if (!server.versioned) return
      const { task, name } = await server.versioned(['was', '# A plan'])
      const look = async (on: Raw, id: string, query = `name=${name}`) =>
        DocumentShareSaid.parse(
          JSON.parse((await readOf(on, id, 'document share', task, query)).body ?? '{}'),
        )
      const make = { key: 'editkey-made', press: 'make', task, document: name, comments: true }
      const id = (await share(raw, 'se1', make)).made?.id ?? ''
      const set = { key: 'editkey-set1', press: 'set', id, comments: false }
      expect(await share(raw, 'se2', set)).toMatchObject({ refused: null, outcome: { did: true } })
      const held = await look(raw, 'sr1')
      expect(held.shares).toMatchObject([{ id, comments: false }])
      // Whether a linked server's people may be picked is said either way, and the press agrees.
      expect(held.picks).not.toBeUndefined()
      const people = await share(raw, 'se3', { key: 'editkey-look', ...nobody, id })
      expect(people.refused).toBeNull()
      expect(people.outcome?.said).toBeTruthy()
      if (held.picks === null) {
        expect(people.outcome?.did).toBe(false)
        expect(people.there).toBeUndefined()
      } else {
        expect(people).toMatchObject({ outcome: { did: true }, there: { server: held.picks } })
        const to = people.there?.people[0]?.id ?? ''
        const hand = { key: 'editkey-hand', press: 'people', id, to }
        const handed = await share(raw, 'se4', hand)
        expect(handed).toMatchObject({ again: false, outcome: { did: true } })
        expect(handed.there?.said).toBe(handed.outcome?.said)
        expect(handed.there?.given.map((one) => one.to)).toEqual([to])
        const again = await share(raw, 'se5', hand)
        expect(again).toMatchObject({ again: true, outcome: handed.outcome })
        expect(again.there).toEqual(handed.there)
      }
      // A link that is gone is said, and nobody is named for it.
      const gone = await share(raw, 'se6', { key: 'editkey-gone', ...nobody })
      expect(gone.outcome?.did).toBe(false)
      expect(gone.there).toBeUndefined()
      // An older device: no `picks` on its read even where it asks, and neither press taken.
      const older = await socket(token)
      expect(await look(older.raw, 'sr2')).not.toHaveProperty('picks')
      expect(await look(older.raw, 'sr3', `name=${name}&picks=1`)).not.toHaveProperty('picks')
      for (const body of [
        { key: 'editkey-old1', press: 'set', id, comments: true },
        { key: 'editkey-old2', ...nobody, id },
      ]) {
        const refused = await share(older.raw, `old-${body.press}`, body)
        expect(refused).toMatchObject({ outcome: null })
        expect(refused.refused).toBeTruthy()
      }
      expect((await look(raw, 'sr4')).shares).toMatchObject([{ id, comments: false }])
      const back = { key: 'editkey-back', press: 'revoke', id }
      expect(await share(older.raw, 'se7', back)).toMatchObject({ outcome: { did: true } })
      expect(raw.closed).toBeNull()
      expect(older.raw.closed).toBeNull()
    })

    it('says where a copied link goes, or why it does not', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token)
      if (welcome.caps.linkAddress !== true) return expect(welcome.why.linkAddress).toBeTruthy()
      const got = await readOf(raw, 'la1', 'link address', 'here', '')
      LinkAddressSaid.parse(JSON.parse(got.body ?? '{}'))
      expect((await readOf(raw, 'la2', 'link address', 'here', 'x=1')).body).toBeNull()
    })

    it('reads the versions of a document, and what each was, only to a device whose hello says documentVersions', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const read = async (raw: Raw, id: string, name: ReadName, task: string, query: string) => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const older = await socket(token, { documentGallery: true, documentFiles: true })
      for (const [id, name] of [
        ['l0', 'document versions'],
        ['v0', 'document version'],
      ] as const) {
        const refused = await read(older.raw, id, name, 'demo/plan', 'name=plan.md')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { documentVersions: true })
      if (!server.versioned || newer.welcome.caps.documentVersions !== true) {
        if (newer.welcome.caps.documentVersions !== true)
          expect(newer.welcome.why.documentVersions).toBeTruthy()
        return
      }
      const { task, name } = await server.versioned(['# One\n', '# Two\n'])
      const listed = DocumentVersionsSaid.parse(
        JSON.parse(
          (await read(newer.raw, 'l1', 'document versions', task, `name=${name}`)).body ?? '{}',
        ),
      )
      expect(listed.versions.map((one) => one.n)).toEqual([2, 1])
      expect(listed).toMatchObject({ all: 2, now: true, from: 0, next: null, why: null })
      const was = async (id: string, version: string) =>
        DocumentPieceSaid.parse(
          JSON.parse(
            (await read(newer.raw, id, 'document version', task, `name=${name}&version=${version}`))
              .body ?? '{}',
          ),
        )
      const words = []
      for (const one of listed.versions) words.push((await was(`v${one.n}`, one.id)).words)
      expect(words).toEqual(['# Two\n', '# One\n'])
      // One that is not kept says so, and is never the document as it is now.
      const gone = await was('v9', '9-0000000000001-000000000000')
      expect(gone.words).toBe('')
      expect(gone.why).toBeTruthy()
      const climbed = await read(newer.raw, 'l2', 'document versions', task, 'name=../plan.md')
      expect(climbed.body).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    it('lists what a document’s task handed over only to a device whose hello says handedOver', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const read = async (raw: Raw, id: string, task: string, query: string) => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'document files', task, n: null, query },
        })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const older = await socket(token, { documentFiles: true })
      const refused = await read(older.raw, 'h0', 'demo/plan', 'name=a.mp4')
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { handedOver: true })
      if (!server.filmed || newer.welcome.caps.handedOver !== true) {
        if (newer.welcome.caps.handedOver !== true)
          expect(newer.welcome.why.handedOver).toBeTruthy()
        return
      }
      const { task, name } = await server.filmed({ bytes: new Uint8Array([1]), captions: '' })
      const said = DocumentFilesSaid.parse(
        JSON.parse((await read(newer.raw, 'h1', task, `name=${name}`)).body ?? '{}'),
      )
      // The one asked about is first, and every other is its own task's.
      expect(said.files[0]).toMatchObject({ task, name })
      expect(said.files.every((one) => one.task === task)).toBe(true)
      expect(said.why).toBeNull()
      const climbed = await read(newer.raw, 'h2', task, 'name=../a.mp4')
      expect(climbed.body).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    it('says when each task was made only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.starting?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      const older = await socket(token, { streams: true, origin: true })
      for (const one of (await glanceOn(older.raw, 'g1'))?.tasks ?? [])
        expect(one).not.toHaveProperty('createdAt')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, createdAt: true })
      const glance = await glanceOn(newer.raw, 'g2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.createdAt !== true) {
        expect(newer.welcome.why.createdAt).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('createdAt')
        return
      }
      if (!server.starting || glance === null) return
      const at = (task: string) => glance.tasks.find((one) => one.task === task)?.createdAt
      // The one started first was made no later than the one it started.
      const first = Date.parse(at(STARTED.first) ?? '')
      const next = Date.parse(at(STARTED.next) ?? '')
      expect(Number.isNaN(first) || Number.isNaN(next)).toBe(false)
      expect(first).toBeLessThanOrEqual(next)
    })

    it("says a waiting row's question apart only to a device whose hello reads it, and why where it cannot", async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.starting?.()
      const waitingOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? (answer.glance.waiting ?? []) : []
      }
      const older = await socket(token, { streams: true, inbox: true })
      for (const one of await waitingOn(older.raw, 'g1')) {
        expect(one).not.toHaveProperty('asks')
        expect(one).not.toHaveProperty('more')
        expect(one).not.toHaveProperty('title')
      }
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, inbox: true, waitingParts: true })
      await waitingOn(newer.raw, 'g2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.waitingParts !== true)
        expect(newer.welcome.why.waitingParts).toBeTruthy()
    })

    it('says what a started task had waited on only to a device whose hello reads it, and why where it cannot', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      await server.starting?.()
      const glanceOn = async (raw: Raw, id: string) => {
        raw.send({ t: 'glance', id })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === id,
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        return answer?.t === 'glanced' ? answer.glance : null
      }
      const older = await socket(token, { streams: true, createdAt: true })
      for (const one of (await glanceOn(older.raw, 'g1'))?.tasks ?? [])
        expect(one).not.toHaveProperty('waitsOn')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, { streams: true, taskWaits: true })
      const glance = await glanceOn(newer.raw, 'g2')
      expect(newer.raw.closed).toBeNull()
      if (newer.welcome.caps.taskWaits !== true) {
        expect(newer.welcome.why.taskWaits).toBeTruthy()
        for (const one of glance?.tasks ?? []) expect(one).not.toHaveProperty('waitsOn')
        return
      }
      if (!server.starting || glance === null) return
      const of = (task: string) => glance.tasks.find((one) => one.task === task)
      expect(of(STARTED.next)?.waitsOn).toEqual([{ task: STARTED.first, why: STARTED.why }])
      // One that waited on nothing says nothing, never an empty list.
      expect(of(STARTED.first)).not.toHaveProperty('waitsOn')
    })

    it('reads its own to-do list a frame-bounded page at a time, only to a device whose hello says todos', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const newer = await socket(token, { todos: true })
      const read = (raw: Raw, id: string, task = 'here', query = 'from=0') => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'todos', task, n: null, query },
        })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (!server.todoing) {
        expect(newer.welcome.caps.todos).not.toBe(true)
        expect(newer.welcome.why.todos).toBeTruthy()
        const parts = await socket(token, { todos: true, todoParts: true, todoWork: true })
        expect(parts.welcome.caps.todoParts).not.toBe(true)
        expect(parts.welcome.why.todoParts).toBeTruthy()
        expect(parts.welcome.caps.todoWork).not.toBe(true)
        expect(parts.welcome.why.todoWork).toBeTruthy()
        const said = await read(newer.raw, 't0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(newer.raw.closed).toBeNull()
        return
      }
      expect(newer.welcome.caps.todos).toBe(true)
      // A device that did not declare the capability is offered nothing and answered nothing.
      const older = await socket(token)
      expect(older.welcome.caps.todos).not.toBe(true)
      const refused = await read(older.raw, 't-old')
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      expect(older.raw.closed).toBeNull()

      const { all } = await server.todoing()
      expect(all).toBeGreaterThan(TODOS_READ_PAGE)
      let from: number | null = 0
      let pages = 0
      const seen: string[] = []
      while (from !== null) {
        const id = `t${++pages}`
        const readed = await read(newer.raw, id, 'here', `from=${from}`)
        expect(readed.refused).toBeNull()
        expect(new TextEncoder().encode(JSON.stringify(readed.body)).length).toBeLessThanOrEqual(
          READ_MOST,
        )
        const page = TodosSaid.parse(JSON.parse(readed.body ?? '{}'))
        expect(Object.keys(page).sort()).toEqual(['all', 'from', 'next', 'todos', 'why'])
        expect(page).toMatchObject({ all, from, why: null })
        expect(page.todos.length).toBeGreaterThan(0)
        expect(page.todos.length).toBeLessThanOrEqual(TODOS_READ_PAGE)
        for (const row of page.todos) {
          expect(Object.keys(row).sort()).toEqual([
            'asked',
            'at',
            'confirmed',
            'marks',
            'open',
            'project',
            'rev',
            'task',
          ])
        }
        seen.push(...page.todos.map((row) => row.task))
        from = page.next
        if (pages > 20) throw new Error('a to-do list never came to its end')
      }
      expect(pages).toBeGreaterThan(1)
      expect(seen).toHaveLength(all)
      expect(new Set(seen).size).toBe(all)

      // Each row's part of the list goes only to a device whose hello reads it, whatever it asks.
      const asked = await read(newer.raw, 't-asked', 'here', 'from=0&parts=1')
      for (const row of TodosSaid.parse(JSON.parse(asked.body ?? '{}')).todos)
        expect(row).not.toHaveProperty('part')
      const parts = await socket(token, { todos: true, todoParts: true })
      const parted = await read(parts.raw, 't-parts')
      const rows = TodosSaid.parse(JSON.parse(parted.body ?? '{}')).todos
      expect(rows.length).toBeGreaterThan(0)
      if (parts.welcome.caps.todoParts === true)
        for (const row of rows) expect(TODO_PARTS_SAID).toContain(row.part)
      else {
        expect(parts.welcome.why.todoParts).toBeTruthy()
        for (const row of rows) expect(row).not.toHaveProperty('part')
      }
      expect(parts.raw.closed).toBeNull()

      // What came of each, its follow-ups and its time go only to a device whose hello reads
      // them, whatever it asks; and to one that does, all three on every row, fitted to a frame.
      const wanted = await read(newer.raw, 't-wanted', 'here', 'from=0&work=1')
      for (const row of TodosSaid.parse(JSON.parse(wanted.body ?? '{}')).todos)
        for (const key of ['work', 'followUps', 'until']) expect(row).not.toHaveProperty(key)
      const works = await socket(token, { todos: true, todoWork: true })
      const worked = await read(works.raw, 't-work')
      expect(new TextEncoder().encode(JSON.stringify(worked.body)).length).toBeLessThanOrEqual(
        READ_MOST,
      )
      const came = TodosSaid.parse(JSON.parse(worked.body ?? '{}')).todos
      expect(came.length).toBeGreaterThan(0)
      if (works.welcome.caps.todoWork === true)
        for (const row of came) {
          expect(Array.isArray(row.work)).toBe(true)
          expect(Array.isArray(row.followUps)).toBe(true)
          expect(row.until === null || typeof row.until === 'string').toBe(true)
          expect(row).not.toHaveProperty('part')
        }
      else {
        expect(works.welcome.why.todoWork).toBeTruthy()
        for (const row of came) expect(row).not.toHaveProperty('work')
      }
      expect(works.raw.closed).toBeNull()

      // Only `task` `here` and one whole `from` are a read; a bad ask never ends the socket.
      for (const [n, task, query] of [
        [1, 'demo', 'from=0'],
        [2, 'here', 'from=-1'],
        [3, 'here', 'from=0&from=1'],
      ] as const) {
        const bad = await read(newer.raw, `t-bad-${n}`, task, query)
        expect(bad.body).toBeNull()
        expect(bad.refused).toBeTruthy()
      }
      expect(newer.raw.closed).toBeNull()
    })

    it('says how many closed-project to-dos were left out only to a device whose hello says todoLeftOut', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const read = (raw: Raw, id: string) => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'todos', task: 'here', n: null, query: 'from=0&leftOut=1' },
        })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const newer = await socket(token, { todos: true, todoLeftOut: true })
      if (!server.todoing) {
        expect(newer.welcome.caps.todoLeftOut).not.toBe(true)
        expect(newer.welcome.why.todoLeftOut).toBeTruthy()
        return
      }
      const { all, leftOut = 0 } = await server.todoing()
      const older = await socket(token, { todos: true })
      expect(older.welcome.caps.todoLeftOut).not.toBe(true)
      expect(older.welcome.why.todoLeftOut).toBeTruthy()
      const plain = TodosSaid.parse(JSON.parse((await read(older.raw, 'lo0')).body ?? '{}'))
      expect(plain.all).toBe(all)
      expect(plain.leftOut).toBeUndefined()
      const capable = TodosSaid.parse(JSON.parse((await read(newer.raw, 'lo1')).body ?? '{}'))
      expect(capable.all).toBe(all)
      if (newer.welcome.caps.todoLeftOut !== true) {
        expect(newer.welcome.why.todoLeftOut).toBeTruthy()
        expect(capable.leftOut).toBeUndefined()
      } else if (leftOut > 0) expect(capable.leftOut).toBe(leftOut)
      else expect(capable.leftOut).toBeUndefined()
      expect(older.raw.closed).toBeNull()
      expect(newer.raw.closed).toBeNull()
    })

    it('says what removing an agent kept only to a device whose hello says todoKept, and brings it back once', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const reads = { acts: true, todos: true, todoWork: true }
      const { raw, welcome } = await socket(token, { ...reads, todoKept: true })
      const back = async (id: string, item: string, task: string, was: string, once = key()) => {
        const body = { machine: 'here', item, back: task, was, key: once, rev: 0 }
        raw.send({ t: 'act', id, verb: 'todochange', body })
        return raw.next('acted', (frame) => frame.id === id)
      }
      if (!server.keeping) {
        expect(welcome.caps.todoKept).not.toBe(true)
        expect(welcome.why.todoKept).toBeTruthy()
        const none = await back('k0', 'demo/kept', 'demo/kept', 'r0')
        expect(none.outcome?.did ?? false).toBe(false)
        expect(none.refused ?? none.outcome?.said).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.todoKept).toBe(true)
      const { item, task } = await server.keeping()
      const rowOn = async (on: Raw, id: string, query = 'from=0') => {
        const ask = { name: 'todos', task: 'here', n: null, query }
        on.send({ t: 'read', id, place: 'here', ask })
        const { body } = await on.next('readed', (frame) => frame.id === id)
        const row = TodosSaid.parse(JSON.parse(body ?? '{}')).todos.find((one) => one.task === item)
        if (row === undefined) throw new Error(`${item} is not on the list`)
        return row
      }
      const worksOf = (row: Awaited<ReturnType<typeof rowOn>>) => [
        ...(row.work ?? []),
        ...(row.followUps ?? []),
      ]

      // A device that did not say it is sent no such field, whatever it asks.
      const older = await socket(token, reads)
      const plain = await rowOn(older.raw, 'k1', 'from=0&work=1&kept=1')
      expect(worksOf(plain).map((one) => one.task)).toContain(task)
      for (const one of worksOf(plain)) expect(one).not.toHaveProperty('kept')
      expect(older.raw.closed).toBeNull()
      // It is said on the work, so a device that does not read that is told why there is none.
      const alone = await socket(token, { todos: true, todoKept: true })
      expect(alone.welcome.caps.todoKept).not.toBe(true)
      expect(alone.welcome.why.todoKept).toBeTruthy()
      expect(await rowOn(alone.raw, 'k2')).not.toHaveProperty('work')

      const row = await rowOn(raw, 'k3')
      expect(worksOf(row).find((one) => one.task === task)?.kept).toBeTruthy()
      // Nothing is brought back for a screen that is behind, or of work that kept nothing.
      const stale = await back('k4', item, task, 'not-its-rev')
      expect(stale.outcome?.did ?? false).toBe(false)
      const other = await back('k5', item, 'demo/never-kept', row.rev)
      expect(other.outcome?.did ?? false).toBe(false)
      expect(other.refused ?? other.outcome?.said).toBeTruthy()

      const once = key()
      const done = await back('k6', item, task, row.rev, once)
      expect(done).toMatchObject({ again: false, refused: null, outcome: { did: true } })
      // The same key again is the first answer, and makes no second task.
      expect(await back('k7', item, task, row.rev, once)).toMatchObject({
        again: true,
        outcome: done.outcome,
      })
      const after = await rowOn(raw, 'k8')
      expect(after.rev).toBe(done.outcome?.rev)
      for (const one of worksOf(after)) expect(one.kept).toBeNull()
      const had = worksOf(row).map((one) => one.task)
      const made = worksOf(after).filter((one) => !had.includes(one.task))
      expect(made).toHaveLength(1)
      expect(done.outcome?.said).toContain(made[0]?.task)
      // And there is nothing left of it to bring back.
      const over = await back('k9', item, task, after.rev)
      expect(over.outcome?.did ?? false).toBe(false)
      expect(raw.closed).toBeNull()
    })

    it('says which machine each task is on and each task’s checks as rows, only to a device whose hello reads them', async () => {
      const device = await linkDevice(server, 'phone')
      const token = await sessionOf(server, device)
      const reads = { streams: true, machine: true, checkRows: true }
      if (!server.checking) {
        const { raw, welcome } = await socket(token, reads)
        expect(welcome.caps.checkRows).not.toBe(true)
        expect(welcome.why.checkRows).toBeTruthy()
        raw.send({ t: 'glance', id: 'k0' })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === 'k0',
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        if (answer?.t === 'glanced')
          expect(answer.glance.tasks.every((one) => one.checkRows === undefined)).toBe(true)
        expect(raw.closed).toBeNull()
        return
      }
      const { task } = await server.checking()
      const asked = Date.now()
      // An older device reads the frame as it always has: no machine and no rows on a task.
      const older = await socket(token)
      older.raw.send({ t: 'glance', id: 'k1' })
      const before = await older.raw.next('glanced', (frame) => frame.id === 'k1')
      expect(before.glance.tasks.every((one) => one.machine === undefined)).toBe(true)
      expect(before.glance.tasks.every((one) => one.checkRows === undefined)).toBe(true)
      expect(before.glance).not.toHaveProperty('elsewhere')
      expect(older.raw.closed).toBeNull()
      const newer = await socket(token, reads)
      expect(newer.welcome.caps).toMatchObject({ machine: true, checkRows: true })
      newer.raw.send({ t: 'glance', id: 'k2' })
      const { glance } = await newer.raw.next('glanced', (frame) => frame.id === 'k2')
      const row = glance.tasks.find((one) => one.task === task)
      // The machine answering is `here`, the key its own tile on the rail has.
      expect(row?.machine).toBe('here')
      for (const one of glance.tasks) expect(one.machine).toBe('here')
      // Hook, related and CI, each with how it went, beside the rollup — not instead of it.
      const rows = row?.checkRows ?? []
      expect(rows.map(({ id, kind, state }) => ({ id, kind, state }))).toEqual(
        CHECK_ROWS_SAID.map((one) => ({ ...one })),
      )
      expect(['pass', 'fail', 'unknown']).toContain(row?.checks)
      const hook = rows.find((one) => one.kind === 'hook')
      // When it ran, so its age is the reader's to say; never a moment for one that did not run.
      const at = Date.parse(hook?.at ?? '')
      expect(asked - at).toBeGreaterThanOrEqual(CHECKED_AGO_MS - 60_000)
      expect(asked - at).toBeLessThanOrEqual(CHECKED_AGO_MS + 60_000)
      expect(rows.find((one) => one.kind === 'ci')?.at).toBeNull()
      expect(rows.find((one) => one.kind === 'related')?.required).toBe(false)
    })

    it('says the tasks on the other places of the person’s rail, and never says false for what a place could not say', async () => {
      const device = await linkDevice(server, 'phone')
      const token = await sessionOf(server, device)
      const reads = { streams: true, machine: true }
      if (!server.elsewhere) {
        const { raw, welcome } = await socket(token, reads)
        expect(welcome.caps.machine).not.toBe(true)
        expect(welcome.why.machine).toBeTruthy()
        raw.send({ t: 'glance', id: 'e0' })
        const at = await raw.heard(
          (frame) => (frame.t === 'glanced' || frame.t === 'refused') && frame.id === 'e0',
          'an answer to a glance',
        )
        const answer = raw.frames[at]
        if (answer?.t === 'glanced') expect(answer.glance).not.toHaveProperty('elsewhere')
        expect(raw.closed).toBeNull()
        return
      }
      let there = await server.elsewhere()
      if (there === null) {
        // A hub's other place is a laptop linked as one, which reports a task waiting on the person.
        const laptop = await linkDevice(server)
        const place = await socket(await sessionOf(server, laptop), { streams: true, hub: true })
        expect(place.welcome.caps.hub).toBe(true)
        place.raw.send({ t: 'report', place: placeReportOf('elsewhere-laptop') })
        await until(
          () => server.places?.reported(place.welcome.device) !== undefined,
          'the report kept',
        )
        there = { place: place.welcome.device, task: 'shop/a', partial: true }
      }
      // An older device reads none of it.
      const older = await socket(token)
      older.raw.send({ t: 'glance', id: 'e1' })
      const before = await older.raw.next('glanced', (frame) => frame.id === 'e1')
      expect(before.glance).not.toHaveProperty('elsewhere')
      const newer = await socket(token, { ...reads, places: true })
      expect(newer.welcome.caps.machine).toBe(true)
      newer.raw.send({ t: 'glance', id: 'e2' })
      const { glance } = await newer.raw.next('glanced', (frame) => frame.id === 'e2')
      const row = glance.elsewhere?.find((one) => one.task === there.task)
      // On the place it is on, by the key that place's tile has on the rail.
      expect(row?.machine).toBe(there.place)
      // And the same key the rail's tile for that place has, where the glance carries the rail.
      if (newer.welcome.caps.places === true)
        expect(glance.places?.some((one) => one.id === there.place)).toBe(true)
      expect(row?.mark).toBe('needs-you')
      expect(row?.wantsYou).toBe(true)
      expect(glance.elsewhereMore).toBe(0)
      if (there.partial) {
        // A report says no question, stall or checks: absent or unknown, and the row says so.
        expect(row?.partial).toBe(true)
        expect(row).not.toHaveProperty('question')
        expect(row).not.toHaveProperty('stalled')
        expect(row?.checks).toBe('unknown')
      } else {
        expect(row).not.toHaveProperty('partial')
        expect(typeof row?.question).toBe('boolean')
        expect(typeof row?.stalled).toBe('boolean')
      }
      // None of the machine answering's own rows is on another machine.
      for (const one of glance.tasks) expect(one.machine).toBe('here')
    })

    it('reads one file’s diff as hunks, bounded, and never sends a line that looks like it holds a key', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const hunks = (task: string, query: string) => ({
        name: 'hunks' as const,
        task,
        n: null,
        query,
      })
      if (!server.hunking) {
        expect(welcome.caps.hunks).not.toBe(true)
        expect(welcome.why.hunks).toBeTruthy()
        raw.send({ t: 'read', id: 'h0', place: 'here', ask: hunks('demo/any', 'path=a.ts') })
        const said = await raw.next('readed', (frame) => frame.id === 'h0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.hunks).toBe(true)
      const { task } = await server.hunking()
      const path = (one: string) => `path=${encodeURIComponent(one)}`
      raw.send({ t: 'read', id: 'h1', place: 'here', ask: hunks(task, path(HUNKED_PATH)) })
      const read = await raw.next('readed', (frame) => frame.id === 'h1')
      expect(read.refused).toBeNull()
      const said = HunksSaid.parse(JSON.parse(read.body ?? '{}'))
      expect(said).toMatchObject({ path: HUNKED_PATH, why: null, binary: false, more: false })
      const lines = said.hunks.flatMap((one) => one.lines)
      expect(lines.filter((one) => one.kind === 'add')).toHaveLength(HUNKED_LINES)
      expect(said.hunks[0]?.header.startsWith('@@ ')).toBe(true)
      expect(lines.some((one) => one.text === HUNKED_SAID)).toBe(true)
      // The key's line is withheld whole, and counted: its place is kept, its words are not.
      expect(read.body).not.toContain(HUNKED_KEY)
      expect(read.body).not.toContain(HUNKED_KEY.slice(4, 20))
      expect(said.withheld).toBeGreaterThanOrEqual(1)
      expect(lines.some((one) => one.text === null)).toBe(true)
      // A diff longer than one read carries is cut by lines and bytes, and says there is more.
      raw.send({ t: 'read', id: 'h2', place: 'here', ask: hunks(task, path(HUNKED_LONG_PATH)) })
      const long = await raw.next('readed', (frame) => frame.id === 'h2')
      const cut = HunksSaid.parse(JSON.parse(long.body ?? '{}'))
      expect(cut.more).toBe(true)
      expect(cut.hunks.flatMap((one) => one.lines).length).toBeLessThanOrEqual(HUNK_LINES_MOST)
      expect(new TextEncoder().encode(long.body ?? '').length).toBeLessThanOrEqual(HUNK_BYTES_MOST)
      // A query it does not take, or a path out of its tree, is refused or says why: never read past.
      raw.send({ t: 'read', id: 'h3', place: 'here', ask: hunks(task, 'path=a.ts&from=10') })
      const refused = await raw.next('readed', (frame) => frame.id === 'h3')
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      raw.send({ t: 'read', id: 'h4', place: 'here', ask: hunks(task, path('../outside.ts')) })
      const outside = await raw.next('readed', (frame) => frame.id === 'h4')
      if (outside.body !== null) {
        const none = HunksSaid.parse(JSON.parse(outside.body))
        expect(none.hunks).toEqual([])
        expect(none.why).toBeTruthy()
      } else expect(outside.refused).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('opens a project’s checkout in place: a file, its diff and commits by the project’s name, and a schedule’s last thread', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device), { sides: true })
      const read = (id: string, name: 'file' | 'hunks' | 'commits', task: string, query = '') => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (!server.siding) {
        expect(welcome.caps.sides).not.toBe(true)
        expect(welcome.why.sides).toBeTruthy()
        const refused = await read('s0', 'file', 'demo', 'path=a.ts')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.sides).toBe(true)
      const { project } = await server.siding()
      const path = (one: string) => `path=${encodeURIComponent(one)}`
      // A file from its top, its key's line withheld: never the key.
      const top = await read('s1', 'file', project, path(SIDED_PATH))
      expect(top.refused).toBeNull()
      const file = FileSaid.parse(JSON.parse(top.body ?? '{}'))
      expect(file).toMatchObject({ path: SIDED_PATH, why: null, binary: false, more: false })
      expect(file.lines).toContain(SIDED_SAID)
      expect(top.body).not.toContain(HUNKED_KEY)
      // A long file is cut and says there is more.
      const long = FileSaid.parse(
        JSON.parse((await read('s2', 'file', project, path(SIDED_LONG_PATH))).body ?? '{}'),
      )
      expect(long.more).toBe(true)
      expect(long.lines.length).toBeLessThanOrEqual(FILE_LINES_MOST)
      // A path out of its tree says why, and a query it does not take is refused.
      const outside = await read('s3', 'file', project, path('../outside.ts'))
      if (outside.body !== null) expect(FileSaid.parse(JSON.parse(outside.body)).why).toBeTruthy()
      else expect(outside.refused).toBeTruthy()
      const extra = await read('s4', 'file', project, `${path(SIDED_PATH)}&from=10`)
      expect(extra.body).toBeNull()
      expect(extra.refused).toBeTruthy()
      // The project's own checkout's diff of that file, by its name alone, as CHANGES opens it.
      const diff = HunksSaid.parse(
        JSON.parse((await read('s5', 'hunks', project, path(SIDED_PATH))).body ?? '{}'),
      )
      expect(diff.why).toBeNull()
      expect(diff.hunks.flatMap((one) => one.lines).some((one) => one.text === SIDED_SAID)).toBe(
        true,
      )
      expect(diff.withheld).toBeGreaterThanOrEqual(1)
      // Its newest commits, by its name alone, as GIT lists them.
      const commits = CommitsSaid.parse(
        JSON.parse((await read('s6', 'commits', project)).body ?? '{}'),
      )
      expect(commits.why).toBeNull()
      expect(commits.commits.length).toBeGreaterThan(0)
      // A schedule says where it last posted, to a device that said it reads it, and to no other.
      raw.send({ t: 'look', id: 's7', project })
      const looked = await raw.next('looked', (frame) => frame.id === 's7')
      const ran = looked.standing.schedules.find((one) => one.id === SIDED_SCHEDULE)
      expect(ran?.thread?.length ?? 0).toBeGreaterThan(2)
      const older = await socket(await sessionOf(server, device))
      older.raw.send({ t: 'look', id: 's8', project })
      const before = await older.raw.next('looked', (frame) => frame.id === 's8')
      for (const one of before.standing.schedules) expect(one).not.toHaveProperty('thread')
      expect(raw.closed).toBeNull()
    })

    it('colours a file, its diff and a file opened to edit as the TUI does, only for a device that says `spans`', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const { raw, welcome } = await socket(token, { sides: true, spans: true })
      const read = (id: string, name: 'file' | 'hunks' | 'tree', task: string, query: string) => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task, n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (welcome.caps.spans !== true) expect(welcome.why.spans).toBeTruthy()
      if (welcome.caps.spans !== true || !server.siding || welcome.caps.trees !== true) {
        expect(raw.closed).toBeNull()
        return
      }
      const { project } = await server.siding()
      const path = (one: string) => `path=${encodeURIComponent(one)}`
      const keyword = SPAN_KINDS.indexOf('keyword')
      // A file's lines, each with its colours one for one, and `export` a keyword as the TUI paints it.
      const file = FileSaid.parse(
        JSON.parse((await read('c1', 'file', project, path(SIDED_PATH))).body ?? '{}'),
      )
      expect(file.language).toBe('typescript')
      expect(file.spans?.length).toBe(file.lines.length)
      const said = file.lines.indexOf(SIDED_SAID)
      expect(file.spans?.[said]?.slice(0, 3)).toEqual([0, 'export'.length, keyword])
      // Its diff's lines, coloured as the file they are in.
      const diff = HunksSaid.parse(
        JSON.parse((await read('c2', 'hunks', project, path(SIDED_PATH))).body ?? '{}'),
      )
      expect(diff.language).toBe('typescript')
      const line = diff.hunks.flatMap((one) => one.lines).find((one) => one.text === SIDED_SAID)
      expect(line?.spans?.slice(0, 3)).toEqual([0, 'export'.length, keyword])
      // All of a long file, to be edited, a run of whole lines at a time, each run of one writing.
      const source = async (id: string, query: string) => {
        const got = await read(id, 'tree', project, `kind=source&${query}`)
        expect(got.refused, query).toBeNull()
        return TreeSourceSaid.parse(JSON.parse(got.body ?? '{}'))
      }
      const first = await source('c3', path(SIDED_LONG_PATH))
      expect(first.why).toBeNull()
      expect(first.was).toMatch(/^[0-9a-f]{40,64}$/)
      expect(first.from).toBe(0)
      expect(first.next).not.toBeNull()
      expect(first.spans?.length).toBe(first.lines.length)
      expect(first.lines[0]).toBe('export const n0 = 0')
      const next = await source(
        'c4',
        `${path(SIDED_LONG_PATH)}&from=${first.next}&was=${first.was}`,
      )
      expect([next.why, next.from, next.was]).toEqual([null, first.next, first.was])
      expect(next.lines[0]).toBe(`export const n${first.next} = ${first.next}`)
      // A run asked of another writing is `moved`; a file holding a key never leaves whole.
      const moved = await source('c5', `${path(SIDED_LONG_PATH)}&from=0&was=${'0'.repeat(40)}`)
      expect(moved.why).toBeTruthy()
      expect([moved.lines, moved.was]).toEqual([[], ''])
      const kept = await source('c6', path(SIDED_PATH))
      expect(kept.why).toBeTruthy()
      expect(kept.lines).toEqual([])
      expect(JSON.stringify(kept)).not.toContain(HUNKED_KEY)
      // An older device reads the very answers it always did: no colours, no language.
      const older = await socket(token, { sides: true })
      for (const [id, name, query] of [
        ['c7', 'file', path(SIDED_PATH)],
        ['c8', 'hunks', path(SIDED_PATH)],
        ['c9', 'tree', `kind=source&${path(SIDED_LONG_PATH)}`],
      ] as const) {
        older.raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name, task: project, n: null, query },
        })
        const got = await older.raw.next('readed', (frame) => frame.id === id)
        expect(got.refused, query).toBeNull()
        expect(got.body).not.toContain('"spans"')
        expect(got.body).not.toContain('"language"')
      }
      expect(raw.closed).toBeNull()
    })

    it('reads its channels and a channel’s threads, takes the thread verbs, and says why it cannot', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const read = async (id: string, name: 'places' | 'threads' | 'thread', query = '') => {
        raw.send({ t: 'read', id, place: 'here', ask: { name, task: 'here', n: null, query } })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (!server.threading) {
        expect(welcome.caps.threads).not.toBe(true)
        expect(welcome.why.threads).toBeTruthy()
        const refused = await read('t0', 'places')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.threads).toBe(true)
      const { topic } = await server.threading()
      // Channels only: #general the default and first, the person's channel after it, no section.
      const placesRead = await read('t1', 'places')
      expect(placesRead.refused).toBeNull()
      const places = PlacesSaid.parse(JSON.parse(placesRead.body ?? '{}'))
      expect(places.why).toBeNull()
      expect(places.default).toBe('channel:general')
      expect(places.channels[0]?.key).toBe('channel:general')
      const releases = places.channels.find((one) => one.name === THREADED_CHANNEL)
      expect(releases).toBeDefined()
      expect(JSON.stringify(places)).not.toContain('project:')
      // The channel's threads: the topic started there, homed there.
      const query = `channel=${encodeURIComponent(releases?.key ?? '')}`
      const list = ThreadsSaid.parse(JSON.parse((await read('t2', 'threads', query)).body ?? '{}'))
      expect(list.why).toBeNull()
      const listed = list.threads.find((one) => one.key === topic)
      expect(listed).toMatchObject({ kind: 'topic', home: releases?.key, title: THREADED_TITLE })
      // Its lines, by the thread's key; a key that is none, and a query it does not take, refused.
      const view = ThreadViewSaid.parse(
        JSON.parse(
          (await read('t3', 'thread', `thread=${encodeURIComponent(topic)}`)).body ?? '{}',
        ),
      )
      expect(view.thread?.key).toBe(topic)
      for (const [id, name, bad] of [
        ['t4', 'thread', 'thread=..%2Fetc'],
        ['t5', 'threads', 'channel=project%3Atade'],
        ['t6', 'places', 'q=x'],
      ] as const) {
        const refused = await read(id, name, bad)
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      // A word said on the thread's own conversation is one of its lines.
      raw.send({
        t: 'say',
        id: 'y1',
        conversation: `thread:${topic}`,
        text: 'ship it friday',
        key: key(),
      })
      await raw.next('said', (frame) => frame.id === 'y1')
      const after = ThreadViewSaid.parse(
        JSON.parse(
          (await read('t7', 'thread', `thread=${encodeURIComponent(topic)}`)).body ?? '{}',
        ),
      )
      expect(after.lines.some((line) => line.says === 'ship it friday' && line.by === 'you')).toBe(
        true,
      )
      if (!welcome.caps.acts) return
      const act = async (id: string, verb: string, body: Record<string, unknown>) => {
        raw.send({ t: 'act', id, verb, body: { machine: 'here', key: key(), rev: 0, ...body } })
        return raw.next('acted', (frame) => frame.id === id)
      }
      // Pinned at the rev drawn — after the word, which followed it — and the same press at
      // that rev again is refused as moved, never applied.
      const was = after.thread?.rev ?? ''
      const pinned = await act('a1', 'thread', { change: 'pin', thread: topic, was })
      expect(pinned.outcome?.did).toBe(true)
      const stale = await act('a2', 'thread', { change: 'unpin', thread: topic, was })
      expect(stale.outcome?.did ?? false).toBe(false)
      const now = PlacesSaid.parse(JSON.parse((await read('t8', 'places')).body ?? '{}'))
      expect(now.pinned.some((one) => one.kind === 'thread' && one.key === topic)).toBe(true)
      // A channel made, and a topic started in it: what New channel and New thread press.
      const made = await act('a3', 'channel', {
        change: 'make',
        channel: '',
        name: 'incidents',
        was: '-',
      })
      expect(made.outcome?.did).toBe(true)
      const started = await act('a4', 'thread', {
        change: 'start',
        thread: '',
        channel: made.outcome?.rev,
        title: 'Checkout 500s',
        was: '-',
      })
      expect(started.outcome?.did).toBe(true)
      expect(started.outcome?.rev).toMatch(/^topic:/)
      // #general is renamed, never archived.
      const general = now.channels.find((one) => one.key === 'channel:general')
      const kept = await act('a5', 'channel', {
        change: 'archive',
        channel: 'channel:general',
        was: general?.rev ?? '',
      })
      expect(kept.outcome?.did ?? false).toBe(false)
      // A body it does not read is refused, never half done.
      const malformed = await act('a6', 'thread', { change: 'say', thread: topic, was })
      expect(malformed.outcome).toBeNull()
      expect(malformed.refused).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('carries out a thread’s own command said on it, or says why it keeps them as words (threadCommands)', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token, { streams: true, says: true, acts: true })
      if (!server.threading || welcome.caps.threadCommands !== true) {
        expect(welcome.caps.threadCommands).not.toBe(true)
        expect(welcome.why.threadCommands).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      const { topic } = await server.threading()
      const read = async (id: string) => {
        const ask = { name: 'places', task: 'here', n: null, query: '' }
        raw.send({ t: 'read', id, place: 'here', ask })
        return PlacesSaid.parse(
          JSON.parse((await raw.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      const pinned = (places: PlacesSaid) =>
        places.pinned.some((one) => one.kind === 'thread' && one.key === topic)
      expect(pinned(await read('c1'))).toBe(false)
      // `/pin` said on the thread pins it, as the window's line does: an act, kept in the thread.
      // What a say came to: `said`, or `refused` with why.
      const answer = async (id: string) => {
        const at = await raw.heard(
          (frame) => (frame.t === 'said' || frame.t === 'refused') && frame.id === id,
          `an answer to ${id}`,
        )
        return raw.frames.splice(at, 1)[0] as ServerFrame
      }
      const key = 'threadcmd0001'
      raw.send({ t: 'say', id: 'c2', conversation: `thread:${topic}`, text: '/pin', key })
      expect((await answer('c2')).t).toBe('said')
      expect(pinned(await read('c3'))).toBe(true)
      // Said again with the same key, it is one act: still pinned, never unpinned by a retry.
      raw.send({ t: 'say', id: 'c4', conversation: `thread:${topic}`, text: '/pin', key })
      await answer('c4')
      expect(pinned(await read('c5'))).toBe(true)
      // One that needs more says how it goes, and does nothing.
      const move = { conversation: `thread:${topic}`, text: '/move', key: 'threadcmd0002' }
      raw.send({ t: 'say', id: 'c6', ...move })
      expect((await answer('c6')).t).toBe('refused')
      expect(raw.closed).toBeNull()
    })

    it('says whose a channel is only to a device whose hello reads it, or says why it has none (threadOwners)', async () => {
      if (!server.threading) return
      await server.threading()
      const token = await sessionOf(server, await linkDevice(server))
      const places = async (caps: Record<string, boolean>) => {
        const { raw, welcome } = await socket(token, { streams: true, acts: true, ...caps })
        const ask = { name: 'places', task: 'here', n: null, query: '' }
        raw.send({ t: 'read', id: 'w1', place: 'here', ask })
        const { body } = await raw.next('readed', (frame) => frame.id === 'w1')
        return { welcome, said: PlacesSaid.parse(JSON.parse(body ?? '{}')) }
      }
      const newer = await places({ threadModels: true, threadOwners: true })
      if (newer.welcome.caps.threadOwners !== true)
        expect(newer.welcome.why.threadOwners).toBeTruthy()
      // Every channel says its owner, or none does: one with one orchestrator has nobody to name.
      const named = newer.said.channels.filter((one) => one.owner !== undefined)
      expect(named).toHaveLength(newer.said.owners === undefined ? 0 : newer.said.channels.length)
      const older = await places({ threadModels: true })
      expect(older.said).not.toHaveProperty('owners')
      for (const one of older.said.channels) expect(one).not.toHaveProperty('owner')
    })

    it('says threads’ second shape only to a device whose hello reads it: models, sort keys, search and recent (threadModels)', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const ask = (name: string, query: string) => ({ name, task: 'here', n: null, query })
      const read = async (raw: Raw, id: string, name: string, query = '') => {
        raw.send({ t: 'read', id, place: 'here', ask: ask(name, query) })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const newer = await socket(token, {
        streams: true,
        says: true,
        acts: true,
        threadModels: true,
      })
      if (!server.threading) return
      if (newer.welcome.caps.threadModels !== true) {
        // One that says none says why, and refuses search and recent in words.
        expect(newer.welcome.why.threadModels).toBeTruthy()
        const refused = await read(newer.raw, 'm0', 'recent threads')
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        return
      }
      const { topic } = await server.threading()
      const places = PlacesSaid.parse(
        JSON.parse((await read(newer.raw, 'm1', 'places')).body ?? '{}'),
      )
      const channel = places.channels.find((one) => one.name === THREADED_CHANNEL)
      // What a model chip offers, and what every thread runs on where nothing says.
      expect(places.models?.length).toBeGreaterThan(0)
      expect(places.model?.label).toBeTruthy()
      expect(channel?.model?.label).toBeTruthy()
      const query = `channel=${encodeURIComponent(channel?.key ?? '')}`
      const list = ThreadsSaid.parse(
        JSON.parse((await read(newer.raw, 'm2', 'threads', query)).body ?? '{}'),
      )
      const one = list.threads.find((each) => each.key === topic)
      expect(one?.model?.label).toBeTruthy()
      expect(one?.model?.pending).toBe(false)
      expect(one?.messages).toBeGreaterThanOrEqual(0)
      expect(one?.titled).toBeTruthy()
      expect(one?.sort?.title).toBe(THREADED_TITLE.toLowerCase())
      expect(one?.sort?.active).toBeTruthy()
      expect(one?.sort?.created).toBeTruthy()
      if (one?.last) expect(one.last.who).toBeTruthy()
      // An older device reads the very same thread in today's shape.
      const older = await socket(token, { streams: true, says: true, acts: true })
      const old = ThreadsSaid.parse(
        JSON.parse((await read(older.raw, 'o1', 'threads', query)).body ?? '{}'),
      )
      const was = old.threads.find((each) => each.key === topic)
      expect(was).toBeDefined()
      for (const field of ['model', 'messages', 'sort', 'titled', 'automations'])
        expect(was).not.toHaveProperty(field)
      expect(old).not.toHaveProperty('archived')
      expect(was?.last ?? {}).not.toHaveProperty('who')
      const oldPlaces = PlacesSaid.parse(
        JSON.parse((await read(older.raw, 'o2', 'places')).body ?? '{}'),
      )
      expect(oldPlaces).not.toHaveProperty('models')
      const refused = await read(older.raw, 'o3', 'thread search', 'q=release')
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      // Said in it, then found by what was said and by its title, in every channel and in one.
      newer.raw.send({
        t: 'say',
        id: 'y1',
        conversation: `thread:${topic}`,
        text: 'the flaky checkout test again',
        key: key(),
      })
      await newer.raw.next('said', (frame) => frame.id === 'y1')
      const search = async (id: string, q: string, within?: string) =>
        ThreadSearchSaid.parse(
          JSON.parse(
            (
              await read(
                newer.raw,
                id,
                'thread search',
                `q=${encodeURIComponent(q)}${within ? `&channel=${encodeURIComponent(within)}` : ''}`,
              )
            ).body ?? '{}',
          ),
        )
      const found = await search('s1', 'flaky checkout')
      const hit = found.hits.find((each) => each.thread === topic && each.in === 'line')
      expect(hit).toBeDefined()
      expect(hit?.snippet.slice(hit.span.from, hit.span.from + hit.span.length).toLowerCase()).toBe(
        'flaky',
      )
      const titled = await search('s2', THREADED_TITLE.split(' ')[0] ?? '', channel?.key)
      expect(titled.hits.some((each) => each.thread === topic && each.in === 'title')).toBe(true)
      expect(
        (await search('s3', 'flaky', 'channel:general')).hits.some((each) => each.thread === topic),
      ).toBe(false)
      for (const bad of ['', 'q=x&path=/etc', 'channel=channel%3Ageneral']) {
        const got = await read(newer.raw, `s4${bad}`.slice(0, 32), 'thread search', bad)
        expect(got.body).toBeNull()
      }
      // The threads the person was last active in: this one, which they just wrote in.
      const recent = RecentThreadsSaid.parse(
        JSON.parse((await read(newer.raw, 'r1', 'recent threads')).body ?? '{}'),
      )
      expect(recent.threads[0]?.thread.key).toBe(topic)
      expect(recent.threads[0]?.how).toBe('wrote')
      // Its model told: what its next turn starts on, from the thread itself.
      const now = ThreadViewSaid.parse(
        JSON.parse(
          (await read(newer.raw, 'v1', 'thread', `thread=${encodeURIComponent(topic)}`)).body ??
            '{}',
        ),
      )
      newer.raw.send({
        t: 'act',
        id: 'g1',
        verb: 'thread',
        body: {
          machine: 'here',
          key: key(),
          rev: 0,
          change: 'model',
          thread: topic,
          was: now.thread?.rev,
          model: 'small',
        },
      })
      expect((await newer.raw.next('acted', (frame) => frame.id === 'g1')).outcome?.did).toBe(true)
      const told = ThreadViewSaid.parse(
        JSON.parse(
          (await read(newer.raw, 'v2', 'thread', `thread=${encodeURIComponent(topic)}`)).body ??
            '{}',
        ),
      )
      expect(told.thread?.model).toMatchObject({ asked: 'small', from: 'thread' })
      // Started with its own agent and its first words as its title, in one act.
      newer.raw.send({
        t: 'act',
        id: 'g2',
        verb: 'thread',
        body: {
          machine: 'here',
          key: key(),
          rev: 0,
          change: 'start',
          thread: '',
          channel: channel?.key,
          text: 'why is the fan so loud on this laptop today',
          ...(newer.welcome.caps.channelStream === true ? { to: ['here/new'] } : {}),
          was: '-',
        },
      })
      const started = await newer.raw.next('acted', (frame) => frame.id === 'g2')
      expect(started.outcome?.did).toBe(true)
      const fresh = ThreadViewSaid.parse(
        JSON.parse(
          (
            await read(
              newer.raw,
              'v3',
              'thread',
              `thread=${encodeURIComponent(started.outcome?.rev ?? '')}`,
            )
          ).body ?? '{}',
        ),
      )
      expect(fresh.thread?.title.length).toBeLessThanOrEqual(41)
      expect(fresh.thread?.title.startsWith('why is the fan')).toBe(true)
      expect(fresh.thread?.agent?.state).toBe('running')
      expect(fresh.lines.some((line) => line.says.startsWith('why is the fan'))).toBe(true)
      expect(newer.raw.closed).toBeNull()
    })

    describe('a channel as its messages (channelStream)', () => {
      const CAPS = {
        streams: true,
        says: true,
        acts: true,
        threadModels: true,
        channelStream: true,
      }
      /** A device in `#THREADED_CHANNEL`, reading and pressing as its page does; null where there is none. */
      const inChannel = async (more: Record<string, boolean> = {}) => {
        const token = await sessionOf(server, await linkDevice(server))
        const { raw, welcome } = await socket(token, { ...CAPS, ...more })
        if (!server.threading || !server.answering || welcome.caps.channelStream !== true) {
          expect(welcome.caps.channelStream).not.toBe(true)
          expect(welcome.why.channelStream).toBeTruthy()
          raw.send({
            t: 'read',
            id: 'n0',
            place: 'here',
            ask: readOf('channel', 'channel=channel%3Ageneral'),
          })
          const refused = await raw.next('readed', (frame) => frame.id === 'n0')
          expect(refused.body).toBeNull()
          expect(refused.refused).toBeTruthy()
          return null
        }
        const { topic } = await server.threading()
        const who = await server.answering()
        let asked = 0
        const read = async (name: string, query: string) => {
          const id = `r${++asked}`
          raw.send({ t: 'read', id, place: 'here', ask: readOf(name, query) })
          const got = await raw.next('readed', (frame) => frame.id === id)
          expect(got.refused).toBeNull()
          return JSON.parse(got.body ?? '{}')
        }
        const places = async () => PlacesSaid.parse(await read('places', ''))
        const channel =
          (await places()).channels.find((one) => one.name === THREADED_CHANNEL)?.key ?? ''
        const stream = async (before?: string) =>
          ChannelSaid.parse(
            await read(
              'channel',
              new URLSearchParams({ channel, ...(before ? { before } : {}) }).toString(),
            ),
          )
        const view = async (thread: string) =>
          ThreadViewSaid.parse(await read('thread', new URLSearchParams({ thread }).toString()))
        const act = async (verb: string, body: Record<string, unknown>) => {
          const id = `a${++asked}`
          raw.send({ t: 'act', id, verb, body: { machine: 'here', key: key(), rev: 0, ...body } })
          return raw.next('acted', (frame) => frame.id === id)
        }
        const start = async (text: string, more: Record<string, unknown> = {}) => {
          const done = await act('thread', {
            change: 'start',
            thread: '',
            channel,
            text,
            was: '-',
            ...more,
          })
          return {
            rev: done.outcome?.rev ?? '',
            did: done.outcome?.did ?? false,
            why: done.outcome?.said ?? done.refused,
          }
        }
        /** `start`, asking the channel's orchestrator. */
        const ask = (text: string) => start(text, { to: ['orch'] })
        const say = async (thread: string, text: string, more: Record<string, unknown> = {}) => {
          const id = `y${++asked}`
          raw.send({ t: 'say', id, conversation: `thread:${thread}`, text, key: key(), ...more })
          const at = await raw.heard(
            (frame) => (frame.t === 'said' || frame.t === 'refused') && frame.id === id,
            `an answer to ${text}`,
          )
          return raw.frames.splice(at, 1)[0] as ServerFrame
        }
        /** The thread once everybody asked in it has answered, or said why not. */
        const answered = async (thread: string) => {
          for (let look = 0; look < 200; look++) {
            const now = await view(thread)
            const waits = now.asks?.filter((one) => one.failed === undefined) ?? []
            if (waits.length === 0 && now.lines.length > 1) return now
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
          throw new Error(`nobody answered in ${thread}`)
        }
        return {
          raw,
          token,
          topic,
          who,
          channel,
          read,
          places,
          stream,
          view,
          act,
          start,
          ask,
          say,
          answered,
        }
      }
      const readOf = (name: string, query: string) => ({ name, task: 'here', n: null, query })

      it('is said to no device whose hello does not read it, and its other reads still parse', async () => {
        const on = await inChannel()
        if (on === null) return
        await on.answered((await on.ask('anybody there?')).rev)
        const { raw } = await socket(on.token, { streams: true, says: true, threadModels: true })
        const read = async (id: string, name: string, query: string) => {
          raw.send({ t: 'read', id, place: 'here', ask: readOf(name, query) })
          return raw.next('readed', (frame) => frame.id === id)
        }
        for (const name of ['channel', 'mentions']) {
          const got = await read(name, name, `channel=${encodeURIComponent(on.channel)}`)
          expect(got.body).toBeNull()
          expect(got.refused).toBeTruthy()
        }
        const places = PlacesSaid.parse(JSON.parse((await read('p', 'places', '')).body ?? '{}'))
        for (const one of places.channels)
          for (const field of ['answers', 'unreadFollowed', 'newest'])
            expect(one).not.toHaveProperty(field)
        const query = `thread=${encodeURIComponent(on.topic)}`
        const view = ThreadViewSaid.parse(
          JSON.parse((await read('v', 'thread', query)).body ?? '{}'),
        )
        expect(view.thread).not.toHaveProperty('with')
        expect(view).not.toHaveProperty('asks')
        expect(view).not.toHaveProperty('jobs')
        for (const line of view.lines)
          for (const field of ['from', 'who', 'to', 'answers', 'job'])
            expect(line).not.toHaveProperty(field)
      })

      it('says what is new, across channels and in a thread, and reads it by the line it was told', async () => {
        const on = await inChannel({ catchUp: true })
        if (on === null) return
        const unread = async () => UnreadThreadsSaid.parse(await on.read('unread threads', ''))
        const { rev: thread } = await on.ask('what is new?')
        const view = await on.answered(thread)
        expect(view.lines.filter((line) => line.firstNew)).toHaveLength(1)
        expect(view.thread?.newReplies).toBe(1)
        const row = (await unread()).threads.find((one) => one.thread.key === thread)
        expect(row).toMatchObject({ channel: { key: on.channel }, thread: { newReplies: 1 } })
        expect((await unread()).catchUp.map((one) => one.thread)).toContain(thread)
        expect((await on.places()).unreadThreads?.followed).toBeGreaterThan(0)
        const root = (await on.stream()).roots.find((one) => one.thread === thread)
        expect(root?.newReplies).toBe(1)
        const card = async () =>
          CatchUpSaid.parse(await on.read('catch up', new URLSearchParams({ thread }).toString()))
        const first = await card()
        expect(first.lines.at(-1)?.says).toBe('heard: what is new?')
        // Looking at it reads nothing.
        expect((await card()).upTo).toBe(first.upTo)
        const press = async (body: Record<string, unknown>) =>
          (await on.act('catchup', { was: '-', ...body })).outcome
        // Another answer comes meanwhile: reading the card never reads it.
        await on.say(thread, 'and now?', { to: ['orch'] })
        await on.answered(thread)
        await press({ change: 'read', thread, line: first.upTo })
        const second = await card()
        expect(second.lines.map((line) => line.says)).toContain('heard: and now?')
        expect(second.lines.map((line) => line.says)).not.toContain('heard: what is new?')
        const read = await press({ change: 'read', thread, line: second.upTo })
        expect(read).toMatchObject({ did: true, said: 'Marked as read' })
        expect(await card()).toMatchObject({ thread: null, lines: [], upTo: null })
        expect((await on.view(thread)).unseen).toBeUndefined()
        // Undo: kept unread from where the card began.
        expect((await press({ change: 'keep', thread, line: second.from }))?.did).toBe(true)
        expect((await card()).from).toBe(second.from)
        // Every one, to the newest line the list was told, and taken back by its id.
        const id = `all-${key()}`.slice(0, 40)
        const all = await press({ change: 'all', line: (await unread()).upTo, id })
        expect(all).toMatchObject({ did: true, said: 'Marked all as read' })
        expect(await unread()).toMatchObject({ followed: 0, unread: 0, catchUp: [] })
        expect(await on.places()).not.toHaveProperty('unreadThreads')
        expect((await press({ change: 'undo', id }))?.said).toBe('Undone')
        expect((await card()).from).toBe(second.from)
      })

      it('says what is new to no device whose hello does not read it (catchUp)', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('anything?')
        const said = JSON.stringify([
          await on.answered(thread),
          await on.places(),
          await on.stream(),
        ])
        expect(said).not.toMatch(/"(newReplies|firstNew|unseen|unreadThreads|automation)"/)
        on.raw.send({ t: 'read', id: 'u0', place: 'here', ask: readOf('unread threads', '') })
        const refused = await on.raw.next('readed', (frame) => frame.id === 'u0')
        expect(refused).toMatchObject({ body: null })
        expect(refused.refused).toBeTruthy()
      })

      it('says how its work goes only to a device whose hello reads it (threadUpdates)', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('who is there?')
        await on.answered(thread)
        const marked = async (reads: boolean) => {
          const { raw, welcome } = await socket(on.token, {
            ...CAPS,
            ...(reads ? { threadUpdates: true } : {}),
          })
          raw.send({
            t: 'read',
            id: 'm0',
            place: 'here',
            ask: readOf('thread', `thread=${encodeURIComponent(thread)}`),
          })
          const got = await raw.next('readed', (frame) => frame.id === 'm0')
          const { lines } = ThreadViewSaid.parse(JSON.parse(got.body ?? '{}'))
          return {
            says: welcome.caps.threadUpdates === true,
            why: welcome.why.threadUpdates,
            lines,
          }
        }
        const older = await marked(false)
        for (const line of older.lines)
          for (const field of ['mark', 'milestone', 'url']) expect(line).not.toHaveProperty(field)
        const newer = await marked(true)
        if (newer.says) expect(newer.lines.find((line) => line.to?.length)?.mark).toBe('done')
        else expect(newer.why).toBeTruthy()
      })

      it('shows a message typed there, with its answer only in its thread', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('what is eating my disk?')
        expect(thread).toMatch(/^topic:/)
        const view = await on.answered(thread)
        const { roots } = await on.stream()
        const root = roots.at(-1)
        expect(root).toMatchObject({
          thread,
          says: 'what is eating my disk?',
          replies: 1,
          with: { who: 'orchestrator' },
          state: null,
        })
        expect(root?.faces).toHaveLength(1)
        expect(roots.some((one) => one.says.startsWith('heard: '))).toBe(false)
        const [asked, answer] = view.lines.filter((line) => line.kind === 'said')
        expect(asked?.to).toHaveLength(1)
        expect(answer).toMatchObject({
          says: 'heard: what is eating my disk?',
          from: asked?.to?.[0],
          answers: asked?.seq,
        })
      })

      it('answers two messages sent back to back each in its own thread', async () => {
        const on = await inChannel()
        if (on === null) return
        const [first, second] = await Promise.all([on.ask('the first'), on.ask('the second')])
        for (const [{ rev }, words] of [
          [first, 'the first'],
          [second, 'the second'],
        ] as const) {
          const said = (await on.answered(rev)).lines.filter((line) => line.by === 'orchestrator')
          expect(said.map((line) => line.says)).toEqual([`heard: ${words}`])
        }
      })

      it('files a mentioned agent’s answer in the thread that asked, and asks it nothing after', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('how is it going?')
        await on.answered(thread)
        const name = on.who.agent.slice(on.who.agent.indexOf('/') + 1)
        expect((await on.say(thread, `how far is it, @${name}?`)).t).toBe('said')
        const view = await on.answered(thread)
        const last = view.lines.filter((line) => line.kind === 'said').at(-1)
        expect(last).toMatchObject({ by: 'agent', from: on.who.agent, who: name })
        // Picked by its id rather than typed, it is asked the same.
        await on.say(thread, 'and now?', { to: [on.who.agent] })
        const again = await on.answered(thread)
        expect(again.lines.filter((line) => line.from === on.who.agent)).toHaveLength(2)
        // The agent does not go on answering: the next words that mention nobody ask the orchestrator.
        await on.say(thread, 'thanks')
        const told = await on.answered(thread)
        expect(told.lines.at(-1)).toMatchObject({ says: 'heard: thanks', by: 'orchestrator' })
        expect(told.lines.filter((line) => line.from === on.who.agent)).toHaveLength(2)
        // An older device that sets who answers is told how it is said now, and changes nothing.
        const was = told.thread?.rev
        const done = await on.act('thread', { change: 'with', thread, was, with: on.who.agent })
        expect(done.outcome?.did ?? false).toBe(false)
        expect(done.outcome?.said ?? done.refused).toContain('@')
      })

      it('asks the channel’s orchestrator where a message mentions nobody, in a new thread and a reply', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.start('ask Regal about the price')
        const view = await on.answered(thread)
        expect(view.thread?.with?.who).toBe('orchestrator')
        expect(view.lines[0]?.to).toHaveLength(1)
        // What answered asked nobody: one question, one answer.
        expect(view.lines).toHaveLength(2)
        const answers = async () =>
          (await on.answered(thread)).lines.filter((one) => one.by === 'orchestrator').length
        // An older device says a plain message with an empty `to`: it asks the same.
        await on.say(thread, 'and what of the tax?', { to: [] })
        expect(await answers()).toBe(2)
        // `@tade` and `@orch` are that orchestrator, in any case, and both in one message ask it once.
        await on.say(thread, '@TADE remind me of this')
        expect(await answers()).toBe(3)
        await on.say(thread, '@orch and @tade, and of this')
        expect(await answers()).toBe(4)
        // Meant for somebody nobody here is: refused, never kept as though it were sent.
        expect((await on.say(thread, '@nobody-here look at this')).t).toBe('refused')
      })

      it('refuses an older device’s words that say who answers by anything but a mention', async () => {
        const on = await inChannel()
        if (on === null) return
        expect((await on.start('look into it', { with: 'agent' })).did).toBe(false)
        // Its `nobody` is a plain message, which asks the channel's orchestrator.
        const plain = await on.start('only a note', { with: 'nobody' })
        expect(plain.did).toBe(true)
        expect((await on.answered(plain.rev)).lines.at(-1)?.by).toBe('orchestrator')
      })

      it('lists nobody who may not be asked there, and refuses them where they are sent', async () => {
        const on = await inChannel()
        if (on === null) return
        const query = new URLSearchParams({ channel: on.channel }).toString()
        const { who } = MentionsSaid.parse(await on.read('mentions', query))
        expect(who.find((one) => one.id === on.who.agent)?.why).toBeNull()
        expect(who.some((one) => one.id === on.who.elsewhere)).toBe(false)
        const { rev: thread } = await on.ask('hello')
        await on.answered(thread)
        const lines = (await on.view(thread)).lines.length
        expect((await on.say(thread, 'and you?', { to: [on.who.elsewhere] })).t).toBe('refused')
        expect((await on.say(thread, 'and you?', { to: ['tade/not-here'] })).t).toBe('refused')
        const refused = await on.start('hello there', { to: [on.who.elsewhere] })
        expect(refused.did).toBe(false)
        // Refused, nothing was written.
        expect((await on.view(thread)).lines).toHaveLength(lines)
        const within = MentionsSaid.parse(
          await on.read('mentions', new URLSearchParams({ thread, q: 'tade' }).toString()),
        )
        expect(within.who[0]?.inThread).toBe(true)
      })

      it('asks once where the same words arrive twice', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('hello')
        await on.answered(thread)
        const same = { key: `twice${key()}`.slice(0, 40) }
        await on.say(thread, 'only once', { ...same, to: ['orch'] })
        expect(await on.say(thread, 'only once', { ...same, to: ['orch'] })).toMatchObject({
          t: 'said',
          again: true,
        })
        const said = (await on.answered(thread)).lines.map((line) => line.says)
        expect(said.filter((says) => says === 'heard: only once')).toHaveLength(1)
      })

      it('says a failed answer in its thread, and asks once more on retry', async () => {
        const on = await inChannel()
        if (on === null) return
        on.who.failing(true)
        const { rev: thread } = await on.ask('are we done?')
        const failed = await on.answered(thread)
        expect(failed.asks).toHaveLength(1)
        expect(failed.asks?.[0]?.failed).toBeTruthy()
        expect((await on.stream()).roots.at(-1)?.state?.is).toBe('failed')
        on.who.failing(false)
        const was = failed.thread?.rev
        const line = failed.asks?.[0]?.line
        const again = await on.act('thread', { change: 'retry', thread, was, answers: line })
        expect(again.outcome?.did).toBe(true)
        const view = await on.answered(thread)
        expect(view.asks).toEqual([])
        expect(view.lines.filter((one) => one.says === 'heard: are we done?')).toHaveLength(1)
        expect(view.lines.filter((one) => one.says === 'are we done?')).toHaveLength(1)
      })

      it('pages back without repeating or skipping a message', async () => {
        const on = await inChannel()
        if (on === null) return
        for (let i = 0; i < 53; i++) await on.start(`note ${i}`, { with: 'nobody' })
        const newest = await on.stream()
        expect(newest.roots.length).toBeLessThanOrEqual(CHANNEL_PAGE)
        await on.start('said meanwhile', { with: 'nobody' })
        const said = [...newest.roots]
        let { before, left } = newest
        while (before !== null) {
          expect(left).toBeGreaterThan(0)
          const page = await on.stream(before)
          said.unshift(...page.roots)
          before = page.before
          left = page.left
        }
        expect(left).toBe(0)
        const notes = said.map((one) => one.says).filter((says) => says.startsWith('note '))
        expect(notes).toEqual(Array.from({ length: 53 }, (_, i) => `note ${i}`))
        expect(new Set(said.map((one) => one.thread)).size).toBe(said.length)
      })

      it('follows a thread started from a device, and holds an unfollow after writing in it', async () => {
        const on = await inChannel()
        if (on === null) return
        const { rev: thread } = await on.ask('tell me when it is done')
        const view = await on.answered(thread)
        expect(view.thread?.followed).toBe(true)
        const channel = (await on.places()).channels.find((one) => one.key === on.channel)
        expect(channel?.unreadFollowed).toBeGreaterThan(0)
        expect(channel?.newest?.says).toBe('heard: tell me when it is done')
        await on.act('thread', { change: 'unfollow', thread, was: view.thread?.rev })
        await on.say(thread, 'one more thing', { to: ['orch'] })
        expect((await on.answered(thread)).thread?.followed).toBe(false)
      })

      it('says its orchestrator answers in a channel, and takes no setting for it', async () => {
        const on = await inChannel()
        if (on === null) return
        const now = async () => (await on.places()).channels.find((one) => one.key === on.channel)
        const before = await now()
        expect(before?.answers).toMatchObject({ who: 'orchestrator', from: 'default' })
        const set = { channel: on.channel, answers: 'nobody' }
        const done = await on.act('channelanswers', { ...set, was: before?.rev })
        expect(done.outcome?.did ?? false).toBe(false)
        expect((await now())?.answers).toMatchObject({ who: 'orchestrator', from: 'default' })
      })
    })

    it('archives a quiet thread by itself, finds it still, and brings it back with a new line', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token, {
        streams: true,
        says: true,
        threadModels: true,
      })
      if (!server.threading || !server.quieting || welcome.caps.threadModels !== true) return
      const { topic } = await server.threading()
      const view = async (id: string) => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: {
            name: 'thread',
            task: 'here',
            n: null,
            query: `thread=${encodeURIComponent(topic)}`,
          },
        })
        return ThreadViewSaid.parse(
          JSON.parse((await raw.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      await server.quieting(topic)
      const quiet = await view('q1')
      expect(quiet.thread?.state).toBe('archived')
      expect(quiet.thread?.autoArchived).toBe(true)
      // Out of its channel's list, and in its Archived section.
      const home = quiet.thread?.home ?? ''
      raw.send({
        t: 'read',
        id: 'q5',
        place: 'here',
        ask: {
          name: 'threads',
          task: 'here',
          n: null,
          query: `channel=${encodeURIComponent(home)}`,
        },
      })
      const listed = ThreadsSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 'q5')).body ?? '{}'),
      )
      expect(listed.threads.some((one) => one.key === topic)).toBe(false)
      expect(listed.archived?.some((one) => one.key === topic)).toBe(true)
      // Archived is not gone: search finds it.
      raw.send({
        t: 'read',
        id: 'q2',
        place: 'here',
        ask: {
          name: 'thread search',
          task: 'here',
          n: null,
          query: `q=${encodeURIComponent(THREADED_TITLE)}`,
        },
      })
      const found = ThreadSearchSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 'q2')).body ?? '{}'),
      )
      expect(found.hits.find((one) => one.thread === topic)?.archived).toBe(true)
      // Any new line brings it back.
      raw.send({
        t: 'say',
        id: 'q3',
        conversation: `thread:${topic}`,
        text: 'still on this',
        key: key(),
      })
      await raw.next('said', (frame) => frame.id === 'q3')
      const back = await view('q4')
      expect(back.thread?.state).not.toBe('archived')
      expect(back.thread).not.toHaveProperty('autoArchived')
    })

    it('says what a topic’s agent knows and its state word, takes a bell’s notify, and starts it fresh told the thread (threadModels)', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token, {
        streams: true,
        says: true,
        acts: true,
        threadModels: true,
      })
      if (!server.threading || welcome.caps.threadModels !== true || !welcome.caps.acts) return
      const { topic } = await server.threading()
      const view = async (on: Raw, id: string) => {
        on.send({
          t: 'read',
          id,
          place: 'here',
          ask: {
            name: 'thread',
            task: 'here',
            n: null,
            query: `thread=${encodeURIComponent(topic)}`,
          },
        })
        return ThreadViewSaid.parse(
          JSON.parse((await on.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      const act = async (id: string, verb: string, body: Record<string, unknown>) => {
        raw.send({
          t: 'act',
          id,
          verb,
          body: { machine: 'here', key: key(), rev: 0, thread: topic, ...body },
        })
        return raw.next('acted', (frame) => frame.id === id)
      }
      // What it knows: a topic's, with no agent yet, so nothing kept and fresh not offered.
      const first = await view(raw, 'k1')
      expect(first.knows).toBeDefined()
      expect(first.knows?.conversation).toBeNull()
      expect(first.knows?.fresh).toBeTruthy()
      expect(first.thread).not.toHaveProperty('doing')
      // The bell: only when it asks, then off (a mute), then every reply (unmuted, followed).
      const asks = await act('n1', 'thread', {
        change: 'notify',
        notify: 'asks',
        was: first.thread?.rev,
      })
      expect(asks.outcome?.did).toBe(true)
      const quiet = await view(raw, 'k2')
      expect(quiet.thread?.notify).toBe('asks')
      expect(quiet.thread?.rev).not.toBe(first.thread?.rev)
      const again = await act('n2', 'thread', {
        change: 'notify',
        notify: 'asks',
        was: quiet.thread?.rev,
      })
      expect(again.outcome?.did).toBe(false)
      const off = await act('n3', 'thread', {
        change: 'notify',
        notify: 'none',
        was: quiet.thread?.rev,
      })
      expect(off.outcome?.did).toBe(true)
      const muted = await view(raw, 'k3')
      expect(muted.thread).toMatchObject({ muted: true, notify: 'none' })
      const all = await act('n4', 'thread', {
        change: 'notify',
        notify: 'all',
        was: muted.thread?.rev,
      })
      expect(all.outcome?.did).toBe(true)
      expect((await view(raw, 'k4')).thread).toMatchObject({ muted: false, notify: 'all' })
      // A notify change with no answer, or one on another change, is malformed.
      const unmuted = await view(raw, 'k4b')
      const bare = await act('n5', 'thread', { change: 'notify', was: unmuted.thread?.rev })
      expect(bare.outcome).toBeNull()
      const stray = await act('n6', 'thread', {
        change: 'pin',
        notify: 'all',
        was: unmuted.thread?.rev,
      })
      expect(stray.outcome).toBeNull()
      // Its agent started: kept by its harness, and its state word said while it runs.
      const before = await view(raw, 'k5')
      const started = await act('f1', 'threadagent', { change: 'start', was: before.thread?.rev })
      expect(started.outcome?.did).toBe(true)
      const running = await view(raw, 'k6')
      expect(running.knows?.conversation).toMatchObject({ kept: true, told: false })
      expect(running.knows?.fresh).toBeNull()
      expect(running.thread?.doing).toBeTruthy()
      // Started fresh: a new conversation told only the thread, the thread's words kept.
      const fresh = await act('f2', 'threadagent', { change: 'fresh', was: running.thread?.rev })
      expect(fresh.outcome?.did).toBe(true)
      const after = await view(raw, 'k7')
      expect(after.thread?.agent?.state).toBe('running')
      expect(after.knows?.conversation).toMatchObject({ told: true })
      expect(after.lines.length).toBeGreaterThanOrEqual(running.lines.length)
      // An older device is told none of it.
      const older = await socket(token, { streams: true, says: true, acts: true })
      const old = await view(older.raw, 'k8')
      expect(old).not.toHaveProperty('knows')
      expect(old.thread).not.toHaveProperty('doing')
      expect(old.thread).not.toHaveProperty('notify')
      expect(raw.closed).toBeNull()
    })

    it('says how long a wait on CI was on the line that settles it, only to a device whose hello reads threads’ second shape (threadModels)', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const newer = await socket(token, { streams: true, threadModels: true })
      if (!server.threading || !server.threadWaiting || newer.welcome.caps.threadModels !== true)
        return
      const { topic } = await server.threading()
      await server.threadWaiting(topic)
      const view = async (on: Raw, id: string) => {
        on.send({
          t: 'read',
          id,
          place: 'here',
          ask: {
            name: 'thread',
            task: 'here',
            n: null,
            query: `thread=${encodeURIComponent(topic)}`,
          },
        })
        return ThreadViewSaid.parse(
          JSON.parse((await on.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      const settled = (await view(newer.raw, 'w1')).lines.find((one) => one.waited !== undefined)
      expect(settled?.kind).toBe('notice')
      expect(settled?.waited).toBeGreaterThanOrEqual(0)
      // An older device reads the same line without a field it does not know.
      const older = await socket(token, { streams: true })
      const lines = (await view(older.raw, 'w2')).lines
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.some((one) => one.waited !== undefined)).toBe(false)
    })

    it('names a thread line’s picture only to a device whose hello reads it, and reads it as a conversation’s', async () => {
      const token = await sessionOf(server, await linkDevice(server))
      const { raw, welcome } = await socket(token, { streams: true, attachments: true })
      if (!server.threading || !server.threadPicturing || welcome.caps.attachments !== true) return
      const { topic } = await server.threading()
      await server.threadPicturing(topic)
      const view = async (on: Raw, id: string) => {
        on.send({
          t: 'read',
          id,
          place: 'here',
          ask: {
            name: 'thread',
            task: 'here',
            n: null,
            query: `thread=${encodeURIComponent(topic)}`,
          },
        })
        return ThreadViewSaid.parse(
          JSON.parse((await on.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      const line = (await view(raw, 'p1')).lines.find((one) => one.files !== undefined)
      expect(line?.files?.[0]).toMatchObject({
        id: THREAD_FILE_ID,
        name: ATTACHED.name,
        picture: true,
      })
      raw.send({
        t: 'read',
        id: 'p2',
        place: 'here',
        ask: {
          name: 'attachment',
          task: 'here',
          n: null,
          query: `id=${THREAD_FILE_ID}&size=thumb`,
        },
      })
      const small = AttachmentSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 'p2')).body ?? '{}'),
      )
      expect(small.why).toBeNull()
      expect(small.bytes).toBeLessThanOrEqual(THUMB_BYTES)
      const older = await socket(token, { streams: true })
      for (const one of (await view(older.raw, 'p3')).lines) expect(one).not.toHaveProperty('files')
    })

    it('keeps the name and kind of a file said in a thread, and hands its own bytes back', async () => {
      const token = await sessionOf(server, await linkDevice(server, 'phone'))
      const { raw, welcome } = await socket(token, {
        streams: true,
        says: true,
        acts: true,
        attachments: true,
        hands: true,
      })
      const { caps } = welcome
      if (!server.threading || !caps.hands || !caps.attachments || !caps.acts) return
      const { topic } = await server.threading()
      let asked = 0
      const hand = async (name: string, bytes: Buffer) => {
        const given = key()
        for (let from = 0; ; from += HAND_PIECE) {
          const id = `hf${++asked}`
          const last = from + HAND_PIECE >= bytes.length
          const data = bytes.subarray(from, from + HAND_PIECE).toString('base64')
          raw.send({ t: 'hand', id, key: given, name, from, data, last })
          const got = await raw.next('handed', (frame) => frame.id === id)
          if (last) return got.file ?? ''
        }
      }
      const read = async (name: ReadName, query: Record<string, string>) => {
        const id = `hr${++asked}`
        const ask = { name, task: 'here', n: null, query: new URLSearchParams(query).toString() }
        raw.send({ t: 'read', id, place: 'here', ask })
        const got = await raw.next('readed', (frame) => frame.id === id)
        expect(got.refused, name).toBeNull()
        return JSON.parse(got.body ?? '{}')
      }
      const filesIn = async (thread: string) =>
        ThreadViewSaid.parse(await read('thread', { thread })).lines.find(
          (line) => line.files !== undefined,
        )?.files
      const attachment = async (id: string, size: 'thumb' | 'whole', from = 0) =>
        AttachmentSaid.parse(
          await read('attachment', { id, size, ...(from ? { from: `${from}` } : {}) }),
        )

      // Longer than one answer carries, so its parts have to join.
      const bytes = Buffer.from(Array.from({ length: ATTACHMENT_PIECE + 100 }, (_, n) => n % 251))
      const plan = { id: await hand('plan for friday.pdf', bytes), name: 'plan for friday.pdf' }
      const notes = { id: await hand('notes.txt', bytes), name: 'notes.txt' }
      const shot = {
        id: await hand(ATTACHED.name, Buffer.from(attachedPicture())),
        name: ATTACHED.name,
      }
      // The same bytes under another name are another file.
      expect(notes.id).not.toBe(plan.id)
      // Handed over and never said, it is nobody's to read.
      expect((await attachment(plan.id, 'whole')).why).toBe('gone')

      raw.send({
        t: 'say',
        id: 'hs',
        conversation: `thread:${topic}`,
        text: 'the plan and a picture of it',
        key: key(),
        files: [plan.id, shot.id],
      })
      await raw.next('said', (frame) => frame.id === 'hs')
      expect(await filesIn(topic)).toEqual([
        { ...plan, picture: false },
        { ...shot, picture: true },
      ])

      const first = await attachment(plan.id, 'whole')
      expect(first).toMatchObject({
        type: 'application/octet-stream',
        bytes: bytes.length,
        why: null,
      })
      const rest = await attachment(plan.id, 'whole', ATTACHMENT_PIECE)
      const joined = Buffer.concat([first, rest].map((one) => Buffer.from(one.data, 'base64')))
      expect(joined.equals(bytes)).toBe(true)
      // What is no picture has no small one; a picture is sent as what it is.
      expect(await attachment(plan.id, 'thumb')).toMatchObject({ type: null, why: 'gone' })
      expect(await attachment(shot.id, 'whole')).toMatchObject({ type: 'image/png', why: null })

      // A thread begun with them names them the same way.
      const places = PlacesSaid.parse(await read('places', {}))
      const channel = places.channels.find((one) => one.name === THREADED_CHANNEL)?.key
      const start = async (files: string[]) => {
        const id = `ha${++asked}`
        const body = {
          machine: 'here',
          key: key(),
          rev: 0,
          change: 'start',
          thread: '',
          channel,
          text: 'what do these say',
          files,
          was: '-',
        }
        raw.send({ t: 'act', id, verb: 'thread', body })
        return (await raw.next('acted', (frame) => frame.id === id)).outcome
      }
      const begun = await start([notes.id, shot.id])
      expect(begun?.did).toBe(true)
      expect(await filesIn(begun?.rev ?? '')).toEqual([
        { ...notes, picture: false },
        { ...shot, picture: true },
      ])
      expect((await attachment(notes.id, 'whole')).bytes).toBe(bytes.length)
      // One naming a file that is not here starts nothing.
      const none = await start(['0123456789abcdef01234567'])
      expect(none?.did ?? false).toBe(false)
      expect(raw.closed).toBeNull()
    })

    it('starts a topic’s own agent and stops it, at the rev drawn (THREADS-FLOW.md §7.3)', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!server.threading || !welcome.caps.acts) return
      const { topic } = await server.threading()
      const view = async (id: string) => {
        raw.send({
          t: 'read',
          id,
          place: 'here',
          ask: {
            name: 'thread',
            task: 'here',
            n: null,
            query: `thread=${encodeURIComponent(topic)}`,
          },
        })
        return ThreadViewSaid.parse(
          JSON.parse((await raw.next('readed', (frame) => frame.id === id)).body ?? '{}'),
        )
      }
      const act = async (id: string, body: Record<string, unknown>) => {
        raw.send({
          t: 'act',
          id,
          verb: 'threadagent',
          body: { machine: 'here', key: key(), rev: 0, thread: topic, ...body },
        })
        return raw.next('acted', (frame) => frame.id === id)
      }
      const before = await view('v1')
      expect(before.thread?.agent).toBeUndefined()
      const started = await act('g1', { change: 'start', was: before.thread?.rev, said: 'look' })
      expect(started.outcome?.did).toBe(true)
      const running = await view('v2')
      expect(running.thread?.agent).toMatchObject({ state: 'running' })
      expect(running.thread?.agent?.id).toBe(`here/${topic.slice('topic:'.length)}`)
      expect(running.thread?.state).toBe('working')
      // Started again on the rev before it ran: moved, never a second agent.
      const again = await act('g2', { change: 'start', was: before.thread?.rev })
      expect(again.outcome?.did ?? false).toBe(false)
      const stopped = await act('g3', { change: 'stop', was: running.thread?.rev })
      expect(stopped.outcome?.did).toBe(true)
      expect((await view('v3')).thread?.agent).toMatchObject({ state: 'stopped' })
      // Only a topic has an agent of its own.
      raw.send({
        t: 'act',
        id: 'g4',
        verb: 'threadagent',
        body: {
          machine: 'here',
          key: key(),
          rev: 0,
          thread: 'general:tade',
          change: 'start',
          was: 'x',
        },
      })
      const refused = await raw.next('acted', (frame) => frame.id === 'g4')
      expect(refused.outcome).toBeNull()
      expect(raw.closed).toBeNull()
    })

    it('reads the few settings a device draws, each with its was, and never a key or another path', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const settings = (task = 'here', query = '') => ({
        name: 'settings' as const,
        task,
        n: null,
        query,
      })
      if (!server.setting) {
        expect(welcome.caps.settings).not.toBe(true)
        expect(welcome.why.settings).toBeTruthy()
        raw.send({ t: 'read', id: 's0', place: 'here', ask: settings() })
        const said = await raw.next('readed', (frame) => frame.id === 's0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.settings).toBe(true)
      await server.setting()
      raw.send({ t: 'read', id: 's1', place: 'here', ask: settings() })
      const read = await raw.next('readed', (frame) => frame.id === 's1')
      expect(read.refused).toBeNull()
      const said = SettingsSaid.parse(JSON.parse(read.body ?? '{}'))
      expect(said.why).toBeNull()
      // Both of the list, in its order, and nothing else.
      expect(said.settings.map((one) => one.path)).toEqual([...SETTINGS_READ_PATHS])
      const [details, quiet] = said.settings
      expect(details).toMatchObject({ kind: 'flag', value: 'false' })
      expect(quiet).toMatchObject({ kind: 'hours', value: SETTING_QUIET })
      for (const one of said.settings) expect(one.was.length).toBeGreaterThan(0)
      expect(details?.was).not.toBe(quiet?.was)
      // A key the machine keeps is never said, nor any of it.
      expect(read.body).not.toContain(SETTING_KEY)
      expect(read.body).not.toContain(SETTING_KEY.slice(30, 50))
      expect(read.body).not.toContain('apns')
      // Read again unchanged, each says the same was: a revision, not a nonce.
      raw.send({ t: 'read', id: 's2', place: 'here', ask: settings() })
      const again = SettingsSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 's2')).body ?? '{}'),
      )
      expect(again.settings.map((one) => one.was)).toEqual(said.settings.map((one) => one.was))
      // Anything but the machine and an empty query is refused: never a path asked for by name.
      for (const [id, ask] of [
        ['s3', settings('here', 'path=surfaces.web.apns_key')],
        ['s4', settings('demo/run')],
      ] as const) {
        raw.send({ t: 'read', id, place: 'here', ask })
        const refused = await raw.next('readed', (frame) => frame.id === id)
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(raw.closed).toBeNull()
    })

    it('reads Settings’ accounts and projects with a rev, refuses a stale press, and never says a key', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const card = (name: 'accounts' | 'projects', query = '', task = 'here') => ({
        name,
        task,
        n: null,
        query,
      })
      if (!server.carding) {
        expect(welcome.caps.cards).not.toBe(true)
        expect(welcome.why.cards).toBeTruthy()
        raw.send({ t: 'read', id: 'k0', place: 'here', ask: card('projects') })
        const said = await raw.next('readed', (frame) => frame.id === 'k0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.cards).toBe(true)
      await server.carding()
      raw.send({ t: 'read', id: 'k1', place: 'here', ask: card('accounts') })
      const accounts = await raw.next('readed', (frame) => frame.id === 'k1')
      expect(accounts.refused).toBeNull()
      const read = JSON.parse(accounts.body ?? '{}') as { rev: string; tade: unknown }
      expect(read.rev.length).toBeGreaterThan(0)
      expect(read.tade).toBeTruthy()
      raw.send({ t: 'read', id: 'k2', place: 'here', ask: card('projects') })
      const projects = await raw.next('readed', (frame) => frame.id === 'k2')
      expect(projects.refused).toBeNull()
      const drawn = JSON.parse(projects.body ?? '{}') as {
        rev: string
        projects: { name: string }[]
        groups: unknown[]
        accounts: string[]
      }
      expect(drawn.rev).toBe(read.rev)
      expect(drawn.projects.map((one) => one.name)).toContain(CARDED_PROJECT)
      expect(drawn.accounts).toContain(CARDED_ACCOUNT)
      expect(Array.isArray(drawn.groups)).toBe(true)
      // A key the machine keeps is never said, on either page.
      for (const body of [accounts.body, projects.body]) {
        expect(body).not.toContain(SETTING_KEY)
        expect(body).not.toContain(SETTING_KEY.slice(30, 50))
      }
      // What a link would do is read first, and changes nothing.
      const says = { do: 'says', project: CARDED_PROJECT, account: CARDED_ACCOUNT }
      raw.send({
        t: 'read',
        id: 'k3',
        place: 'here',
        ask: card('projects', `says=${encodeURIComponent(JSON.stringify(says))}`),
      })
      const would = JSON.parse(
        (await raw.next('readed', (frame) => frame.id === 'k3')).body ?? '{}',
      ) as { rev: string; seen?: string }
      expect(would.rev).toBe(drawn.rev)
      expect(typeof would.seen).toBe('string')
      // A press on a screen drawn before they changed is refused, and nothing is done.
      raw.send({
        t: 'act',
        id: 'k4',
        verb: 'projects',
        body: {
          machine: 'here',
          was: 'cstale0000000',
          key: 'cardstale0001',
          rev: 0,
          press: { ...says, do: 'link', seen: would.seen ?? '' },
        },
      })
      const stale = await raw.next('acted', (frame) => frame.id === 'k4')
      expect(stale.outcome?.did ?? false).toBe(false)
      raw.send({ t: 'read', id: 'k5', place: 'here', ask: card('projects') })
      const after = JSON.parse(
        (await raw.next('readed', (frame) => frame.id === 'k5')).body ?? '{}',
      ) as { rev: string }
      expect(after.rev).toBe(drawn.rev)
      // A look is never a verb, a query it does not read is refused, and so is another task.
      raw.send({
        t: 'act',
        id: 'k6',
        verb: 'accounts',
        body: {
          machine: 'here',
          was: drawn.rev,
          key: 'cardlook00001',
          rev: 0,
          press: { do: 'look' },
        },
      })
      expect((await raw.next('acted', (frame) => frame.id === 'k6')).outcome).toBeNull()
      for (const [id, ask] of [
        ['k7', card('accounts', 'path=accounts')],
        ['k8', card('projects', 'says=%7B%7D')],
        ['k9', card('projects', '', 'shop/a')],
      ] as const) {
        raw.send({ t: 'read', id, place: 'here', ask })
        const refused = await raw.next('readed', (frame) => frame.id === id)
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      expect(raw.closed).toBeNull()
    })

    it('changes a link’s model and thinking in two steps where it says linkEdits, and says why where it does not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const projects = (query = '') => ({ name: 'projects' as const, task: 'here', n: null, query })
      if (!server.carding || welcome.caps.linkEdits !== true) {
        // One that cannot change a link says why, though it may show its cards.
        expect(welcome.caps.linkEdits).not.toBe(true)
        expect(welcome.why.linkEdits).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.cards).toBe(true)
      await server.carding()
      const read = async (id: string, query = '') => {
        raw.send({ t: 'read', id, place: 'here', ask: projects(query) })
        return raw.next('readed', (frame) => frame.id === id)
      }
      const shown = JSON.parse((await read('e1')).body ?? '{}') as {
        rev: string
        projects: { name: string; work: { rows: { row: number; account: string | null }[] }[] }[]
      }
      const row = shown.projects
        .find((one) => one.name === CARDED_PROJECT)
        ?.work.flatMap((one) => one.rows)
        .find((one) => one.account === CARDED_ACCOUNT)
      expect(row, `${CARDED_PROJECT} links ${CARDED_ACCOUNT} once \`carding\` ran`).toBeTruthy()
      const change = {
        project: CARDED_PROJECT,
        row: row?.row ?? 1,
        account: CARDED_ACCOUNT,
        thinking: 'low',
      }
      // What it would do is read first, and changes nothing.
      const says = { do: 'says-relink', ...change }
      const would = JSON.parse(
        (await read('e2', `says=${encodeURIComponent(JSON.stringify(says))}`)).body ?? '{}',
      ) as { rev: string; seen?: string }
      expect(would.rev).toBe(shown.rev)
      expect(would.seen ?? '').not.toBe('')
      // Then done while that is still true, at the rev drawn.
      const press = (id: string, was: string, seen: string) => {
        raw.send({
          t: 'act',
          id,
          verb: 'projects',
          body: {
            machine: 'here',
            was,
            key: `relink${id}000`,
            rev: 0,
            press: { do: 'relink', ...change, seen },
          },
        })
        return raw.next('acted', (frame) => frame.id === id)
      }
      const done = await press('e3', shown.rev, would.seen ?? '')
      expect(done.outcome?.did, done.outcome?.said ?? done.refused ?? '').toBe(true)
      const after = JSON.parse((await read('e4')).body ?? '{}') as {
        rev: string
        projects: { name: string; work: { rows: { row: number; thinking: string }[] }[] }[]
      }
      expect(after.rev).not.toBe(shown.rev)
      const changed = after.projects
        .find((one) => one.name === CARDED_PROJECT)
        ?.work.flatMap((one) => one.rows)
        .find((one) => one.row === change.row)
      expect(changed?.thinking).toBe('low')
      // The same press on the screen drawn before is refused, and nothing more changes.
      const stale = await press('e5', shown.rev, would.seen ?? '')
      expect(stale.outcome?.did ?? false).toBe(false)
      expect(JSON.parse((await read('e6')).body ?? '{}').rev).toBe(after.rev)
      // A relink is never a read: what it would do is the only `says=` of one.
      const asRead = { do: 'relink', ...change, seen: 'x' }
      const refused = await read('e7', `says=${encodeURIComponent(JSON.stringify(asRead))}`)
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('reads a group’s own settings and moves a project out through set where it says groupPages, and says why where it does not', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const group = (id: string, query = `id=${id}`) => ({
        name: 'group' as const,
        task: 'here',
        n: null,
        query,
      })
      const read = async (id: string, ask: ReturnType<typeof group>) => {
        raw.send({ t: 'read', id, place: 'here', ask })
        return raw.next('readed', (frame) => frame.id === id)
      }
      if (!server.carding || welcome.caps.groupPages !== true) {
        expect(welcome.caps.groupPages).not.toBe(true)
        expect(welcome.why.groupPages).toBeTruthy()
        const refused = await read('g0', group(CARDED_GROUP))
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      await server.carding()
      const page = async (id: string) =>
        GroupSaid.parse(JSON.parse((await read(id, group(CARDED_GROUP))).body ?? '{}'))
      const shown = await page('g1')
      expect(shown.id).toBe(CARDED_GROUP)
      expect(shown.why).toBeNull()
      // Which projects are in it, a switch each with what moving one would change, and a key never.
      const member = shown.rows.find(
        (one) => one.path === `groups.${CARDED_GROUP}.projects.${CARDED_PROJECT}`,
      )
      expect(member).toMatchObject({ kind: 'flag', value: 'true', section: 'Projects in it' })
      expect(JSON.stringify(shown)).not.toContain(SETTING_KEY.slice(30, 50))
      // The new-group row alone, by an empty id; a query it does not read is refused.
      const fresh = GroupSaid.parse(JSON.parse((await read('g2', group('', 'id='))).body ?? '{}'))
      expect(fresh.rows.map((one) => one.path)).toEqual(['new_group'])
      for (const [id, query] of [
        ['g3', 'id=../x'],
        ['g4', 'name=retail'],
      ] as const) {
        const refused = await read(id, group(CARDED_GROUP, query))
        expect(refused.body).toBeNull()
        expect(refused.refused).toBeTruthy()
      }
      // Taken out through the one path settings are written by, at the was drawn.
      const set = (id: string, was: string) => {
        raw.send({
          t: 'act',
          id,
          verb: 'set',
          body: {
            machine: 'here',
            setting: member?.path ?? '',
            value: 'false',
            was,
            key: `group${id}0000`,
            rev: 0,
          },
        })
        return raw.next('acted', (frame) => frame.id === id)
      }
      expect((await set('g5', member?.was ?? '')).outcome?.did).toBe(true)
      const after = await page('g6')
      const now = after.rows.find((one) => one.path === member?.path)
      expect(now?.value).toBe('')
      // The same press on the old screen is refused, and nothing more changes.
      expect((await set('g7', member?.was ?? '')).outcome?.did ?? false).toBe(false)
      expect(raw.closed).toBeNull()
    })

    it('reads a task’s newest commits, bounded, and says why it cannot', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const commits = (task: string, query = '') => ({
        name: 'commits' as const,
        task,
        n: null,
        query,
      })
      if (!server.committing) {
        expect(welcome.caps.commits).not.toBe(true)
        expect(welcome.why.commits).toBeTruthy()
        raw.send({ t: 'read', id: 'c0', place: 'here', ask: commits('demo/any') })
        const said = await raw.next('readed', (frame) => frame.id === 'c0')
        expect(said.body).toBeNull()
        expect(said.refused).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      expect(welcome.caps.commits).toBe(true)
      const { task, none } = await server.committing()
      raw.send({ t: 'read', id: 'c1', place: 'here', ask: commits(task) })
      const read = await raw.next('readed', (frame) => frame.id === 'c1')
      expect(read.refused).toBeNull()
      const page = CommitsSaid.parse(JSON.parse(read.body ?? '{}'))
      expect(page.why).toBeNull()
      // The newest first, no more than one read carries, and it says there are more.
      expect(page.commits).toHaveLength(COMMITS_READ_MOST)
      expect(page.more).toBe(true)
      expect(page.commits[0]?.subject).toBe(`${COMMIT_SUBJECT_SAID} ${COMMITTED_MOST}`)
      for (const one of page.commits) {
        expect(one.short).toBe(one.sha.slice(0, 7))
        expect(Number.isNaN(Date.parse(one.at))).toBe(false)
      }
      // A task with none says an empty list, which is an answer, never a refusal.
      raw.send({ t: 'read', id: 'c2', place: 'here', ask: commits(none) })
      const empty = CommitsSaid.parse(
        JSON.parse((await raw.next('readed', (frame) => frame.id === 'c2')).body ?? '{}'),
      )
      expect(empty).toMatchObject({ commits: [], more: false })
      // A query it does not take is refused, never read past.
      raw.send({ t: 'read', id: 'c3', place: 'here', ask: commits(task, 'from=10') })
      const refused = await raw.next('readed', (frame) => frame.id === 'c3')
      expect(refused.body).toBeNull()
      expect(refused.refused).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('refuses an approval allowed for the rest of its task in words, and allows nothing by it', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      // No machine keeps a rule for one task: every welcome says so, and the press is not drawn.
      expect(welcome.caps.always).not.toBe(true)
      expect(welcome.why.always).toBeTruthy()
      if (!welcome.caps.acts) return
      const { task, was } = await server.parkable()
      const body = { task, was, key: key(), rev: 0, approval: 'req-1', allow: true, always: 'task' }
      raw.send({ t: 'act', id: 'w1', verb: 'answer', body })
      const acted = await raw.next('acted', (frame) => frame.id === 'w1')
      // Refused, or not done in words: never a yes once in its place.
      expect(acted.outcome?.did ?? false).toBe(false)
      expect(acted.refused ?? acted.outcome?.said).toBeTruthy()
      expect(raw.closed).toBeNull()
    })

    it('runs an act once per key, and refuses a stale `was` by its target', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!welcome.caps.acts) {
        expect(welcome.why.acts).toBeTruthy()
        return
      }
      const { task, was } = await server.parkable()
      const body = { task, was, key: key(), rev: 0, parked: true }
      raw.send({ t: 'act', id: 'a1', verb: 'park', body })
      const acted = await raw.next('acted', (frame) => frame.id === 'a1')
      expect(acted.outcome?.did).toBe(true)
      expect(acted.again).toBe(false)
      raw.send({ t: 'act', id: 'a2', verb: 'park', body })
      expect(await raw.next('acted', (frame) => frame.id === 'a2')).toMatchObject({
        again: true,
        outcome: acted.outcome,
      })
      raw.send({ t: 'act', id: 'a3', verb: 'park', body: { ...body, key: key(), parked: false } })
      const stale = await raw.next('acted', (frame) => frame.id === 'a3')
      expect(stale.outcome?.did).toBe(false)
      raw.send({ t: 'act', id: 'a4', verb: 'park', body: { ...body, key: key(), nonsense: 1 } })
      expect((await raw.next('acted', (frame) => frame.id === 'a4')).refused).toBeTruthy()
    })

    it('runs one act without the socket, for its session alone, once per key', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const { task, was } = await server.parkable()
      const ask = { verb: 'park', body: { task, was, key: key(), rev: 0, parked: true } }
      // No session, or one that is not, acts on nothing.
      expect((await post(server.url, ACT_PATH, ask)).status).toBe(401)
      const forged = { authorization: `Bearer ${'x'.repeat(43)}` }
      expect((await post(server.url, ACT_PATH, ask, forged)).status).toBe(401)
      const bearer = { authorization: `Bearer ${token}` }
      expect((await post(server.url, ACT_PATH, { verb: 'park' }, bearer)).status).toBe(400)
      const first = await post(server.url, ACT_PATH, ask, bearer)
      expect(first.status).toBe(200)
      if (first.json.outcome === null) {
        // A server that does not act says why, as its welcome does.
        expect(first.json.refused).toBeTruthy()
        return
      }
      expect(first.json).toMatchObject({ again: false, refused: null, outcome: { did: true } })
      // The same key again, as a notification's action retried: the first answer.
      const again = await post(server.url, ACT_PATH, ask, bearer)
      expect(again.json).toMatchObject({ again: true, outcome: first.json.outcome })
      // A revoked device's session acts on nothing.
      await server.revoke(device.id)
      const ask2 = { ...ask, body: { ...ask.body, key: key(), parked: false } }
      expect((await post(server.url, ACT_PATH, ask2, bearer)).status).toBe(401)
    })

    it('opens a terminal to watch, and types only into one it took', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!welcome.caps.terminal || server.lane === null) {
        // A server that offers terminals but holds no lane for the suite says nothing against them.
        if (!welcome.caps.terminal) expect(welcome.why.terminal).toBeTruthy()
        raw.send({ t: 'open', id: 't1', lane: 'any/lane', mode: 'watch' })
        await raw.next('refused', (frame) => frame.id === 't1')
        return
      }
      raw.send({ t: 'open', id: 't1', lane: server.lane, mode: 'take' })
      const opened = await raw.next('opened', (frame) => frame.id === 't1')
      raw.sendBytes(new Uint8Array([opened.channel, ...new TextEncoder().encode('ls\r')]))
      const until = Date.now() + TIMEOUT
      while (
        !raw.bytes.some(
          (one) =>
            one[0] === opened.channel && new TextDecoder().decode(one.subarray(1)).includes('ls'),
        )
      )
        if (Date.now() > until) throw new Error('the lane never showed what was typed')
        else await new Promise((resolve) => setTimeout(resolve, 20))
      raw.send({ t: 'open', id: 't2', lane: 'no/such/lane', mode: 'watch' })
      await raw.next('refused', (frame) => frame.id === 't2')
    })

    it('shows its terminals as cleaned rows (`shells`): lists, follows, opens, types, takes an agent’s keyboard and closes, counting keys', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      const shells = server.shells
      if (!welcome.caps.shells || shells === undefined) {
        expect(welcome.why.shells).toBeTruthy()
        raw.send({ t: 'follow', id: 'f0', shell: 'any/lane', since: 0, from: null })
        await raw.next('refused', (frame) => frame.id === 'f0')
        return
      }
      const read = async (name: 'shells' | 'shell lines', query = '') => {
        const id = `r${key().slice(0, 8)}`
        raw.send({ t: 'read', id, place: 'here', ask: { name, task: 'here', n: null, query } })
        const readed = await raw.next('readed', (frame) => frame.id === id)
        expect(readed.refused).toBeNull()
        return JSON.parse(readed.body ?? 'null')
      }
      const act = async (shellAct: Record<string, unknown>) => {
        const id = `a${key().slice(0, 8)}`
        raw.send({ t: 'act', id, verb: 'shell', body: { key: key(), act: shellAct } })
        return raw.next('acted', (frame) => frame.id === id)
      }
      // Listed with how this device is shown them: never `full` off the machine's own door.
      const before = ShellsSaid.parse(await read('shells'))
      expect(before.mode).toBe(shells.terminalHere ? 'full' : 'cleaned')
      expect(before.acts).toBe(true)
      // Opened in a project, as the window's New terminal opens one — or, on a server that opens
      // none from a device, refused in words, and its agent's own lane followed and typed into.
      // Agent rows stay in the read, marked `agent: true`; devices filter their Terminals list.
      const opens = shells.opens !== false
      expect(before.opens).toBe(opens)
      const opening = { do: 'open', project: shells.project, task: '', cols: 60, rows: 12 }
      if (!opens) expect((await act(opening)).refused).toBeTruthy()
      let shell: { id: string; since: number }
      if (opens) {
        const opened = await act(opening)
        expect(opened.refused).toBeNull()
        expect(opened.outcome).toMatchObject({ did: true, said: 'opened' })
        const [id = '', since = ''] = String(opened.outcome?.rev).split('@')
        shell = { id, since: Number(since) }
        const listed = ShellsSaid.parse(await read('shells'))
        expect(listed.shells).toContainEqual(expect.objectContaining({ ...shell, agent: false }))
      } else {
        shell = await shells.agent()
        const listed = ShellsSaid.parse(await read('shells'))
        expect(listed.shells).toContainEqual(expect.objectContaining({ ...shell, agent: true }))
        expect((await act({ do: 'take', ...shell })).outcome?.said).toBe('taken')
      }
      const { id } = shell
      // Followed: a whole look first, then what changed; what was typed comes back, a key never.
      raw.send({ t: 'follow', id: 'f1', shell: id, since: shell.since, from: null })
      const first = await raw.next('shell', (frame) => frame.id === 'f1')
      expect(ShellLook.parse(first.look).reset).toBe(true)
      const typed = await act({
        do: 'type',
        ...shell,
        data: `echo sh""own; echo ${shells.secret.typed}\r`,
        pasted: false,
      })
      expect(typed.outcome).toMatchObject({ did: true, said: 'typed' })
      const seen: string[] = []
      await raw.heard((frame) => {
        if (frame.t === 'shell' && frame.id === 'f1')
          for (const [, text] of frame.look.lines) seen.push(text)
        return seen.some((text) => text.includes('shown'))
      }, 'what was typed, followed')
      expect(JSON.stringify(raw.frames)).not.toContain(shells.secret.never)
      expect(seen.join('\n')).not.toContain(shells.secret.never)
      // Further back, a page at a time.
      const lines = ShellLinesSaid.parse(
        await read('shell lines', `id=${encodeURIComponent(id)}&since=${shell.since}&before=1`),
      )
      expect(lines.why).toBeNull()
      // Resized to the device, renamed, as the window's Rename… — where it opens terminals at all.
      expect((await act({ do: 'resize', ...shell, cols: 70, rows: 20 })).outcome?.said).toBe(
        'resized',
      )
      const renamed = await act({ do: 'rename', ...shell, name: 'deploys' })
      if (opens) expect(renamed.outcome?.said).toBe('renamed')
      else expect(renamed.refused).toBeTruthy()
      if (!opens) expect((await act({ do: 'let go', ...shell })).outcome?.said).toBe('given back')
      // An agent's screen is watched until its keyboard is taken, and the taking is a line of its
      // own — off the machine's door. At it, a device is the window's own keyboard, as the TUI is.
      const agent = await shells.agent()
      const untaken = await act({ do: 'type', ...agent, data: 'x', pasted: false })
      if (shells.terminalHere) expect(untaken.refused).toBeNull()
      else expect(untaken.refused).toBeTruthy()
      expect((await act({ do: 'close', ...agent })).refused).toBeTruthy()
      expect((await act({ do: 'take', ...agent })).outcome?.said).toBe('taken')
      expect(ShellsSaid.parse(await read('shells')).shells).toContainEqual(
        expect.objectContaining({ ...agent, agent: true, taken: true }),
      )
      expect((await act({ do: 'type', ...agent, data: 'ls', pasted: false })).outcome?.said).toBe(
        'typed',
      )
      // Turning acting off lets go of the take, and ends the follow that held it.
      if (shells.acting) {
        raw.send({ t: 'follow', id: 'f2', shell: agent.id, since: agent.since, from: null })
        await raw.next('shell', (frame) => frame.id === 'f2')
        await shells.acting(false)
        const let_ = await raw.next('over', (frame) => frame.id === 'f2')
        expect(let_.why).toBe('let go')
        await shells.acting(true)
      }
      // Closed, and its follow told so — where it opens terminals; an agent is never closed here.
      if (opens) {
        expect((await act({ do: 'close', ...shell })).outcome?.said).toBe('closed')
        expect((await raw.next('over', (frame) => frame.id === 'f1')).why).toBe('gone')
      }
      // Each act a line: a count of keys, never what was typed.
      const tools = (await shells.lines()).map((one) => one.tool)
      for (const tool of opens
        ? ['shell open', 'shell type', 'shell take', 'shell close']
        : ['shell type', 'shell take', 'shell let go', 'shell resize'])
        expect(tools).toContain(tool)
      const typing = (await shells.lines()).find((one) => one.tool === 'shell type')
      expect(typeof typing?.keys).toBe('number')
      expect(JSON.stringify(await shells.lines())).not.toContain('sh""own')
    })

    it('offers a lane’s own bytes (`terminal`) only where the machine decides the socket is local', async () => {
      const shells = server.shells
      if (shells === undefined) return
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      if (!shells.terminalHere) {
        // A device's word decides nothing: whatever it says, the bytes stay on the machine.
        expect(welcome.caps.terminal).toBe(false)
        expect(welcome.why.terminal).toBeTruthy()
        const { raw: claims } = await socket(await sessionOf(server, device), {
          streams: true,
          terminal: true,
        })
        claims.send({ t: 'open', id: 'o1', lane: 'any/lane', mode: 'take' })
        await claims.next('refused', (frame) => frame.id === 'o1')
        return
      }
      expect(welcome.caps.terminal).toBe(true)
      const agent = await shells.agent()
      raw.send({ t: 'open', id: 'o2', lane: agent.id, mode: 'take' })
      const opened = await raw.next('opened', (frame) => frame.id === 'o2')
      raw.sendBytes(new Uint8Array([opened.channel, ...new TextEncoder().encode('echo by""tes\r')]))
      const until = Date.now() + TIMEOUT
      const shown = () =>
        raw.bytes
          .filter((one) => one[0] === opened.channel)
          .map((one) => new TextDecoder().decode(one.subarray(1)))
          .join('')
      while (!shown().includes('bytes'))
        if (Date.now() > until) throw new Error('the lane never showed what was typed')
        else await new Promise((resolve) => setTimeout(resolve, 20))
      raw.send({ t: 'close', channel: opened.channel })
      // Opened, taken and typed in, each a line counting keys and never saying them.
      let tools: unknown[] = []
      for (let n = 0; n < 100 && !tools.includes('shell type'); n++) {
        tools = (await shells.lines()).map((one) => one.tool)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(tools).toContain('shell take')
      expect(tools).toContain('shell type')
      expect(JSON.stringify(await shells.lines())).not.toContain('by""tes')
    })

    it('puts a code on a refused terminal only for a device that says it reads one', async () => {
      // An older device reads a strict `refused` with a field it does not know
      // as malformed, so it is never sent one; a newer one decides by the code.
      const device = await linkDevice(server)
      const session = await sessionOf(server, device)
      const { raw: older } = await socket(session)
      older.send({ t: 'open', id: 'r1', lane: 'no/such/lane', mode: 'watch' })
      const plain = await older.next('refused', (frame) => frame.id === 'r1')
      expect(plain.why).toBeTruthy()
      expect('code' in plain).toBe(false)
      const { raw: newer, welcome } = await socket(session, { streams: true, reasons: true })
      newer.send({ t: 'open', id: 'r2', lane: 'no/such/lane', mode: 'watch' })
      const coded = await newer.next('refused', (frame) => frame.id === 'r2')
      expect(coded.why).toBe(plain.why)
      // A lane that is not there is no node missing: only a server with no node says so.
      if (welcome.caps.terminal) expect(coded.code).toBeUndefined()
      else if (coded.code !== undefined) expect(coded.code).toBe('no_node')
    })

    it('asks only a device linked as a node, and carries a lane’s terminal at it both ways', async () => {
      const plain = await linkDevice(server)
      const { welcome: notNode } = await socket(await sessionOf(server, plain))
      expect(notNode.caps.node).toBe(false)
      expect(notNode.why.node).toBeTruthy()
      const device = await linkDevice(server, 'node')
      const raw = new Raw(server.url)
      sockets.push(raw)
      await raw.opened()
      raw.send({
        t: 'hello',
        v: PROTOCOL,
        session: await sessionOf(server, device),
        caps: { streams: true, node: true },
        why: {},
      })
      const welcome = await raw.next('welcome')
      if (!server.node) {
        expect(welcome.caps.node).toBe(false)
        expect(welcome.why.node).toBeTruthy()
        return
      }
      expect(welcome.caps.node).toBe(true)
      await until(() => server.node?.(welcome.device) != null, 'the node held')
      const node = server.node(welcome.device) as NodeSession
      // A verb, and its answer read as that verb's.
      const listed = node.ask('boxes', {})
      const ask = await raw.next('ask')
      expect(ask.verb).toBe('boxes')
      raw.send({ t: 'answer', id: ask.id, ok: true, body: { boxes: [] }, why: null })
      expect(await listed).toEqual({ boxes: [] })
      // Refused in the node's own words.
      const stopped = node.ask('stop', { box: 'gone' })
      const stop = await raw.next('ask', (frame) => frame.verb === 'stop')
      raw.send({ t: 'answer', id: stop.id, ok: false, body: null, why: 'there is no box gone' })
      await expect(stopped).rejects.toThrow('there is no box gone')
      // An answer that is not the verb's is not believed.
      const odd = node.ask('launch', {})
      const launch = await raw.next('ask', (frame) => frame.verb === 'launch')
      raw.send({ t: 'answer', id: launch.id, ok: true, body: { nonsense: 1 }, why: null })
      await expect(odd).rejects.toThrow(/not its answer/)
      // A lane: what it shows comes back, before `attached` too, and keys go to it.
      let shown = ''
      let ended: string | null = null
      const attaching = node.attach(
        'demo/x/agent',
        'take',
        (data) => (shown += text(data)),
        (why) => (ended = why),
      )
      const attach = await raw.next('attach')
      expect(attach).toMatchObject({ lane: 'demo/x/agent', mode: 'take' })
      raw.sendBytes(new Uint8Array([attach.channel, ...new TextEncoder().encode('ready> ')]))
      raw.send({ t: 'attached', channel: attach.channel, refused: null })
      const side = await attaching
      if (typeof side === 'string') throw new Error(side)
      side.write(new TextEncoder().encode('ls\r'))
      await until(
        () =>
          raw.bytes.some((one) => one[0] === attach.channel && text(one.subarray(1)) === 'ls\r'),
        'the keys at the node',
      )
      await until(() => shown.includes('ready> '), 'what the lane showed')
      raw.send({ t: 'detached', channel: attach.channel, why: 'the agent exited' })
      await until(() => ended === 'the agent exited', 'the lane ending')
      // One the node will not open is refused in its words.
      const missing = node.attach(
        'no/such/agent',
        'watch',
        () => {},
        () => {},
      )
      const again = await raw.next('attach')
      raw.send({ t: 'attached', channel: again.channel, refused: 'there is no lane no/such/agent' })
      expect(await missing).toBe('there is no lane no/such/agent')
      // One whose program had already gone, from a node that says it ended
      // before it says it opened: answered at once, and the reason given.
      let gone: string | null = null
      const exited = node.attach(
        'demo/gone/agent',
        'watch',
        () => {},
        (why) => (gone = why),
      )
      const third = await raw.next('attach')
      raw.send({ t: 'detached', channel: third.channel, why: 'its program exited with 127' })
      expect(typeof (await exited)).not.toBe('string')
      expect(gone).toBe('its program exited with 127')
      // A node that never says is not waited on for ever, and is told to let go.
      const silent = node.attach(
        'demo/silent/agent',
        'watch',
        () => {},
        () => {},
        200,
      )
      const fourth = await raw.next('attach')
      expect(await silent).toMatch(/did not open demo\/silent\/agent within/)
      expect(await raw.next('detach')).toMatchObject({ channel: fourth.channel })
      // A port in a box: a byte stream each way on a channel, as a lane's
      // terminal is, answered and ended by the same frames.
      let sent = ''
      let shut: string | null = null
      const reaching = node.reach(
        'demo-x',
        5173,
        (data) => (sent += text(data)),
        (why) => (shut = why),
      )
      const reach = await raw.next('reach')
      expect(reach).toMatchObject({ box: 'demo-x', port: 5173 })
      raw.send({ t: 'attached', channel: reach.channel, refused: null })
      const stream = await reaching
      if (typeof stream === 'string') throw new Error(stream)
      stream.write(new TextEncoder().encode('GET / HTTP/1.1\r\n\r\n'))
      await until(
        () =>
          raw.bytes.some(
            (one) => one[0] === reach.channel && text(one.subarray(1)).startsWith('GET /'),
          ),
        'the request at the node',
      )
      raw.sendBytes(new Uint8Array([reach.channel, ...new TextEncoder().encode('HTTP/1.1 200')]))
      await until(() => sent === 'HTTP/1.1 200', 'what the port sent back')
      // More than a frame is carried in frames each within it.
      stream.write(new Uint8Array(MAX_FRAME * 2))
      await until(
        () =>
          raw.bytes
            .filter((one) => one[0] === reach.channel)
            .reduce((n, one) => n + one.length - 1, 0) >=
          MAX_FRAME * 2 + 18,
        'every byte of the long write',
      )
      expect(raw.bytes.every((one) => one.length <= MAX_FRAME)).toBe(true)
      raw.send({ t: 'detached', channel: reach.channel, why: 'the connection closed' })
      await until(() => shut === 'the connection closed', 'the port closing')
      // Refused in the node's words.
      const nobody = node.reach(
        'demo-x',
        9,
        () => {},
        () => {},
      )
      const fifth = await raw.next('reach', (frame) => frame.port === 9)
      raw.send({ t: 'attached', channel: fifth.channel, refused: 'nothing listens on port 9' })
      expect(await nobody).toBe('nothing listens on port 9')
      // And a lane it still carries ends coded as its link going, not the lane ending.
      let dropped: { why: string; code: string | undefined } | null = null
      const carried = node.attach(
        'demo/carried/agent',
        'watch',
        () => {},
        (why, code) => (dropped = { why, code }),
      )
      const sixth = await raw.next('attach', (frame) => frame.lane === 'demo/carried/agent')
      raw.send({ t: 'attached', channel: sixth.channel, refused: null })
      expect(typeof (await carried)).not.toBe('string')
      // And a node gone fails what it was asked and had not answered.
      const pending = node.ask('boxes', {})
      await raw.next('ask')
      raw.close()
      await expect(pending).rejects.toThrow(/dropped/)
      await until(() => dropped !== null, 'the carried lane ending')
      expect(dropped).toMatchObject({ code: 'node_dropped' })
    })

    it('takes a batch of a node’s own journal, and nobody else’s', async () => {
      // `linkDevice` links every device as `conformance`: a node's name is its label.
      const batch = batchOf('conformance')
      const plain = await linkDevice(server)
      const { raw: notNode } = await socket(await sessionOf(server, plain))
      notNode.send({ t: 'give', id: 'g1', batch })
      expect((await notNode.next('refused', (frame) => frame.id === 'g1')).why).toBeTruthy()
      if (!server.node) return
      const device = await linkDevice(server, 'node')
      const raw = new Raw(server.url)
      sockets.push(raw)
      await raw.opened()
      raw.send({
        t: 'hello',
        v: PROTOCOL,
        session: await sessionOf(server, device),
        caps: { streams: true, node: true },
        why: {},
      })
      expect((await raw.next('welcome')).caps.node).toBe(true)
      // Another node's journal is never taken from this one.
      raw.send({ t: 'give', id: 'g2', batch: { ...batch, node: 'somebody-else' } })
      expect((await raw.next('refused', (frame) => frame.id === 'g2')).why).toMatch(/own journal/)
      // Its own is: held up to where its lines end.
      raw.send({ t: 'give', id: 'g3', batch })
      expect((await raw.next('taken', (frame) => frame.id === 'g3')).taken).toEqual({
        took: 2,
        held: batch.to,
      })
      // The same batch again follows nothing the server holds: refused, with where to give from.
      raw.send({ t: 'give', id: 'g4', batch })
      expect((await raw.next('taken', (frame) => frame.id === 'g4')).taken).toMatchObject({
        want: batch.to,
      })
      // And a batch whose chain is not its lines' is never held.
      const next = batchOf('conformance', [1, 2, 3])
      raw.send({
        t: 'give',
        id: 'g5',
        batch: {
          ...next,
          after: 2,
          h: batch.to.h,
          lines: next.lines.slice(2),
          to: { seq: 3, h: batch.to.h },
        },
      })
      expect((await raw.next('taken', (frame) => frame.id === 'g5')).taken).toMatchObject({
        want: batch.to,
      })
    })

    it('runs a tool a node’s agent called, for an agent it said it runs, and hears its lanes', async () => {
      const call: ToolCall = {
        lane: 'demo/one/agent',
        task: 'demo/one',
        run: 'r_00000001',
        cwd: '/work',
        tool: 'demo_echo',
        input: { words: 'hello' },
        callId: 'c1',
      }
      const plain = await linkDevice(server)
      const { raw: notNode } = await socket(await sessionOf(server, plain))
      notNode.send({ t: 'call', id: 'k1', call })
      expect((await notNode.next('refused', (frame) => frame.id === 'k1')).why).toBeTruthy()
      if (!server.node) return
      const device = await linkDevice(server, 'node')
      const raw = new Raw(server.url)
      sockets.push(raw)
      await raw.opened()
      raw.send({
        t: 'hello',
        v: PROTOCOL,
        session: await sessionOf(server, device),
        caps: { streams: true, node: true },
        why: {},
      })
      const welcome = await raw.next('welcome')
      expect(welcome.caps.node).toBe(true)
      const tools = server.agentTools
      if (!tools) {
        raw.send({ t: 'call', id: 'k2', call })
        expect((await raw.next('refused', (frame) => frame.id === 'k2')).why).toBeTruthy()
        return
      }
      let waiting: AbortSignal | null = null
      tools.answerWith(async (one, signal) => {
        if (one.input.fail) throw new Error('that tool failed')
        if (one.input.wait) {
          if (!signal) throw new Error('no way to be told the call was given up')
          waiting = signal
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
          return `${one.tool} was given up`
        }
        return `${one.tool} said ${String(one.input.words)}`
      })
      // Told of a lane's agent, and kept as the last word on it.
      const now: LaneDoing = {
        task: 'demo/one',
        run: 'r_00000001',
        startedAt: 1,
        turn: 'running',
        inLane: null,
        did: [{ at: 2, tool: 'Bash', about: 'ls', ok: true }],
        ends: [],
      }
      raw.send({ t: 'doing', lane: call.lane, now })
      await until(() => tools.told(call.lane)?.run === 'r_00000001', 'the lane told')
      expect(tools.told(call.lane)).toEqual(now)
      // A call for it is run, and its answer comes back as the call's.
      raw.send({ t: 'call', id: 'k3', call })
      expect((await raw.next('called', (frame) => frame.id === 'k3')).called).toEqual({
        ok: true,
        text: 'demo_echo said hello',
      })
      // A tool that throws answers in its words, as a failed call.
      raw.send({ t: 'call', id: 'k4', call: { ...call, input: { fail: true } } })
      expect((await raw.next('called', (frame) => frame.id === 'k4')).called).toEqual({
        ok: false,
        text: 'that tool failed',
      })
      // A call its agent gave up is stopped here, and still answered as the call it was.
      raw.send({ t: 'call', id: 'k7', call: { ...call, input: { wait: true } } })
      await until(() => waiting !== null, 'the call running')
      raw.send({ t: 'uncall', id: 'k7' })
      expect((await raw.next('called', (frame) => frame.id === 'k7')).called).toEqual({
        ok: true,
        text: 'demo_echo was given up',
      })
      // A run it never said it runs is run for nobody.
      raw.send({ t: 'call', id: 'k5', call: { ...call, run: 'r_99999999' } })
      const stranger = (await raw.next('called', (frame) => frame.id === 'k5')).called
      expect(stranger.ok).toBe(false)
      // A lane whose agent ended is told so, and runs nothing more.
      raw.send({ t: 'doing', lane: call.lane, now: null })
      await until(() => tools.told(call.lane) === null, 'the lane told it ended')
      raw.send({ t: 'call', id: 'k6', call })
      expect((await raw.next('called', (frame) => frame.id === 'k6')).called.ok).toBe(false)
      // A node whose socket drops gives up every call it had made: the tool stops, as on `uncall`.
      raw.send({ t: 'doing', lane: call.lane, now })
      await until(() => tools.told(call.lane)?.run === 'r_00000001', 'the lane told again')
      waiting = null
      raw.send({ t: 'call', id: 'k8', call: { ...call, input: { wait: true } } })
      await until(() => waiting !== null, 'the call running')
      const dropped = waiting as AbortSignal | null
      raw.close()
      await until(() => dropped?.aborted === true, 'the call given up with its socket')
    })

    it('relays an act down only to a local Tade that offered itself, and keeps what it reports', async () => {
      const hello = async (held: Held, hub: boolean) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...(hub ? { hub: true } : {}) },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      // A local Tade that did not offer itself, and a node that did, are no places.
      const plain = await linkDevice(server)
      const { raw: quiet, welcome: notOffered } = await hello(plain, false)
      expect(notOffered.caps.hub).toBe(false)
      expect(notOffered.why.hub).toBeTruthy()
      const node = await linkDevice(server, 'node')
      const { welcome: notLocal } = await hello(node, true)
      expect(notLocal.caps.hub).toBe(false)
      expect(notLocal.why.hub).toBeTruthy()
      const device = await linkDevice(server)
      const { raw, welcome } = await hello(device, true)
      const places = server.places
      if (!places) {
        expect(welcome.caps.hub).toBe(false)
        expect(welcome.why.hub).toBeTruthy()
        return
      }
      expect(welcome.caps.hub).toBe(true)
      // What it reports of itself is kept; what one that is no place reports is not.
      const report = placeReportOf('laptop')
      raw.send({ t: 'report', place: report })
      quiet.send({ t: 'report', place: placeReportOf('not-a-place') })
      await until(() => places.reported(welcome.device) !== undefined, 'the report kept')
      expect(places.reported(welcome.device)).toEqual(report)
      await until(() => places.held(welcome.device) != null, 'the place held')
      const session = places.held(welcome.device) as PlaceSession
      expect(places.held(notOffered.device)).toBeNull()
      // A verb, carried as it was sent, and answered in that Tade's own words.
      const body = { task: 'shop/a', was: 'r1', key: key(), rev: 3, parked: true }
      const parking = session.act('park', body, 'phone-1')
      const act = await raw.next('act')
      expect(act).toMatchObject({ verb: 'park', body, by: 'phone-1' })
      raw.send({
        t: 'acted',
        id: act.id,
        outcome: { did: true, rev: 'r2', said: 'parked' },
        again: false,
        refused: null,
      })
      expect(await parking).toEqual({
        outcome: { did: true, rev: 'r2', said: 'parked' },
        again: false,
        refused: null,
      })
      const refusing = session.act('stop', { task: 'shop/b' }, 'phone-1')
      const stop = await raw.next('act', (frame) => frame.verb === 'stop')
      // An answer to nothing it asked is nothing, and the socket stays up.
      raw.send({ t: 'acted', id: 'nobody', outcome: null, again: false, refused: 'odd' })
      raw.send({ t: 'acted', id: stop.id, outcome: null, again: false, refused: 'it moved on' })
      expect(await refusing).toEqual({ outcome: null, again: false, refused: 'it moved on' })
      // One that never answers is not waited on for ever; it may have been done.
      const silent = session.act('stop', { task: 'shop/c' }, 'phone-1', 200)
      await raw.next('act', (frame) => frame.verb === 'stop')
      await expect(silent).rejects.toThrow(/did not answer stop within/)
      await expect(silent).rejects.not.toBeInstanceOf(NotRelayed)
      // A link that drops fails what was asked and not answered, as not known.
      const pending = session.act('park', body, 'phone-1')
      await raw.next('act')
      raw.close()
      await expect(pending).rejects.toThrow(/dropped/)
      await expect(pending).rejects.not.toBeInstanceOf(NotRelayed)
      // Its last word outlives the link, and nothing more is relayed to it.
      await until(() => places.held(welcome.device) === null, 'the place let go of')
      expect(places.reported(welcome.device)).toEqual(report)
      await expect(session.act('park', body, 'phone-1')).rejects.toBeInstanceOf(NotRelayed)
    })

    it('lends its tools only to a linked Tade, answers a call in words, or refuses in words', async () => {
      const local = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, local))
      if (welcome.caps.tools !== true) {
        expect(welcome.why.tools).toBeTruthy()
        raw.send({ t: 'tools', id: 'l1' })
        expect((await raw.next('refused', (frame) => frame.id === 'l1')).why).toBeTruthy()
        raw.send({ t: 'use', id: 'l2', use: { tool: 'mcp_x_y', input: {}, task: null } })
        expect((await raw.next('refused', (frame) => frame.id === 'l2')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      // Lent or not now — that is the server's switch — it answers in words.
      raw.send({ t: 'tools', id: 'l3' })
      await raw.heard(
        (frame) => (frame.t === 'tooled' || frame.t === 'refused') && frame.id === 'l3',
        'an answer about its tools',
      )
      raw.send({ t: 'use', id: 'l4', use: { tool: 'mcp_nobody_lends', input: {}, task: null } })
      const used = await raw.next('used', (frame) => frame.id === 'l4')
      expect(used.used.ok).toBe(false)
      expect(used.used.text).toBeTruthy()
      // A phone is lent nothing, and told so without the socket ending.
      const phone = await linkDevice(server, 'phone')
      const other = await socket(await sessionOf(server, phone))
      expect(other.welcome.caps.tools).toBe(false)
      other.raw.send({ t: 'tools', id: 'l5' })
      expect((await other.raw.next('refused', (frame) => frame.id === 'l5')).why).toBeTruthy()
      expect(other.raw.closed).toBeNull()
    })

    it('says what its machines are labelled with, a place’s own labels among them, or refuses in words', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device), { hub: true })
      if (welcome.caps.machines !== true) {
        expect(welcome.why.machines).toBeTruthy()
        raw.send({ t: 'machines', id: 'm1' })
        expect((await raw.next('refused', (frame) => frame.id === 'm1')).why).toBeTruthy()
        expect(raw.closed).toBeNull()
        return
      }
      raw.send({ t: 'machines', id: 'm2' })
      // Read against the schema by the socket: every label one a report may carry.
      const before = await raw.next('machined', (frame) => frame.id === 'm2')
      expect(before.machines.machines.some((one) => one.kind === 'server')).toBe(true)
      const places = server.places
      if (!places || welcome.caps.hub !== true) return
      const report = { ...placeReportOf('labelled'), labels: ['os-macos', 'arch-arm64', 'xcode'] }
      raw.send({ t: 'report', place: report })
      await until(() => places.reported(welcome.device) !== undefined, 'the report kept')
      expect(places.reported(welcome.device)?.labels).toEqual(report.labels)
      raw.send({ t: 'machines', id: 'm3' })
      const after = await raw.next('machined', (frame) => frame.id === 'm3')
      expect(after.machines.machines).toContainEqual(
        expect.objectContaining({ name: 'labelled', kind: 'laptop', labels: report.labels }),
      )
    })

    it('relays the person’s words down only to a place that takes them, and answers in its words', async () => {
      const hello = async (held: Held, caps: { hub?: true; tells?: true }) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const { raw: there, welcome: place } = await hello(await linkDevice(server), {
        hub: true,
        tells: true,
      })
      const { raw: asking, welcome: phone } = await hello(await linkDevice(server, 'phone'), {})
      const places = server.places
      if (!places || place.caps.tells !== true) {
        // A server that relays no words says so, to the place and to whoever would send some.
        expect(place.why.tells).toBeTruthy()
        expect(phone.caps.tells).not.toBe(true)
        asking.send({ t: 'tell', id: 'w0', place: place.device, text: 'hello', key: key() })
        const told = await asking.next('told', (frame) => frame.id === 'w0')
        expect(told.outcome).toBeNull()
        expect(told.refused).toBeTruthy()
        return
      }
      expect(phone.caps.tells).toBe(true)
      // A place whose hello did not say it takes words is handed none: an older one would end on the frame.
      const { welcome: older } = await hello(await linkDevice(server), { hub: true })
      expect(older.caps.tells).toBe(false)
      expect(older.why.tells).toBeTruthy()
      await until(() => places.held(older.device) != null, 'the older place held')
      expect(places.held(older.device)?.tell).toBeUndefined()
      await until(() => places.held(place.device)?.tell !== undefined, 'the place held')
      // The person's words, carried down as they were said, as theirs, and its answer back.
      const text = 'What is running there?'
      const first = key()
      asking.send({ t: 'tell', id: 'w1', place: place.device, text, key: first })
      const down = await there.next('tell')
      expect(down).toMatchObject({ text, key: first, by: phone.device })
      there.send({
        t: 'told',
        id: down.id,
        outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
        again: false,
        refused: null,
      })
      const told = await asking.next('told', (frame) => frame.id === 'w1')
      expect(told.refused).toBeNull()
      expect(told.outcome).toMatchObject({ did: true, said: 'Tade is answering' })
      // A refusal there is passed on in its words, and is not done.
      asking.send({ t: 'tell', id: 'w2', place: place.device, text: 'And now?', key: key() })
      const second = await there.next('tell', (frame) => frame.text === 'And now?')
      // An answer to nothing it was asked is nothing, and the socket stays up.
      there.send({ t: 'told', id: 'nobody', outcome: null, again: false, refused: 'odd' })
      there.send({
        t: 'told',
        id: second.id,
        outcome: null,
        again: false,
        refused: 'nobody answers here',
      })
      const refused = await asking.next('told', (frame) => frame.id === 'w2')
      expect(refused.outcome?.did ?? false).toBe(false)
      expect(refused.refused ?? refused.outcome?.said).toBe('nobody answers here')
      // A place that is not on the person's rail is told nothing, and the asker is told why.
      asking.send({ t: 'tell', id: 'w3', place: 'nowhere', text: 'hello', key: key() })
      const nowhere = await asking.next('told', (frame) => frame.id === 'w3')
      expect(nowhere.outcome?.did ?? false).toBe(false)
      expect(nowhere.refused ?? nowhere.outcome?.said).toBeTruthy()
      // A place sends no words up for another: what goes down is only ever relayed.
      there.send({ t: 'tell', id: 'w4', place: place.device, text: 'hello', key: key() })
      expect((await there.next('told', (frame) => frame.id === 'w4')).refused).toBeTruthy()
    })

    it('relays a look at one agent down only to a place that answers one, and brings its answer back', async () => {
      const hello = async (held: Held, caps: { hub?: true; views?: true }) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const { raw: there, welcome: place } = await hello(await linkDevice(server), {
        hub: true,
        views: true,
      })
      const { raw: asking, welcome: phone } = await hello(await linkDevice(server, 'phone'), {})
      const places = server.places
      if (!places || place.caps.views !== true) {
        // A server that relays no look says so, to the place and to whoever would ask one.
        expect(place.why.views).toBeTruthy()
        expect(phone.caps.views).not.toBe(true)
        asking.send({ t: 'view', id: 'v0', place: place.device, task: 'shop/a', seen: null })
        const viewed = await asking.next('viewed', (frame) => frame.id === 'v0')
        expect(viewed.agent).toBeNull()
        expect(viewed.refused).toBeTruthy()
        return
      }
      expect(phone.caps.views).toBe(true)
      // A place whose hello did not say it answers a look is asked none: an older one would end on the frame.
      const { welcome: older } = await hello(await linkDevice(server), { hub: true })
      expect(older.caps.views).toBe(false)
      expect(older.why.views).toBeTruthy()
      await until(() => places.held(older.device) != null, 'the older place held')
      expect(places.held(older.device)?.view).toBeUndefined()
      await until(() => places.held(place.device)?.view !== undefined, 'the place held')
      // The look, carried down for the person's device, and that Tade's own answer back whole.
      asking.send({ t: 'view', id: 'v1', place: place.device, task: 'shop/a', seen: 'c1' })
      const down = await there.next('view')
      expect(down).toMatchObject({ task: 'shop/a', seen: 'c1', by: phone.device })
      const agent = placeViewOf('shop/a')
      there.send({ t: 'viewed', id: down.id, agent, refused: null })
      const viewed = await asking.next('viewed', (frame) => frame.id === 'v1')
      expect(viewed).toMatchObject({ agent, refused: null })
      // What it would not show is passed on in its words, and nothing is drawn of it.
      asking.send({ t: 'view', id: 'v2', place: place.device, task: 'shop/z', seen: null })
      const second = await there.next('view', (frame) => frame.task === 'shop/z')
      // An answer to nothing it was asked is nothing, and the socket stays up.
      there.send({ t: 'viewed', id: 'nobody', agent: null, refused: 'odd' })
      there.send({ t: 'viewed', id: second.id, agent: null, refused: 'no such agent here' })
      const refused = await asking.next('viewed', (frame) => frame.id === 'v2')
      expect(refused).toMatchObject({ agent: null, refused: 'no such agent here' })
      // A place that is not on the person's rail is asked nothing, and the asker is told why.
      asking.send({ t: 'view', id: 'v3', place: 'nowhere', task: 'shop/a', seen: null })
      const nowhere = await asking.next('viewed', (frame) => frame.id === 'v3')
      expect(nowhere.agent).toBeNull()
      expect(nowhere.refused).toBeTruthy()
      // A place asks no look up for another: a look only ever goes down to it.
      there.send({ t: 'view', id: 'v4', place: place.device, task: 'shop/a', seen: null })
      expect((await there.next('viewed', (frame) => frame.id === 'v4')).refused).toBeTruthy()
    })

    it('relays a read down only to a place that answers one, and brings its answer back', async () => {
      const hello = async (held: Held, caps: { hub?: true; reads?: true }) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const ask = { name: 'work', task: 'shop/a', n: null, query: 'limit=100' } as const
      const { raw: there, welcome: place } = await hello(await linkDevice(server), {
        hub: true,
        reads: true,
      })
      const { raw: asking, welcome: phone } = await hello(await linkDevice(server, 'phone'), {})
      const places = server.places
      if (!places || place.caps.reads !== true) {
        // A server that relays no read says so, to the place and to whoever would ask one.
        expect(place.why.reads).toBeTruthy()
        expect(phone.caps.reads).not.toBe(true)
        asking.send({ t: 'read', id: 'd0', place: place.device, ask })
        const readed = await asking.next('readed', (frame) => frame.id === 'd0')
        expect(readed.body).toBeNull()
        expect(readed.refused).toBeTruthy()
        return
      }
      expect(phone.caps.reads).toBe(true)
      // A place whose hello did not say it answers a read is asked none: an older one would end on the frame.
      const { welcome: older } = await hello(await linkDevice(server), { hub: true })
      expect(older.caps.reads).toBe(false)
      expect(older.why.reads).toBeTruthy()
      await until(() => places.held(older.device) != null, 'the older place held')
      expect(places.held(older.device)?.read).toBeUndefined()
      await until(() => places.held(place.device)?.read !== undefined, 'the place held')
      // The read, carried down for the person's device, and that Tade's own JSON back whole.
      asking.send({ t: 'read', id: 'd1', place: place.device, ask })
      const down = await there.next('read')
      expect(down).toMatchObject({ ask, by: phone.device })
      const body = JSON.stringify({ events: [], why: null })
      there.send({ t: 'readed', id: down.id, body, refused: null })
      expect(await asking.next('readed', (frame) => frame.id === 'd1')).toMatchObject({
        body,
        refused: null,
      })
      // What it would not answer is passed on in its words.
      asking.send({ t: 'read', id: 'd2', place: place.device, ask: { ...ask, task: 'shop/z' } })
      const second = await there.next('read', (frame) => frame.ask.task === 'shop/z')
      // An answer to nothing it was asked is nothing, and the socket stays up.
      there.send({ t: 'readed', id: 'nobody', body: null, refused: 'odd' })
      there.send({ t: 'readed', id: second.id, body: null, refused: 'no such agent here' })
      expect(await asking.next('readed', (frame) => frame.id === 'd2')).toMatchObject({
        body: null,
        refused: 'no such agent here',
      })
      // A place that is not on the person's rail is asked nothing, and the asker is told why.
      asking.send({ t: 'read', id: 'd3', place: 'nowhere', ask })
      const nowhere = await asking.next('readed', (frame) => frame.id === 'd3')
      expect(nowhere.body).toBeNull()
      expect(nowhere.refused).toBeTruthy()
      // A place asks no read up for another: a read only ever goes down to it.
      there.send({ t: 'read', id: 'd4', place: place.device, ask })
      expect((await there.next('readed', (frame) => frame.id === 'd4')).refused).toBeTruthy()
    })

    it('asks a place for kept work and the closed-project count only where both hellos say so', async () => {
      const hello = async (held: Held, caps: Record<string, boolean>) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, todos: true, todoWork: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const place = { hub: true, reads: true }
      const newer = await hello(await linkDevice(server), {
        ...place,
        todoKept: true,
        todoLeftOut: true,
      })
      const places = server.places
      // A server that relays no read is held to saying so above.
      if (!places || newer.welcome.caps.reads !== true) return
      const older = await hello(await linkDevice(server), place)
      // One phone on two sockets: a Tade Server lets one address link three devices a minute.
      const held = await linkDevice(server, 'phone')
      const phone = await hello(held, { todoKept: true, todoLeftOut: true })
      const plain = await hello(held, {})
      for (const { welcome } of [newer, older])
        await until(() => places.held(welcome.device)?.read !== undefined, 'the place held')
      const body = JSON.stringify({ todos: [], all: 0, from: 0, next: null, why: null })
      const asks = [
        { from: phone, to: newer, kept: '1', leftOut: '1' },
        { from: phone, to: older, kept: null, leftOut: null },
        { from: plain, to: newer, kept: null, leftOut: null },
      ]
      for (const [n, { from, to, kept, leftOut }] of asks.entries()) {
        const id = `kept${n}`
        // Whatever the device wrote: only the two hellos decide it.
        const ask = {
          name: 'todos',
          task: 'here',
          n: null,
          query: 'from=0&kept=1&leftOut=1',
        }
        from.raw.send({ t: 'read', id, place: to.welcome.device, ask })
        const down = await to.raw.next('read')
        const query = new URLSearchParams(down.ask.query)
        expect(query.get('work')).toBe('1')
        expect(query.get('kept')).toBe(kept)
        expect(query.get('leftOut')).toBe(leftOut)
        to.raw.send({ t: 'readed', id: down.id, body, refused: null })
        const readed = await from.raw.next('readed', (frame) => frame.id === id)
        expect(readed).toMatchObject({ body, refused: null })
      }
    })

    it('keeps the shares a place puts up, whole, and relays a reader’s read of one down to it alone', async () => {
      const hello = async (held: Held, caps: { hub?: true; shares?: true }) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const { raw: there, welcome: place } = await hello(await linkDevice(server), {
        hub: true,
        shares: true,
      })
      const places = server.places
      if (!places?.shares || place.caps.shares !== true) {
        // A server that keeps no shares says so, and is put none.
        expect(place.caps.shares).not.toBe(true)
        expect(place.why.shares).toBeTruthy()
        return
      }
      const shares = places.shares
      // A phone is no place: it reads a share as anybody does, never as one kept for it.
      const { welcome: phone } = await hello(await linkDevice(server, 'phone'), { shares: true })
      expect(phone.caps.shares).not.toBe(true)
      // A place whose hello did not say it is kept none and asked nothing: an older one would end on the frame.
      const { raw: olderRaw, welcome: older } = await hello(await linkDevice(server), { hub: true })
      expect(older.caps.shares).toBe(false)
      expect(older.why.shares).toBeTruthy()
      await until(() => places.held(older.device) != null, 'the older place held')
      expect(places.held(older.device)?.share).toBeUndefined()
      olderRaw.send({ t: 'shares', shares: [placeShareOf(9)], more: false })
      // The whole list, in as many frames as it takes: kept only once the last one says no more.
      const list = Array.from({ length: 60 }, (_, n) => placeShareOf(n + 1))
      there.send({ t: 'shares', shares: list.slice(0, 50), more: true })
      there.send({ t: 'shares', shares: list.slice(50), more: false })
      await until(() => shares(place.device)?.length === 60, 'the whole list kept')
      expect(shares(place.device)).toEqual(list)
      expect(shares(older.device)).toBeUndefined()
      // A list put up again replaces the last one: a revoked share is simply not in it.
      there.send({ t: 'shares', shares: list.slice(0, 2), more: false })
      await until(() => shares(place.device)?.length === 2, 'the shorter list kept')
      expect(shares(place.device)).toEqual(list.slice(0, 2))
      // A reader's read, carried down for that share alone, and that Tade's own JSON back whole.
      await until(() => places.held(place.device)?.share !== undefined, 'the place held')
      const session = places.held(place.device) as PlaceSession
      const reading = (ask: ShareAsk, by: string, ms?: number) => {
        if (!session.share) throw new Error('no share on the session')
        return session.share(ask, by, ms)
      }
      const ask: ShareAsk = {
        share: list[0]!.id,
        name: 'shared document',
        query: 'from=0',
        comment: null,
      }
      const read = reading(ask, SHARE_BY_LINK)
      const down = await there.next('share')
      expect(down).toMatchObject({ ask, by: SHARE_BY_LINK })
      const body = JSON.stringify({ words: '# Plan', from: 0, next: null })
      // An answer to nothing it was asked is nothing, and the socket stays up.
      there.send({ t: 'shared', id: 'nobody', body: null, refused: 'odd' })
      there.send({ t: 'shared', id: down.id, body, refused: null })
      expect(await read).toEqual({ body, refused: null })
      // A comment goes down the same way, for the person it was shared with, and a refusal comes back in its words.
      const comment: ShareAsk = {
        ...ask,
        name: 'shared comment',
        query: '',
        comment: { name: 'Ana', passage: '', words: 'Looks right.' },
      }
      const commenting = reading(comment, 'u_2')
      const second = await there.next('share', (frame) => frame.ask.name === 'shared comment')
      expect(second).toMatchObject({ ask: comment, by: 'u_2' })
      there.send({ t: 'shared', id: second.id, body: null, refused: 'that share is read-only' })
      expect(await commenting).toEqual({ body: null, refused: 'that share is read-only' })
      // One that never answers is not waited on for ever.
      const silent = reading(ask, SHARE_BY_LINK, 200)
      await there.next('share')
      await expect(silent).rejects.toThrow(/did not answer/)
      await expect(silent).rejects.not.toBeInstanceOf(NotRelayed)
      // Its shares outlive its link, and nothing more is relayed to it.
      there.close()
      await until(() => places.held(place.device) === null, 'the place let go of')
      expect(shares(place.device)).toEqual(list.slice(0, 2))
      await expect(reading(ask, SHARE_BY_LINK)).rejects.toBeInstanceOf(NotRelayed)
    })

    it('answers a place its people for a share of its own, and lands a pick in that person’s Shared with you', async () => {
      const hello = async (held: Held, caps: { hub?: true; shares?: true }) => {
        const raw = new Raw(server.url)
        sockets.push(raw)
        await raw.opened()
        raw.send({
          t: 'hello',
          v: PROTOCOL,
          session: await sessionOf(server, held),
          caps: { streams: true, ...caps },
          why: {},
        })
        return { raw, welcome: await raw.next('welcome') }
      }
      const { raw: there, welcome: place } = await hello(await linkDevice(server), {
        hub: true,
        shares: true,
      })
      const places = server.places
      if (!places?.picks || !places.shares || place.caps.picks !== true) {
        // A server that hands no place's share to its people says so, and answers a pick in words.
        expect(place.caps.picks).not.toBe(true)
        expect(place.why.picks).toBeTruthy()
        there.send({ t: 'pick', id: 'p0', ask: { share: placeShareOf(1).id, to: null } })
        expect((await there.next('refused', (frame) => frame.id === 'p0')).why).toBeTruthy()
        return
      }
      const { person, sharedWith } = places.picks
      const shares = places.shares
      const ana = await person('Ana')
      const share = placeShareOf(1)
      there.send({ t: 'shares', shares: [share], more: false })
      await until(() => shares(place.device)?.length === 1, 'the share kept')
      // A look: everybody using the server but its own person, and nobody given it yet.
      there.send({ t: 'pick', id: 'p1', ask: { share: share.id, to: null } })
      const look = (await there.next('people', (frame) => frame.id === 'p1')).people
      expect(look.people).toContainEqual({ id: ana, name: 'Ana' })
      expect(look.given).toEqual([])
      expect(look.said).toBeNull()
      expect(await sharedWith(ana)).toEqual([])
      // A pick lands where that person reads what is handed to them, as one on the desk does.
      there.send({ t: 'pick', id: 'p2', ask: { share: share.id, to: ana } })
      const picked = (await there.next('people', (frame) => frame.id === 'p2')).people
      expect(picked.said).toBeTruthy()
      expect(picked.given).toEqual([{ to: ana, name: 'Ana', until: expect.any(String) }])
      expect(await sharedWith(ana)).toEqual([share.task.slice(share.task.indexOf('/') + 1)])
      // Twice is said, and is still once.
      there.send({ t: 'pick', id: 'p3', ask: { share: share.id, to: ana } })
      const twice = (await there.next('people', (frame) => frame.id === 'p3')).people
      expect(twice.said).not.toBe(picked.said)
      expect(twice.given).toHaveLength(1)
      // A share it does not keep, or somebody who does not use the server, is said and given nothing.
      there.send({ t: 'pick', id: 'p4', ask: { share: placeShareOf(2).id, to: ana } })
      const gone = (await there.next('people', (frame) => frame.id === 'p4')).people
      expect(gone.said).toBeTruthy()
      expect(gone.given).toEqual([])
      there.send({ t: 'pick', id: 'p5', ask: { share: share.id, to: 'u_nobody' } })
      const nobody = (await there.next('people', (frame) => frame.id === 'p5')).people
      expect(nobody.said).toBeTruthy()
      expect(nobody.given).toHaveLength(1)
      expect(await sharedWith(ana)).toHaveLength(1)
      // A phone, and a place that keeps no shares here, are refused in words, and stay up.
      const { raw: phone } = await hello(await linkDevice(server, 'phone'), {})
      phone.send({ t: 'pick', id: 'p6', ask: { share: share.id, to: ana } })
      expect((await phone.next('refused', (frame) => frame.id === 'p6')).why).toBeTruthy()
      const { raw: older, welcome: olderWelcome } = await hello(await linkDevice(server), {
        hub: true,
      })
      expect(olderWelcome.caps.picks).not.toBe(true)
      older.send({ t: 'pick', id: 'p7', ask: { share: share.id, to: ana } })
      expect((await older.next('refused', (frame) => frame.id === 'p7')).why).toBeTruthy()
      expect(phone.closed).toBeNull()
      expect(older.closed).toBeNull()
      expect(await sharedWith(ana)).toHaveLength(1)
    })

    it('ends every socket of a revoked device, and mints it no session again', async () => {
      const device = await linkDevice(server)
      const { raw, welcome } = await socket(await sessionOf(server, device))
      await server.revoke(welcome.device)
      expect((await raw.next('bye')).why).toBe('revoked')
      const asked = await post(server.url, '/v1/sessions/challenge', { device: device.id })
      expect(asked.status).toBe(404)
      expect(asked.json.why).toBe(SESSION_REFUSED.device)
    })

    it('lets a device give its own link up with its session, and nothing else', async () => {
      const device = await linkDevice(server)
      const token = await sessionOf(server, device)
      const { raw } = await socket(token)
      // Without a session, or with one that is not, nothing is let go.
      expect((await post(server.url, LEAVE_PATH, {})).status).toBe(401)
      const forged = await post(
        server.url,
        LEAVE_PATH,
        {},
        { authorization: `Bearer ${'x'.repeat(43)}` },
      )
      expect(forged.status).toBe(401)
      expect((await post(server.url, '/v1/sessions/challenge', { device: device.id })).status).toBe(
        200,
      )
      const left = await post(server.url, LEAVE_PATH, {}, { authorization: `Bearer ${token}` })
      expect(left.status).toBe(200)
      expect(left.json.left).toBe(device.id)
      expect((await raw.next('bye')).why).toBe('revoked')
      const asked = await post(server.url, '/v1/sessions/challenge', { device: device.id })
      expect(asked.status).toBe(404)
      expect(asked.json.why).toBe(SESSION_REFUSED.device)
      // Its session went with it: leaving again is no session.
      expect(
        (await post(server.url, LEAVE_PATH, {}, { authorization: `Bearer ${token}` })).status,
      ).toBe(401)
    })

    it('keeps which happenings a phone is told about as its own choice, and says it back to it alone', async () => {
      const phone = await linkDevice(server, 'phone')
      const other = await linkDevice(server, 'phone')
      const { raw, welcome } = await socket(await sessionOf(server, phone))
      if (!server.pushTokens || !server.setting || welcome.caps.settings !== true) return
      await server.setting()
      const happenings = async (id: string, on = raw) => {
        on.send({
          t: 'read',
          id,
          place: 'here',
          ask: { name: 'settings', task: 'here', n: null, query: '' },
        })
        const read = await on.next('readed', (frame) => frame.id === id)
        return SettingsSaid.parse(JSON.parse(read.body ?? '{}')).happenings
      }
      // Never chosen, it is told about every one.
      expect(await happenings('w0')).toEqual([...NOTICE_HAPPENINGS])
      raw.send({ t: 'push', id: 'w1', ask: { kind: 'happenings', wants: ['red', 'wants'] } })
      expect((await raw.next('pushed', (frame) => frame.id === 'w1')).outcome.did).toBe(true)
      // Said back worst first, whatever order it was asked in.
      expect(await happenings('w2')).toEqual(['wants', 'red'])
      raw.send({ t: 'push', id: 'w3', ask: { kind: 'happenings', wants: ['wants', 'red'] } })
      expect((await raw.next('pushed', (frame) => frame.id === 'w3')).outcome.did).toBe(false)
      // Another phone's choice is its own: still every one.
      const { raw: theirs } = await socket(await sessionOf(server, other))
      expect(await happenings('w4', theirs)).toEqual([...NOTICE_HAPPENINGS])
      // None is a choice too.
      raw.send({ t: 'push', id: 'w5', ask: { kind: 'happenings', wants: [] } })
      await raw.next('pushed', (frame) => frame.id === 'w5')
      expect(await happenings('w6')).toEqual([])
      expect(raw.closed).toBeNull()
      expect(theirs.closed).toBeNull()
    })
  })
}

/** What a client suite drives: the surface `LinkClient` offers. */
export type ClientUnderTest = Pick<
  LinkClient,
  | 'connect'
  | 'ready'
  | 'subscribe'
  | 'page'
  | 'say'
  | 'interrupt'
  | 'look'
  | 'glance'
  | 'machines'
  | 'lentTools'
  | 'useLent'
  | 'peek'
  | 'act'
  | 'tell'
  | 'view'
  | 'read'
  | 'open'
  | 'close'
  | 'status'
  | 'give'
  | 'call'
  | 'leave'
>

export type ClientMaker = (opts: {
  url: string
  device: string
  sign: (text: string) => string | Promise<string>
  onState: (state: LinkState) => void
  /** For a node: what it does when the server asks. */
  node?: NodeHandler
  /** For a local Tade: itself as a place on its server's rail (`place.ts`). */
  place?: PlaceHandler
}) => ClientUnderTest

/** The client suite: any `tade/1` client, against the scripted server. */
export function clientConformance(name: string, make: ClientMaker): void {
  describe(`tade/1 client conformance: ${name}`, () => {
    let server: ScriptedServer
    let client: ClientUnderTest
    const states: LinkState[] = []
    /** Run once, the next time the client signs: between its challenge and its session. */
    let beforeSigning: (() => Promise<void>) | null = null

    const linked = async (node?: NodeHandler, place?: PlaceHandler, kind?: DeviceKind) => {
      const keys = makeDeviceKey()
      const given = await askToLink({
        url: server.url,
        key: keys.publicKey,
        label: 'client',
        kind: kind ?? (node ? 'node' : 'local'),
      })
      const claimed = server.link.claim(given.user_code)
      await claimed!.finish(true)
      const polled = await pollOnce(server.url, given.device_code)
      if (!('linked' in polled)) throw new Error('not linked')
      client = make({
        url: server.url,
        device: polled.linked.device,
        sign: async (text) => {
          const once = beforeSigning
          beforeSigning = null
          await once?.()
          return signWith(keys.privateKey, text)
        },
        onState: (state) => states.push(state),
        ...(node ? { node } : {}),
        ...(place ? { place } : {}),
      })
      client.connect()
      await client.ready()
      return polled.linked
    }

    beforeEach(async () => {
      states.length = 0
      beforeSigning = null
      server = new ScriptedServer()
      await server.start()
    })
    afterEach(async () => {
      await client?.close()
      await server.stop()
    })

    it('links, signs for a session and is welcomed', async () => {
      await linked()
      expect(client.status).toBe('open')
    })

    it('reads a stream: the backlog, then what happens', async () => {
      await linked()
      const seen: number[] = []
      let caught = false
      client.subscribe('tasks', null, {
        item: (item) => seen.push(item.seq),
        caught: () => (caught = true),
      })
      await until(() => caught, 'caught')
      expect(seen.length).toBe(2)
      server.backend.happen()
      await until(() => seen.length === 3, 'a live line')
    })

    it('opens a conversation on its newest lines and pages back, resuming by cursor after a restart', async () => {
      await linked()
      const own = 'orchestrator:u_1'
      const stream = `conversation/${own}`
      server.backend.conversed('u_1', toolLines(own, 1, 50))
      const seen: Item[] = []
      const opens: (Opened | undefined)[] = []
      let resynced = 0
      client.subscribe(
        stream,
        null,
        {
          item: (item) => seen.push(item),
          caught: (_at, opened) => opens.push(opened),
          resync: () => resynced++,
        },
        { newest: 10 },
      )
      await until(() => opens.length === 1, 'the newest lines')
      expect(briefs(seen)).toEqual(upTo(41, 50))
      const earlier = opens[0]?.earlier ?? 0
      const epoch = server.backend.epoch()
      const page = await client.page(stream, { epoch, seq: earlier }, 15)
      expect(briefs(page.items)).toEqual(upTo(26, 40))
      expect(page.earlier).toBeGreaterThan(0)
      await server.restart()
      server.backend.conversed('u_1', toolLines(own, 51, 1))
      await until(() => seen.length === 11, 'the line written while it was away')
      await until(() => opens.length === 2, 'caught up again')
      expect(opens[1]).toBeUndefined()
      expect(resynced).toBe(0)
    })

    /** A newest-lines opening dropped before `caught`, once for each count in `drops`. */
    const droppedOpening = async (drops: number[], resyncs: number) => {
      await linked()
      const own = 'orchestrator:u_1'
      const stream = `conversation/${own}`
      server.backend.conversed('u_1', toolLines(own, 1, 50))
      server.dropConversationAfter(...drops)
      const seen: Item[] = []
      const opens: (Opened | undefined)[] = []
      let resynced = 0
      client.subscribe(
        stream,
        null,
        {
          item: (item) => seen.push(item),
          caught: (_at, opened) => opens.push(opened),
          resync: () => {
            resynced++
            seen.length = 0
          },
        },
        { newest: 10 },
      )
      await until(() => opens.length === 1, 'the reopened newest lines')
      expect(states.filter((one) => one === 'offline')).toHaveLength(drops.length)
      expect(resynced).toBe(resyncs)
      expect(opens).toHaveLength(1)
      expect(briefs(seen)).toEqual(upTo(41, 50))
      expect(new Set(seen.map((one) => one.seq)).size).toBe(seen.length)
      const earlier = opens[0]?.earlier
      expect(earlier).toBe(seen[0]?.seq)
      // The cursor is right, too: every earlier page joins the newest lines with none lost or repeated.
      const all = [...seen]
      const epoch = server.backend.epoch()
      for (let before = earlier ?? null; before !== null; ) {
        const page = await client.page(stream, { epoch, seq: before }, 15)
        all.unshift(...page.items)
        before = page.earlier
      }
      expect(briefs(all)).toEqual(upTo(1, 50))
      expect(new Set(all.map((one) => one.seq)).size).toBe(all.length)
    }

    it('reopens a newest-lines conversation dropped before its first line', async () => {
      await droppedOpening([0], 0)
    })

    it('forgets the lines of a newest-lines opening dropped before caught', async () => {
      await droppedOpening([3], 1)
    })

    it('forgets each partial opening when a socket drops again during reopening', async () => {
      await droppedOpening([3, 2], 2)
    })

    it('asks an older server nothing new: a conversation comes whole, and a page is refused here', async () => {
      server.backend.capabilities.earlier = false
      await linked()
      const own = 'orchestrator:u_1'
      const stream = `conversation/${own}`
      server.backend.conversed('u_1', toolLines(own, 1, 30))
      const seen: Item[] = []
      let opened: Opened | undefined
      let caught = false
      client.subscribe(
        stream,
        null,
        {
          item: (item) => seen.push(item),
          caught: (_at, how) => {
            caught = true
            opened = how
          },
        },
        { newest: 10 },
      )
      await until(() => caught, 'the whole conversation')
      expect(briefs(seen)).toEqual(upTo(1, 30))
      expect(opened).toBeUndefined()
      const before = { epoch: server.backend.epoch(), seq: 5 }
      await expect(client.page(stream, before, 10)).rejects.toThrow()
      expect(states).not.toContain('offline')
    })

    it('resumes every stream where it was after a restart, without starting over', async () => {
      await linked()
      const seen: number[] = []
      let resynced = 0
      client.subscribe('tasks', null, {
        item: (item) => seen.push(item.seq),
        resync: () => resynced++,
      })
      await until(() => seen.length === 2, 'the backlog')
      await server.restart()
      server.backend.happen()
      await until(() => seen.length === 3, 'the line written while it was away')
      expect(new Set(seen).size).toBe(seen.length)
      expect(resynced).toBe(0)
      expect(states).toContain('offline')
    })

    it('gets back in when the server restarts between its challenge and its session', async () => {
      await linked()
      let restarted = false
      beforeSigning = async () => {
        await server.restart()
        restarted = true
      }
      // The first restart drops the socket; the second comes while the client holds a nonce.
      await server.restart()
      await until(() => restarted, 'a restart between challenge and session')
      await until(() => client.status === 'open', 'open again')
      expect(states).not.toContain('revoked')
    })

    it('hands over a resync when the server lost its history, and reads again from the start', async () => {
      await linked()
      const seen: number[] = []
      let resynced = 0
      client.subscribe('tasks', null, {
        item: (item) => seen.push(item.seq),
        resync: () => resynced++,
      })
      await until(() => seen.length === 2, 'the backlog')
      server.backend.loseHistory()
      await server.restart()
      await until(() => resynced === 1 && seen.length === 4, 'the stream again from its start')
    })

    it('says something once even when it is sent twice, and hears the answer', async () => {
      const { user } = await linked()
      const heard: string[] = []
      client.subscribe(`conversation/orchestrator:${user}`, null, {
        item: (item) => heard.push(item.message?.text ?? ''),
      })
      const first = await client.say(`orchestrator:${user}`, 'hello', 'samekey-123')
      const second = await client.say(`orchestrator:${user}`, 'hello', 'samekey-123')
      expect(second).toEqual({ at: first.at, again: true })
      await until(() => heard.includes('heard: hello'), 'the answer')
      expect(heard.filter((one) => one === 'hello')).toHaveLength(1)
    })

    it('keeps what was said while offline, and sends it once back online', async () => {
      const { user } = await linked()
      await server.stop()
      await until(() => client.status === 'offline', 'offline')
      const said = client.say(`orchestrator:${user}`, 'while away', 'awaykey-1234')
      await server.start()
      expect((await said).again).toBe(false)
    })

    it('hears the orchestrator’s turn begin and end, and stops one in flight', async () => {
      const { user } = await linked()
      const conversation = `orchestrator:${user}` as const
      const turns: { seq: number; busy: boolean }[] = []
      client.subscribe(`conversation/${conversation}`, null, {
        item: (item) => {
          const turn = turnOf(item)
          if (turn) turns.push({ seq: item.seq, busy: turn.busy })
        },
      })
      await client.say(conversation, 'answer this one', key())
      await until(() => turns.length === 2, 'a turn that answered')
      expect(turns.map((one) => one.busy)).toEqual([true, false])
      server.backend.thinking = true
      await client.say(conversation, 'and think about this', key())
      await until(() => turns.length === 3, 'a turn that goes on')
      const began = turns[2]!
      expect(began.busy).toBe(true)
      await client.interrupt(conversation, began.seq)
      await until(() => turns.length === 4, 'the turn stopped')
      expect(turns[3]?.busy).toBe(false)
      await expect(client.interrupt(conversation, began.seq)).rejects.toThrow(/nothing/)
    })

    it('asks where a project stands, and says why where it is not said', async () => {
      await linked()
      server.backend.standings.set('demo', {
        project: 'demo',
        queued: [{ task: 'demo/next', told: 'do it', cut: 0, after: [], parked: false, rev: 'w1' }],
        queuedMore: 0,
        schedules: [],
        schedulesMore: 0,
        checks: null,
        checksSaid: 'there is no checkout of it here',
      })
      expect(await client.look('demo')).toMatchObject({
        queued: [{ task: 'demo/next', rev: 'w1' }],
      })
      const before = await client.look('demo')
      expect(before).not.toHaveProperty('startSizes')
      const sizes = startSizesFor('demo/next')
      server.backend.standings.set('demo', { ...before, startSizes: [sizes] })
      expect((await client.look('demo')).startSizes).toEqual([sizes])
      await expect(client.look('elsewhere')).rejects.toThrow(/no project/)
    })

    it('asks what waits on the person, and says why where it is not said', async () => {
      await linked()
      server.backend.glanced = null
      await expect(client.glance()).rejects.toThrow(/nothing is running/)
      server.backend.glanced = {
        projects: [
          {
            name: 'demo',
            open: true,
            tasks: 1,
            wantsYou: 1,
            working: 0,
            queued: 0,
            limit: null,
            paused: null,
          },
        ],
        projectsMore: 0,
        tasks: [
          {
            task: 'demo/asks',
            project: 'demo',
            title: null,
            mark: 'needs-you',
            reason: 'asked a question',
            wantsYou: true,
            question: true,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 'r1',
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
      }
      expect(await client.glance()).toMatchObject({ tasks: [{ task: 'demo/asks', rev: 'r1' }] })
    })

    it('reads the documents waiting on the person and each agent’s vitals, and a server’s own documents', async () => {
      await linked()
      const document = {
        task: 'demo/plan',
        project: 'demo',
        name: 'plan.md',
        title: 'The refunds plan',
        asked: null,
        bytes: 12,
        at: '2026-12-27T09:00:00.000Z',
        rev: 'd1.u',
      }
      const vitals = {
        model: VITALS_SAID.model,
        thinking: VITALS_SAID.thinking,
        context: { tokens: null, percent: null },
        tokens: null,
      }
      server.backend.glanced = {
        projects: [],
        projectsMore: 0,
        tasks: [
          {
            task: 'demo/run',
            project: 'demo',
            title: null,
            mark: 'working',
            reason: 'working',
            wantsYou: false,
            question: false,
            stalled: false,
            parked: false,
            checks: 'unknown',
            approval: null,
            asked: null,
            movedAt: null,
            rev: 'r1',
            vitals,
          },
        ],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        documents: [document],
        documentsMore: 0,
      }
      // Its hello says it reads both, so the server sends them.
      const glanced = await client.glance()
      expect(glanced.documents).toEqual([document])
      expect(glanced.tasks[0]?.vitals).toEqual(vitals)
      // And its own documents are a read naming its own place, which the welcome says it answers.
      server.backend.documents.set('demo/plan\nplan.md', {
        words: 'First line.\n',
        said: {
          task: document.task,
          name: document.name,
          title: document.title,
          at: document.at,
          state: 'written',
          bytes: document.bytes,
          waiting: true,
          decided: null,
          asked: null,
          summary: null,
          rev: document.rev,
        },
      })
      const readed = await client.read('here', {
        name: 'document piece',
        task: 'demo/plan',
        n: null,
        query: 'name=plan.md&from=0&file=',
      })
      expect(readed.refused).toBeNull()
      expect(DocumentPieceSaid.parse(JSON.parse(readed.body ?? '{}'))).toMatchObject({
        words: 'First line.\n',
        next: null,
      })
    })

    it('reads a server’s own to-do list under the todos capability', async () => {
      await linked()
      const row = {
        task: 'demo/todo-1',
        project: 'demo',
        asked: 'Fix the refunds',
        at: '2026-12-31T09:00:00.000Z',
        marks: ['asked'],
        open: true,
        confirmed: false,
        rev: 't0.asked',
      }
      server.backend.todos.push(row)
      const readed = await client.read('here', {
        name: 'todos',
        task: 'here',
        n: null,
        query: 'from=0',
      })
      expect(readed.refused).toBeNull()
      // Its hello says `todoWork`, so each row says what came of it too, empty where nothing did.
      expect(TodosSaid.parse(JSON.parse(readed.body ?? '{}'))).toEqual({
        todos: [{ ...row, work: [], followUps: [], until: null }],
        all: 1,
        from: 0,
        next: null,
        why: null,
      })
    })

    it('asks what a project there holds in its checkout and notes, and says why where it is not said', async () => {
      await linked()
      server.backend.peeked.set('demo', {
        project: 'demo',
        task: null,
        where: null,
        base: null,
        changes: [{ path: 'src/a.ts', mark: 'M', added: 2, removed: 1 }],
        changesMore: 0,
        files: null,
        filesMore: 0,
        marks: { 'src/a.ts': 'M' },
        notes: [{ text: 'keep it small', cut: 0, at: '2026-12-13T09:00:00.000Z' }],
        notesMore: 0,
        retired: [],
        retiredMore: 0,
        unread: null,
      })
      expect(await client.peek({ project: 'demo', task: 'demo/one', open: null })).toMatchObject({
        task: 'demo/one',
        changes: [{ path: 'src/a.ts', mark: 'M' }],
        notes: [{ text: 'keep it small' }],
      })
      await expect(client.peek({ project: 'elsewhere', task: null, open: null })).rejects.toThrow(
        /no project/,
      )
    })

    it('acts, and a repeat of the key is the first answer', async () => {
      await linked()
      const body = { task: 'demo/one', was: 'r1', key: 'actkey-12345', rev: 0, parked: true }
      const first = await client.act('park', body)
      expect(first.outcome?.did).toBe(true)
      expect(await client.act('park', body)).toMatchObject({ again: true, outcome: first.outcome })
    })

    it('is handed the link a share made, and no link by any other answer', async () => {
      await linked()
      const body = { key: 'sharekey-12345', press: 'make', task: 'demo/plan', document: 'no.md' }
      const none = await client.act('share', body)
      expect(none.outcome?.did).toBe(false)
      expect('made' in none).toBe(false)
    })

    it('takes a terminal and types into it', async () => {
      await linked()
      let shown = ''
      const terminal = await client.open(SCRIPTED_LANE, 'take', {
        bytes: (data) => (shown += new TextDecoder().decode(data)),
      })
      terminal.write(new TextEncoder().encode('echo hi\r'))
      await until(() => shown.includes('echo hi'), 'the echo')
      expect(server.backend.typed).toContain('echo hi')
      terminal.close()
    })

    it('reads a lane closed as its node’s link dropping by the code, and by the words only without one', async () => {
      const real = server.backend.terminal.bind(server.backend)
      const endings: Array<{ why: string; code?: 'node_dropped' }> = [
        // A server that codes it: whatever its words say.
        { why: 'the box’s carrier went away', code: 'node_dropped' },
        // An older server, which codes nothing: only its words say so.
        { why: 'the node’s link dropped' },
        // And words alone that are not those are a lane that ended.
        { why: 'the agent exited' },
      ]
      server.backend.terminal = async (_asker, _lane, _mode, _bytes, ended) => {
        const ending = endings.shift()!
        queueMicrotask(() => ended(ending.why, ending.code))
        return { write: () => {}, resize: () => {}, close: () => {} }
      }
      try {
        await linked()
        const heard: Array<[string, boolean | undefined]> = []
        for (let n = 0; n < 3; n++) {
          await client.open(SCRIPTED_LANE, 'watch', {
            bytes: () => {},
            closed: (why, dropped) => heard.push([why, dropped]),
          })
          await until(() => heard.length > n, 'the lane closing')
        }
        expect(heard).toEqual([
          ['the box’s carrier went away', true],
          ['the node’s link dropped', true],
          ['the agent exited', undefined],
        ])
      } finally {
        server.backend.terminal = real
      }
    })

    it('as a node, answers what the server asks and carries a lane both ways', async () => {
      const typed: string[] = []
      let finish: ((why: string) => void) | null = null
      const { device } = await linked({
        ask: async (verb) => {
          if (verb === 'boxes') return { boxes: [] }
          throw new Error(`no ${verb} here`)
        },
        attach: async (lane, _mode, bytes, ended) => {
          if (lane !== 'demo/x/agent') return `there is no lane ${lane}`
          bytes(new TextEncoder().encode('ready> '))
          finish = ended
          return {
            write: (data) => typed.push(new TextDecoder().decode(data)),
            resize: () => {},
            close: () => {},
          }
        },
      })
      const session = server.backend.nodes.get(device)
      if (!session) throw new Error('the server holds no node for the device')
      expect(await session.ask('boxes', {})).toEqual({ boxes: [] })
      await expect(session.ask('stop', { box: 'gone' })).rejects.toThrow('no stop here')
      let shown = ''
      let ended: string | null = null
      const side = await session.attach(
        'demo/x/agent',
        'take',
        (data) => (shown += new TextDecoder().decode(data)),
        (why) => (ended = why),
      )
      if (typeof side === 'string') throw new Error(side)
      await until(() => shown.includes('ready> '), 'what the lane showed first')
      side.write(new TextEncoder().encode('ls\r'))
      await until(() => typed.includes('ls\r'), 'the keys at the node')
      ;(finish as unknown as (why: string) => void)('the agent exited')
      await until(() => ended === 'the agent exited', 'the lane ending')
      expect(
        await session.attach(
          'no/such/agent',
          'watch',
          () => {},
          () => {},
        ),
      ).toBe('there is no lane no/such/agent')
    })

    it('as a node, carries a port in a box both ways, in frames the server takes', async () => {
      const got: number[] = []
      const held: string[] = []
      let close: ((why: string) => void) | null = null
      let send: ((data: Uint8Array) => void) | null = null
      const { device } = await linked({
        ask: async () => ({ boxes: [] }),
        attach: async () => 'no lanes here',
        reach: async (box, port, bytes, ended) => {
          if (port !== 5173) return `nothing listens on port ${port} in ${box}`
          send = bytes
          close = ended
          return {
            write: (data) => got.push(data.length),
            resize: () => {},
            close: () => {},
            pause: () => held.push('pause'),
            resume: () => held.push('resume'),
          }
        },
      })
      const session = server.backend.nodes.get(device)
      if (!session) throw new Error('the server holds no node for the device')
      let back = 0
      let ended: string | null = null
      const side = await session.reach(
        'demo-x',
        5173,
        (data) => (back += data.length),
        (why) => (ended = why),
      )
      if (typeof side === 'string') throw new Error(side)
      side.write(new TextEncoder().encode('GET / HTTP/1.1\r\n\r\n'))
      await until(() => got.length === 1, 'the request at the node')
      // More than a frame from the node arrives whole, the socket kept.
      ;(send as unknown as (data: Uint8Array) => void)(new Uint8Array(200_000))
      await until(() => back === 200_000, 'every byte the port sent')
      // Held back at the node while the far end reads slower, and let go again.
      side.pause?.()
      side.resume?.()
      await until(() => held.length === 2, 'the node told to hold back and go on')
      expect(held).toEqual(['pause', 'resume'])
      ;(close as unknown as (why: string) => void)('the connection closed')
      await until(() => ended === 'the connection closed', 'the port closing')
      expect(
        await session.reach(
          'demo-x',
          9,
          () => {},
          () => {},
        ),
      ).toBe('nothing listens on port 9 in demo-x')
    })

    it('as a node, has the server hold back what it writes to a port that takes it slower', async () => {
      const got: number[] = []
      const waiting: (() => void)[] = []
      let send: ((data: Uint8Array) => void) | null = null
      const { device } = await linked({
        ask: async () => ({ boxes: [] }),
        attach: async () => 'no lanes here',
        reach: async (_box, _port, bytes) => {
          send = bytes
          return {
            write: (data) => got.push(data.length),
            resize: () => {},
            close: () => {},
            // The port has taken nothing yet: whatever was written waits.
            sent: (done) => void waiting.push(done),
          }
        },
      })
      const session = server.backend.nodes.get(device)
      if (!session) throw new Error('the server holds no node for the device')
      let back = 0
      const side = await session.reach(
        'demo-x',
        5173,
        (data) => (back += data.length),
        () => {},
      )
      if (typeof side === 'string') throw new Error(side)
      side.write(new Uint8Array(1_000))
      await until(() => got.length === 1 && waiting.length === 1, 'the upload at the node')
      // Anything the node sends after its `pause` arrives after it.
      ;(send as unknown as (data: Uint8Array) => void)(new Uint8Array(1))
      await until(() => back === 1, 'a byte sent after the pause')
      let gone = false
      side.sent?.(() => (gone = true))
      ;(send as unknown as (data: Uint8Array) => void)(new Uint8Array(1))
      await until(() => back === 2, 'another byte, a round trip later')
      expect(gone).toBe(false)
      // The port took it: the node says go on, and the server's writer is let go.
      for (const done of waiting.splice(0)) done()
      await until(() => gone, 'the write let go once the node said resume')
      side.close()
    })

    it('as a node, gives its own journal and hears what the server took', async () => {
      await linked({ ask: async () => ({ boxes: [] }), attach: async () => 'no lanes here' })
      // `linked` links every device as `client`: a node's name is its label.
      const batch = batchOf('client')
      expect(await client.give(batch)).toEqual({ took: 2, held: batch.to })
      expect(server.backend.feeds.get('client')?.lines).toEqual(batch.lines)
      expect(await client.give(batch)).toMatchObject({ want: batch.to })
      // Another node's is refused, in the server's words.
      await expect(client.give({ ...batch, node: 'somebody-else' })).rejects.toThrow(/own journal/)
      // And never kept to send later: a batch is given only while linked.
      await server.stop()
      await until(() => client.status === 'offline', 'offline')
      await expect(client.give(batchOf('client', [3]))).rejects.toThrow(/only while linked/)
      await server.start()
    })

    it('as a node, is told it is linked, calls a tool and tells its lanes', async () => {
      let up: NodeUplink | null = null
      await linked({
        ask: async () => ({ boxes: [] }),
        attach: async () => 'no lanes here',
        linked: (given) => {
          up = given
        },
      })
      await until(() => up !== null, 'told it is linked')
      const uplink = up as unknown as NodeUplink
      const call: ToolCall = {
        lane: 'demo/one/agent',
        task: 'demo/one',
        run: 'r_00000001',
        cwd: '/work',
        tool: 'demo_echo',
        input: { words: 'hi' },
        callId: 'c1',
      }
      uplink.doing(call.lane, {
        task: 'demo/one',
        run: 'r_00000001',
        startedAt: 1,
        turn: 'idle',
        inLane: null,
        did: [],
        ends: [],
      })
      await until(() => server.backend.doings.get(call.lane)?.run === 'r_00000001', 'the lane told')
      expect(await uplink.call(call)).toEqual({ ok: true, text: 'demo_echo said hi' })
      expect(await client.call({ ...call, run: 'r_99999999' })).toMatchObject({ ok: false })
      // Given up by its agent: the server is told, and what it started there stops.
      let given: AbortSignal | null = null
      const answering = server.backend.answerCalls
      server.backend.answerCalls = async (one, signal) => {
        given = signal ?? null
        if (!signal) return 'never told'
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        return `${one.tool} was given up`
      }
      const giveUp = new AbortController()
      const answer = uplink.call(call, giveUp.signal)
      await until(() => given !== null, 'the call running on the server')
      giveUp.abort()
      expect(await answer).toEqual({ ok: true, text: 'demo_echo was given up' })
      // One given up before it went is never sent.
      await expect(uplink.call(call, AbortSignal.abort())).rejects.toThrow(/given up/)
      server.backend.answerCalls = answering
      // Never kept to send later: a tool is called only while linked.
      await server.stop()
      await until(() => client.status === 'offline', 'offline')
      await expect(client.call(call)).rejects.toThrow(/only while linked/)
      await server.start()
    })

    it('a device that is not a node calls no tool', async () => {
      await linked()
      await expect(
        client.call({
          lane: 'demo/one/agent',
          task: 'demo/one',
          run: 'r_1',
          cwd: '/work',
          tool: 'demo_echo',
          input: {},
          callId: 'c1',
        }),
      ).rejects.toThrow(/linked as a node/)
    })

    it('a device that is not a node gives no journal', async () => {
      await linked()
      await expect(client.give(batchOf('client'))).rejects.toThrow(/linked as a node/)
    })

    it('a device that is not a node is never asked to be one', async () => {
      const { device } = await linked()
      expect(server.backend.nodes.has(device)).toBe(false)
    })

    it('as a place, reports itself and runs a verb relayed down by its own table', async () => {
      let up: PlaceUplink | null = null
      const ran: { verb: string; body: unknown; by: string }[] = []
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async (verb, body, by) => {
          ran.push({ verb, body, by })
          if (verb === 'park')
            return {
              outcome: { did: true, rev: 'r2', said: 'parked' },
              again: false,
              refused: null,
            }
          if (verb === 'stop') return { outcome: null, again: false, refused: 'that task moved on' }
          throw new Error(`no ${verb} here`)
        },
      })
      await until(() => up !== null, 'told it is a place')
      const report = placeReportOf('client')
      ;(up as unknown as PlaceUplink).report(report)
      await until(() => server.backend.placeReports.has(device), 'the report at the server')
      expect(server.backend.placeReports.get(device)).toEqual(report)
      const session = server.backend.places.get(device)
      if (!session) throw new Error('the server holds no place for the device')
      const body = { task: 'shop/a', was: 'r1', key: 'k_12345678', rev: 3, parked: true }
      expect(await session.act('park', body, 'phone-1')).toEqual({
        outcome: { did: true, rev: 'r2', said: 'parked' },
        again: false,
        refused: null,
      })
      expect(ran).toEqual([{ verb: 'park', body, by: 'phone-1' }])
      expect(await session.act('stop', {}, 'phone-1')).toMatchObject({
        refused: 'that task moved on',
      })
      // What its table threw is a refusal in its words, never a dropped link.
      expect(await session.act('merge', {}, 'phone-1')).toMatchObject({
        outcome: null,
        refused: 'no merge here',
      })
      expect(client.status).toBe('open')
    })

    it('a device that offers no place is never relayed an act', async () => {
      const { device } = await linked()
      expect(server.backend.places.has(device)).toBe(false)
    })

    it('asks what the server lends, and calls a lent tool through it', async () => {
      const { device } = await linked()
      const lent = await client.lentTools()
      expect(lent.tools.map((one) => one.name)).toEqual(['mcp_linear_search'])
      const used = await client.useLent({
        tool: 'mcp_linear_search',
        input: { words: 'checkout' },
        task: 'demo/one',
      })
      expect(used).toEqual({ ok: true, text: 'mcp_linear_search said checkout' })
      expect(server.backend.used.at(-1)?.device).toBe(device)
      server.backend.lent = null
      await expect(client.lentTools()).rejects.toThrow(/server_held is off/)
      const refused = await client.useLent({ tool: 'mcp_linear_search', input: {}, task: null })
      expect(refused.ok).toBe(false)
    })

    it('asks what the server’s machines are labelled with, a place’s own labels among them', async () => {
      let up: PlaceUplink | null = null
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'nothing here' }),
      })
      await until(() => up !== null, 'told it is a place')
      expect((up as unknown as PlaceUplink).machines).toBe(true)
      const report = { ...placeReportOf('client'), labels: ['os-linux', 'docker'] }
      ;(up as unknown as PlaceUplink).report(report)
      await until(() => server.backend.placeReports.has(device), 'the report at the server')
      const said = await client.machines()
      expect(said.machines.map((one) => one.kind)).toContain('server')
      expect(said.machines).toContainEqual(
        expect.objectContaining({ name: 'client', kind: 'laptop', labels: ['os-linux', 'docker'] }),
      )
    })

    it('as a place, hands the person’s words over and answers in its words', async () => {
      let up: PlaceUplink | null = null
      const heard: { text: string; key: string; by: string }[] = []
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
        tell: async (text, key, by) => {
          heard.push({ text, key, by })
          if (text === 'quiet') return { outcome: null, again: false, refused: 'nobody answers' }
          if (text === 'broken') throw new Error('it broke here')
          return {
            outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
            again: false,
            refused: null,
          }
        },
      })
      await until(() => up !== null, 'told it is a place')
      // Its server relays words, so it reads what an agent waits on in a report.
      expect((up as unknown as PlaceUplink).tells).toBe(true)
      const session = server.backend.places.get(device)
      if (!session?.tell) throw new Error('the server holds no place that takes words')
      expect(await session.tell('What is running?', 'k_12345678', 'phone-1')).toEqual({
        outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
        again: false,
        refused: null,
      })
      expect(heard).toEqual([{ text: 'What is running?', key: 'k_12345678', by: 'phone-1' }])
      expect(await session.tell('quiet', 'k_22345678', 'phone-1')).toMatchObject({
        outcome: null,
        refused: 'nobody answers',
      })
      // What it threw is a refusal in its words, never a dropped link.
      expect(await session.tell('broken', 'k_32345678', 'phone-1')).toMatchObject({
        outcome: null,
        refused: 'it broke here',
      })
      expect(client.status).toBe('open')
      // Another device of the person's says words for that place, and hears its answer.
      const there = client
      await linked(undefined, undefined, 'phone')
      expect(await client.tell(device, 'What is running?', 'k_42345678')).toEqual({
        outcome: { did: true, rev: 'c1', said: 'Tade is answering' },
        again: false,
        refused: null,
      })
      expect(heard.at(-1)?.by).not.toBe('phone-1')
      expect((await client.tell('nowhere', 'hello', 'k_52345678')).outcome).toBeNull()
      await there.close()
    })

    it('as a place, answers a look at one of its agents with its own answer', async () => {
      const looked: { task: string; seen: string | null; by: string }[] = []
      const { device } = await linked(undefined, {
        linked: () => {},
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
        view: async (task, seen, by) => {
          looked.push({ task, seen, by })
          if (task === 'shop/z') return { agent: null, refused: 'no such agent here' }
          if (task === 'shop/broken') throw new Error('it broke here')
          return { agent: placeViewOf(task), refused: null }
        },
      })
      await until(() => server.backend.places.get(device)?.view !== undefined, 'the place held')
      const session = server.backend.places.get(device)
      if (!session?.view) throw new Error('the server holds no place that answers a look')
      expect(await session.view('shop/a', 'c1', 'phone-1')).toEqual({
        agent: placeViewOf('shop/a'),
        refused: null,
      })
      expect(looked).toEqual([{ task: 'shop/a', seen: 'c1', by: 'phone-1' }])
      expect(await session.view('shop/z', null, 'phone-1')).toEqual({
        agent: null,
        refused: 'no such agent here',
      })
      // What it threw is a refusal in its words, never a dropped link.
      expect(await session.view('shop/broken', null, 'phone-1')).toEqual({
        agent: null,
        refused: 'it broke here',
      })
      expect(client.status).toBe('open')
      // Another device of the person's opens that agent, and is shown it.
      const there = client
      await linked(undefined, undefined, 'phone')
      expect(await client.view(device, 'shop/a')).toEqual({
        agent: placeViewOf('shop/a'),
        refused: null,
      })
      expect(looked.at(-1)?.by).not.toBe('phone-1')
      expect((await client.view('nowhere', 'shop/a')).agent).toBeNull()
      await there.close()
    })

    it('as a place, answers a read with its own JSON, and refuses one too long for a frame', async () => {
      const read: { ask: unknown; by: string }[] = []
      const { device } = await linked(undefined, {
        linked: () => {},
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
        read: async (ask, by) => {
          read.push({ ask, by })
          if (ask.task === 'shop/z') return { body: null, refused: 'no such agent here' }
          if (ask.task === 'shop/broken') throw new Error('it broke here')
          if (ask.task === 'shop/long') return { body: 'x'.repeat(READ_MOST + 1), refused: null }
          return { body: `{"task":${JSON.stringify(ask.task)}}`, refused: null }
        },
      })
      await until(() => server.backend.places.get(device)?.read !== undefined, 'the place held')
      const session = server.backend.places.get(device)
      if (!session?.read) throw new Error('the server holds no place that answers a read')
      const ask = (task: string) => ({ name: 'work' as const, task, n: null, query: '' })
      expect(await session.read(ask('shop/a'), 'phone-1')).toEqual({
        body: '{"task":"shop/a"}',
        refused: null,
      })
      expect(read).toEqual([{ ask: ask('shop/a'), by: 'phone-1' }])
      expect(await session.read(ask('shop/z'), 'phone-1')).toEqual({
        body: null,
        refused: 'no such agent here',
      })
      // What it threw is a refusal in its words, never a dropped link.
      expect(await session.read(ask('shop/broken'), 'phone-1')).toEqual({
        body: null,
        refused: 'it broke here',
      })
      // Too long for one frame is refused there, never sent to be refused as malformed here.
      expect((await session.read(ask('shop/long'), 'phone-1')).body).toBeNull()
      expect(client.status).toBe('open')
      // Another device of the person's reads that agent's work, and is given it.
      const there = client
      await linked(undefined, undefined, 'phone')
      expect(await client.read(device, ask('shop/a'))).toEqual({
        body: '{"task":"shop/a"}',
        refused: null,
      })
      expect(read.at(-1)?.by).not.toBe('phone-1')
      expect((await client.read('nowhere', ask('shop/a'))).body).toBeNull()
      await there.close()
    })

    it('as a place, puts its shares up whole and answers a reader’s read of one', async () => {
      const asked: { ask: ShareAsk; by: string }[] = []
      let up: PlaceUplink | null = null
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
        share: async (ask, by) => {
          asked.push({ ask, by })
          if (ask.share === placeShareOf(2).id) return { body: null, refused: 'revoked here' }
          if (ask.share === placeShareOf(3).id) throw new Error('it broke here')
          if (ask.share === placeShareOf(4).id)
            return { body: 'x'.repeat(READ_MOST + 1), refused: null }
          return { body: `{"share":${JSON.stringify(ask.share)}}`, refused: null }
        },
      })
      await until(() => up !== null, 'told it is a place')
      const uplink = up as unknown as PlaceUplink
      if (!uplink.shares) throw new Error('a server that keeps shares gave no way to put them up')
      // More than one frame's worth, put up whole and kept whole.
      const list = Array.from({ length: 120 }, (_, n) => placeShareOf(n + 1))
      uplink.shares(list)
      await until(
        () => server.backend.placeShareLists.get(device)?.length === 120,
        'the whole list kept',
      )
      expect(server.backend.placeShareLists.get(device)).toEqual(list)
      // None at all is a list too: everything revoked.
      uplink.shares([])
      await until(() => server.backend.placeShareLists.get(device)?.length === 0, 'none kept')
      await until(() => server.backend.places.get(device)?.share !== undefined, 'the place held')
      const session = server.backend.places.get(device)
      if (!session?.share) throw new Error('the server holds no place that answers a reader')
      const ask = (n: number): ShareAsk => ({
        share: placeShareOf(n).id,
        name: 'shared changes',
        query: 'from=0',
        comment: null,
      })
      expect(await session.share(ask(1), SHARE_BY_LINK)).toEqual({
        body: `{"share":${JSON.stringify(placeShareOf(1).id)}}`,
        refused: null,
      })
      expect(asked).toEqual([{ ask: ask(1), by: SHARE_BY_LINK }])
      expect(await session.share(ask(2), 'u_2')).toEqual({ body: null, refused: 'revoked here' })
      // What it threw is a refusal in its words, never a dropped link.
      expect(await session.share(ask(3), SHARE_BY_LINK)).toEqual({
        body: null,
        refused: 'it broke here',
      })
      // Too long for one frame is refused there, never sent to be refused as malformed here.
      expect((await session.share(ask(4), SHARE_BY_LINK)).body).toBeNull()
      expect(client.status).toBe('open')
    })

    it('as a place, is told its server’s people for a share of its own, and picks one', async () => {
      let up: PlaceUplink | null = null
      server.backend.people.push({ id: 'u_1', name: 'Me' }, { id: 'u_2', name: 'Ana' })
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
        share: async () => ({ body: null, refused: 'no_such' }),
      })
      await until(() => up !== null, 'told it is a place')
      const uplink = up as unknown as PlaceUplink
      if (!uplink.shares || !uplink.picks)
        throw new Error('a server that hands shares to its people gave no way to ask')
      const share = placeShareOf(1)
      uplink.shares([share])
      await until(() => server.backend.placeShareLists.get(device)?.length === 1, 'the share kept')
      const look = await uplink.picks({ share: share.id, to: null })
      expect(look.people.map((one) => one.name)).toContain('Ana')
      expect(look.people.map((one) => one.name)).not.toContain('Me')
      expect(look.given).toEqual([])
      const picked = await uplink.picks({ share: share.id, to: 'u_2' })
      expect(picked.said).toBe('Shared with Ana.')
      expect(picked.given).toEqual([{ to: 'u_2', name: 'Ana', until: share.until }])
      expect(server.backend.picked).toEqual([
        { device, share: share.id, to: 'u_2', until: share.until },
      ])
      // The server's refusal is a rejection in its words, and the link stays up.
      server.backend.refusesPicks = 'the person’s Tade is not running'
      await expect(uplink.picks({ share: share.id, to: null })).rejects.toThrow(
        'the person’s Tade is not running',
      )
      expect(client.status).toBe('open')
    })

    it('a place that shares nothing through its server is asked no reader’s read', async () => {
      let up: PlaceUplink | null = null
      const { device } = await linked(undefined, {
        linked: (given) => {
          up = given
        },
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
      })
      await until(() => server.backend.places.has(device) && up !== null, 'the place held')
      expect(server.backend.places.get(device)?.share).toBeUndefined()
      expect((up as unknown as PlaceUplink).shares).toBeUndefined()
      // Nor is it told the server's people: it keeps no share there to hand to them.
      expect((up as unknown as PlaceUplink).picks).toBeUndefined()
    })

    it('a place that shows no agent is asked for none', async () => {
      const { device } = await linked(undefined, {
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
      })
      await until(() => server.backend.places.has(device), 'the place held')
      expect(server.backend.places.get(device)?.view).toBeUndefined()
    })

    it('a place that takes no words is handed none', async () => {
      const { device } = await linked(undefined, {
        act: async () => ({ outcome: null, again: false, refused: 'no verbs here' }),
      })
      await until(() => server.backend.places.has(device), 'the place held')
      expect(server.backend.places.get(device)?.tell).toBeUndefined()
    })

    it('stops for good when its device is revoked, rather than trying again', async () => {
      const { device } = await linked()
      await server.link.revoke(device)
      await until(() => client.status === 'revoked', 'revoked')
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(client.status).toBe('revoked')
    })

    it('gives its own link up: revoked at the server, and gone when asked again', async () => {
      const { device } = await linked()
      expect(await client.leave()).toBe('left')
      await until(() => client.status === 'revoked', 'revoked')
      expect(server.link.devicesOf('u_1').find((one) => one.id === device)?.revoked).toBe(true)
      expect(await client.leave()).toBe('gone')
    })
  })
}

/** The one client there is, as the suite makes it. */
export const makeLinkClient: ClientMaker = (opts) =>
  new LinkClient({ ...opts, backoff: () => 50, onState: (state) => opts.onState(state) })
