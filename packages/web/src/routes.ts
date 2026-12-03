import {
  CONNECT_FLOWS,
  CONNECT_SOURCES,
  type ConnectBack,
  type ConnectPress,
  type ConnectSource,
  HOOK_SOURCES,
  type HookSource,
} from '@tade/core'
import { SAYINGS } from './asked.ts'
import { PUSHINGS } from './pushed.ts'
import type { Scope, Surface } from './surface.ts'
import { VERBS } from './verbs.ts'

// Every path the away view answers, as a table.
//
// **Read-only is enforced by absence, and this table is where somebody checks
// it in forty lines.** DESIGN.md said the test should assert every entry is a
// `GET`; that test cannot pass against DESIGN.md's own Phase 1, which has a
// `POST` that mints a session and a `DELETE` that destroys one. So the
// invariant is the one the `GET`-only claim was reaching for, and it is
// stronger for being sayable:
//
//   **No route in `ROUTES` mutates a project or a task.**
//
// The non-`GET` entries are *session lifecycle* — this browser's own
// credential, created, destroyed and proved with its passkey — and
// `test/routes.test.ts` asserts the set of them is exactly `LIFECYCLE`, by
// name. Another fails that test until somebody puts it in the set
// deliberately, which is the conversation the claim was for.
//
// **And the acting routes are not in it.** They are `ACTS`, a second table
// built from `VERBS`, and `routesFor` adds them only where
// `surfaces.web.acting` says so — so with that setting off there is no path to
// mutate a task at all, and `ROUTES` is still the forty lines somebody checks
// read-only against. That is Phase 1's guarantee kept rather than replaced: it
// was never "this program cannot act", it was "nothing here can", and absence
// is still how it is enforced.
//
// What is **not** here, in any table, matters as much as what is: no route
// grants anything, no route publishes anything, no route starts an agent —
// but the owner's `take`, which makes queued work the window starts by its own
// rule (`taken.ts`) — no route takes a path, and no route reaches
// the `ToolHost`, and no route reads or writes a setting — a phone changes one
// in the window's own Settings, drawn in the full view. A path that is not in
// the table is a `404` and not a `403` — an off capability is not a thing to
// probe — so the absences cost nothing to keep.

/** One route: how it is reached, what it needs, and what it is allowed to do. */
export interface Route {
  method: 'GET' | 'POST' | 'DELETE'
  /** The path, with `:name` for one segment. */
  path: string
  /**
   * Whether this route owns everything under its path.
   *
   * True of exactly one route — the static files — and `test/routes.test.ts`
   * says so. It is not a traversal risk, because what the handler does with
   * the rest of the path is **look it up in a map of the files that exist**:
   * `/assets/../../config.yaml` reaches a `Map.get` that answers nothing, not
   * a filesystem call that has to refuse it. A traversal here is not refused,
   * it is unrepresentable.
   */
  under?: true
  /** What this route is called, in the journal and in a test's words. */
  name: string
  /** The scope a device needs. Nothing in `ROUTES` needs more than `read`. */
  needs: Scope
  /**
   * The verb this route is, where it is one of `ACTS`.
   *
   * The name is in the path and could be read back out of it; it is carried
   * instead, because a handler that parsed a verb out of a URL is a handler
   * one route change away from accepting a verb nobody declared. Here it is
   * the table that holds the name, and `VERBS` is the closed list it came
   * from.
   */
  verb?: string
  /**
   * What about notifications this route changes, where it is one of `PUSHES`.
   *
   * Carried rather than read back out of the path, for the reason `verb` and
   * `says` are. A route has exactly one of the three and never two, and
   * `test/routes.test.ts` says so.
   */
  notifies?: string
  /**
   * The thing this route says to the conversation, where it is one of `ASKS`.
   *
   * Carried rather than read back out of the path, for the reason `verb` is: a
   * handler that parsed a name out of a URL is a handler one route change away
   * from accepting a name nobody declared. A route has one or the other and
   * never both — a verb reaches a `WebActing` method and this reaches a
   * `WebAsking` one, and `test/routes.test.ts` says so.
   */
  says?: string
  /** Whether it is the one route that carries an answer to another machine (`answer-there.ts`). */
  answersThere?: true
  /** Whether it is the one act on a terminal (`shells.ts`). */
  shells?: true
  /**
   * What this route is of the window shared with a phone that draws it
   * (`windowed.ts`), where it is one of `WINDOW`: the `look` a full view sends
   * as it opens and renews, or the one `act` that carries an intent back.
   * Carried rather than read back out of the path, for the reason `verb` is.
   */
  windows?: 'look' | 'act'
  /**
   * Whether it changes anything at all. Mutations carry the cross-site layers:
   * an exact `Origin`, JSON only, and the session's own token.
   */
  mutates: boolean
  /**
   * Whether it is the route that mints a session, and so cannot present one.
   *
   * Exactly one route may be this, and `test/routes.test.ts` says which. It is
   * not an exemption from the guard — the `Host`, `Origin`, `Sec-Fetch-Site`,
   * content-type and rate-limit layers all still apply — it is the fact that
   * there is no session or token yet to check, because this is the request
   * that creates them. What authorises it is the keypress at the machine.
   */
  opens?: true
  /** Whether it may be answered with no session: the bootstrap, and a delivery (`rings`). */
  public?: true
  /**
   * The source whose deliveries this route takes, where it is one of `HOOKS`.
   *
   * Carried rather than read back out of the path, for the reason `verb` is.
   * The guard answers such a route on the public listener alone and asks none
   * of a browser's layers of it, because no browser sends one: what
   * authenticates a delivery is its signature (`hooked.ts`).
   */
  rings?: HookSource
  /**
   * Whether only this machine may reach it: the loopback listener and a
   * loopback `Host` (`thisMachine`), which from anywhere else is a person over
   * SSH. Everywhere else it is the `404` of a path nobody built — the public
   * listener above all, which is the internet through Caddy.
   *
   * `presence` is the first: an owner's link saying the person is at another
   * of their screens, which an owner session could only ever say through here.
   * The guided page that connects a source and its presses (`CONNECTS`) are
   * the others, so that a page like that is one word in its route rather than
   * a rule somebody remembers.
   */
  here?: true
  /**
   * What this route is in connecting a source
   * (`connected.ts`), where it is one of `CONNECTS`: the guided `page`, one
   * `press` on it — each answered on this machine's door with no session, a
   * press there carrying a connect ticket instead (`connect-tickets.ts`), and
   * to a paired device on any other under its session — or where the
   * source sends the browser `back`, answered on any door and only for the
   * one-time word a press minted.
   */
  connects?: 'page' | 'press' | 'back'
  /** The source a press or a callback is about, carried for the reason `rings` is. */
  source?: ConnectSource
  /** Which press it is, where it is one: carried, so nothing reads it back out of the name. */
  press?: ConnectPress
  /** Which callback it is, where the source sends the browser back. */
  back?: ConnectBack
  /**
   * Whether this path is answered with the shell.
   *
   * `assets.ts` asks the table rather than keeping its own list of the document
   * paths, because two lists of the same thing is a screen that deep-links to a
   * `404` on the day somebody adds one to only the other.
   */
  document?: true
  /** Whether its document may ask for the microphone: the Desk's alone, for a spoken message. */
  hears?: true
  /**
   * The document this path is answered with, where it is not the shell: the
   * Desk at `/next` (`assets/next/`), a page of its own beside today's.
   */
  page?: string
}

/** A path answered with the shell: one `GET`, public, carrying no data. */
function shellAt(path: string, name: string): Route {
  return { method: 'GET', path, name, needs: 'read', mutates: false, public: true, document: true }
}

export const ROUTES: readonly Route[] = [
  // **The page's two screens, both answered with the same bytes**: the
  // overview and pairing (§10 T5 of the Duo plan — everything else is a panel
  // of the window, in the full view at `/draw/`). Public, and the thing that
  // makes that safe is that the shell carries no data at all: it is a script
  // that asks `/api/snapshot`, and that route is a `401` without a session.
  // `test/server.test.ts` asserts the bytes of every public answer contain
  // nothing of the projection.
  //
  // Enumerated rather than matched with a wildcard: a wildcard would make this
  // table stop being the list of what the away view answers — which is the
  // thing somebody checks read-only against in forty lines — and it would turn
  // every mistyped path, an old bookmark of a page that went among them, into
  // a page that loads and then says it knows nothing, instead of the `404` it
  // is.
  shellAt('/', 'shell'),
  shellAt('/pair', 'pair page'),
  // **The Desk, beside today's page** until it takes its place: its own
  // document with its own files (`assets/next/`), and one path — what is
  // picked and filtered is in the query, which this machine never reads.
  // Public like the shell and for the same reason: it carries no data.
  {
    method: 'GET',
    path: '/next',
    name: 'desk',
    needs: 'read',
    mutates: false,
    public: true,
    page: 'next/index.html',
    hears: true,
  },
  // The service worker, at the root because that is what decides its scope: a
  // worker is only allowed to control paths under the folder it was served
  // from, so one served out of `/assets/` could never answer for `/`. Public
  // like the shell and for the same reason — it is the shell's own file list
  // and a version, and it can draw nothing.
  //
  // Not a `document`: it is answered with the worker rather than with
  // `index.html`, and `assets.ts` asks that flag to decide which. Not an
  // asset either, because what is served here is the file in the folder with
  // a line of JSON in front of it (`installable.ts`).
  {
    method: 'GET',
    path: '/sw.js',
    name: 'worker',
    needs: 'read',
    mutates: false,
    public: true,
  },

  // The stylesheet and the script. Public for the same reason the shell is:
  // they carry no data, and everything they draw they have to ask a route
  // that needs a session for.
  {
    method: 'GET',
    path: '/assets',
    name: 'assets',
    needs: 'read',
    mutates: false,
    public: true,
    under: true,
  },

  // The window's own drawing code, for a browser that draws the window itself
  // (the full view, `drawing.ts`): the document whose import map resolves it at
  // `/draw/`, and the modules under a version. Public like the assets and for
  // the same reason — it is Tade's own source, the same for everybody, and
  // everything it draws it is handed by a route that needs a session.
  {
    method: 'GET',
    path: '/draw',
    name: 'drawing',
    needs: 'read',
    mutates: false,
    public: true,
    under: true,
  },

  // Pairing: the one route that mints a credential, and the one route with no
  // credential to present.
  {
    method: 'POST',
    path: '/api/pair',
    name: 'pair',
    needs: 'read',
    mutates: true,
    opens: true,
    public: true,
  },

  // Everything that carries data. Each one a session, every time.
  { method: 'GET', path: '/api/snapshot', name: 'snapshot', needs: 'read', mutates: false },
  // The live stream. A `GET` like every other read, and the one route whose
  // answer stays open — which is why `server.ts` answers a *reopened* dead
  // session here with `204` rather than `401`: a non-200 kills an
  // `EventSource` permanently, and `204` is how a browser is told to stop
  // retrying rather than hammering a port it will never get into.
  { method: 'GET', path: '/api/stream', name: 'stream', needs: 'read', mutates: false },
  // **The conversation with Tade before a line the page holds** (`earlier.ts`),
  // read as somebody scrolls up past what the snapshot carries, so every line
  // of it can be read here. Asking may make the window read its record further back, which
  // is the window's own scrollback and changes nothing about the work.
  { method: 'GET', path: '/api/chat', name: 'chat', needs: 'read', mutates: false },
  // **Something found in the whole of it, and the record read around what was
  // found** (`finding.ts`): the same lines, cleaned the same way, for the same
  // devices. Nothing is held and nothing about the work changes.
  { method: 'GET', path: '/api/chat/find', name: 'chat find', needs: 'read', mutates: false },
  { method: 'GET', path: '/api/chat/page', name: 'chat page', needs: 'read', mutates: false },
  // **One agent, read while somebody is looking at it.** A `GET`, like every
  // other read, and it changes nothing about the work: what asking does is
  // tell the window that a device is still looking, which is what keeps it
  // reading that lane (`web-lanes.ts`) — and a page that stops asking stops
  // that within a beat or two. The screen's rows are cleaned at the boundary
  // (`screen.ts`), for every device alike.
  {
    method: 'GET',
    path: '/api/agent/:project/:task',
    name: 'agent',
    needs: 'read',
    mutates: false,
  },
  // **One agent's menu, read when somebody opens it** (`agent-menu.ts`): the
  // window's own list of what may be done to it, each item with why not where
  // it cannot be done now, cut to what this device may ask. A `GET`, and it
  // changes nothing: every press on it is its own verb, through the act gate.
  {
    method: 'GET',
    path: '/api/agent/:project/:task/menu',
    name: 'agent menu',
    needs: 'read',
    mutates: false,
  },
  // **One agent's own words and work** (`work.ts`): a page of events before or
  // after a number, what comes after one as a stream, and a piece of one long
  // text. Out of its harness's own record, read by position on a thread of its
  // own and cleaned there; nothing is kept, and nothing about the work changes.
  {
    method: 'GET',
    path: '/api/agent/:project/:task/work',
    name: 'agent work',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/agent/:project/:task/work/stream',
    name: 'agent work stream',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/agent/:project/:task/work/at/:n',
    name: 'agent work text',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/agent/:project/:task/work/find',
    name: 'agent work find',
    needs: 'read',
    mutates: false,
  },
  // A picture the person sent to that agent (`sent-picture.ts`): by where it was
  // said, looked up in the agent's record and never a path, and only one Tade
  // itself kept for it. Never for a machine that links here.
  {
    method: 'GET',
    path: '/api/agent/:project/:task/work/picture/:id',
    name: 'agent work picture',
    needs: 'read',
    mutates: false,
  },
  // **The documents this machine's work produced** (`documents.ts`): the list,
  // one read a bounded piece at a time, and a picture one of them shows. Asked
  // by task and name and never by path, cleaned like an agent's work, and they
  // change nothing: deciding about one is its own verb, through the act gate.
  { method: 'GET', path: '/api/documents', name: 'documents', needs: 'read', mutates: false },
  {
    method: 'GET',
    path: '/api/document/read',
    name: 'document piece',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/document/picture',
    name: 'document picture',
    needs: 'read',
    mutates: false,
  },
  // What a project's work has come to: changes, commits, checks and their logs,
  // reviews and files (`trees.ts`). Every kind is a read, and none is an act.
  { method: 'GET', path: '/api/tree/:kind', name: 'tree', needs: 'read', mutates: false },
  // The plain screens: settings, usage, notes and the like (`plain.ts`), each
  // read when it is opened. A person's device's, and never another machine's.
  { method: 'GET', path: '/api/plain/:page', name: 'plain', needs: 'read', mutates: false },
  // **The terminals of this machine** (`shells.ts`): which there are, one
  // followed while it is open, and what is further back in it. A person's
  // device's, and never another machine's; typing into one is `SHELL`'s.
  { method: 'GET', path: '/api/shells', name: 'shells', needs: 'read', mutates: false },
  { method: 'GET', path: '/api/shell/stream', name: 'shell stream', needs: 'read', mutates: false },
  { method: 'GET', path: '/api/shell/lines', name: 'shell lines', needs: 'read', mutates: false },
  // Whether this machine can hear, and why not (`voice.ts`). It listens to nothing.
  { method: 'GET', path: '/api/voice', name: 'voice', needs: 'read', mutates: false },
  {
    method: 'GET',
    path: '/api/there/tree/:machine/:kind',

    name: 'tree there',
    needs: 'read',
    mutates: false,
  },
  // The same of another machine's, read there (`documents-there.ts`).
  {
    method: 'GET',
    path: '/api/there/documents/:machine/:kind',
    name: 'documents there',
    needs: 'read',
    mutates: false,
  },
  // **The same of an agent on another machine** (`work-there.ts`): read there,
  // over the link this machine holds as its owner, and passed on. Never asked
  // of a machine that links here, and never by another machine.
  {
    method: 'GET',
    path: '/api/there/agent/:machine/:project/:task/work',
    name: 'agent work there',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/there/agent/:machine/:project/:task/work/at/:n',
    name: 'agent work text there',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/there/agent/:machine/:project/:task/work/find',
    name: 'agent work find there',
    needs: 'read',
    mutates: false,
  },
  // **One of the orchestrator's calls' whole answer, read when somebody opens
  // it** (`answered.ts`): out of the orchestrator's record. A conversation's
  // rows say whether a call answered and carry none of it, so nothing is cut
  // and nothing is held for a row nobody opens.
  {
    method: 'GET',
    path: '/api/talk/answer/:call',
    name: 'talk answer',
    needs: 'read',
    mutates: false,
  },
  // A picture said with a message, to be drawn under it (`handed.ts`): by the id
  // its row carries, looked up in the conversation and never part of a path.
  {
    method: 'GET',
    path: '/api/talk/file/:id',
    name: 'talk file',
    needs: 'read',
    mutates: false,
  },
  { method: 'GET', path: '/api/devices', name: 'devices', needs: 'read', mutates: false },
  // **The scorecards, read while somebody has the page open** (`evaluationsFor`).
  // A `GET` that changes nothing.
  { method: 'GET', path: '/api/evaluations', name: 'evaluations', needs: 'read', mutates: false },

  // Signing out. A mutation, because it destroys a credential — and **its own
  // only**: revoking another device is the window's, which is the rule that
  // keeps one stolen phone from disconnecting the others while it works.
  {
    method: 'DELETE',
    path: '/api/devices/:id',
    name: 'sign out',
    needs: 'read',
    mutates: true,
  },

  // **This device's passkey: a challenge, and its answer** (`passkeyed.ts`).
  // Lifecycle like the two above — this browser's own credential, made in the
  // minutes after pairing and used before acting from the public name — and
  // `read`, because proving it may act cannot itself need the proof. A
  // mutation, so the token and the exact `Origin` are asked like any other.
  {
    method: 'POST',
    path: '/api/passkey/challenge',
    name: 'passkey challenge',
    needs: 'read',
    mutates: true,
  },
  {
    method: 'POST',
    path: '/api/passkey/answer',
    name: 'passkey answer',
    needs: 'read',
    mutates: true,
  },

  // **Somebody is at another of their screens** (`presence.ts`): an owner's
  // link saying how long ago a key was pressed there, so nothing buzzes a
  // phone while the person sits at the Mac. Lifecycle like the passkey — this
  // device's own word about the person holding it, written to no file and
  // touching no project — and only on this machine's own door (`here`), which
  // is the one door an owner session can be used at, but for a paired
  // phone, which may say it from any door.
  {
    method: 'POST',
    path: '/api/presence',
    name: 'presence',
    needs: 'read',
    mutates: true,
    here: true,
  },

  // **Another machine of the person's is up, or closing** (`seen.ts`): its
  // link's beat while its window is open, and its goodbye as that window
  // quits, so this machine knows the Mac closed rather than guessing from a
  // silence. Lifecycle like `presence`, and for its reasons: a machine link's
  // word about itself, under the label it paired with, touching no project —
  // or a paired phone's, which may say it of itself.
  {
    method: 'POST',
    path: '/api/seen',
    name: 'seen',
    needs: 'read',
    mutates: true,
    here: true,
  },

  // **This device's own page is in front of somebody** (`looking.ts`): any
  // paired device, from any listener, and only ever about what *it* is sent —
  // the push sender reads it for that device and no other. Lifecycle for the
  // reason `presence` is: the device's word about the person holding it,
  // written to no file and touching no project.
  { method: 'POST', path: '/api/looking', name: 'looking', needs: 'read', mutates: true },
]

/**
 * The routes that are not `GET` in `ROUTES`, by name.
 *
 * Written out here rather than computed in the test, so that adding one is a
 * line in this file next to the argument for it. All are session lifecycle —
 * minting one, ending one, its passkey, an owner saying the person is at
 * another of their screens, and a device saying its own page is being looked
 * at — and none touches a project or a task.
 */
export const LIFECYCLE = [
  'pair',
  'sign out',
  'passkey challenge',
  'passkey answer',
  'presence',
  'seen',
  'looking',
] as const

/**
 * The acting routes: **one path per verb**, and the table is `VERBS`.
 *
 * A path each rather than one `/api/act/:verb`, so there is no handler anywhere that takes a name and dispatches
 * on it: a name that is not in `VERBS` has no path, and a path that has no
 * route is a `404`.
 */
export const ACTS: readonly Route[] = VERBS.map((verb) => ({
  method: 'POST' as const,
  path: `/api/act/${verb.name}`,
  name: `act ${verb.name}`,
  needs: verb.needs,
  mutates: true,
  verb: verb.name,
}))

/**
 * A command an agent on another machine waits on, answered from this page
 * (`answer-there.ts`): built only where acting is on, and asked what an answer
 * here is asked. Not a verb: nothing here is changed by it.
 */
export const ANSWERS_THERE: readonly Route[] = [
  {
    method: 'POST',
    path: '/api/there/answer',
    name: 'answer there',
    needs: 'steer',
    mutates: true,
    answersThere: true,
  },
]

/**
 * The asking routes: **one path per thing a device may say**, and the table is
 * `SAYINGS`.
 *
 * A third table and not two more entries in `ACTS`, for the reason
 * `asking.ts` gives: a verb is a target plus the state it expects, and a
 * message has no target. They need a different scope (`ask`), a different
 * setting (`surfaces.web.orchestrator`) and a different interface, so folding
 * them in would mean `ACTS` carrying a row whose `verb` reaches no `WebActing`
 * method — which is exactly the shape `carryOut` answers with a `404`.
 *
 * A path each rather than one `/api/ask/:what`, so there is no handler that
 * takes a name and dispatches on it: a name that is not in `SAYINGS` has no
 * path, and a path that has no route is a `404`.
 */
export const ASKS: readonly Route[] = [...Object.keys(SAYINGS), 'file', 'voice'].map((name) => ({
  method: 'POST' as const,
  path: `/api/ask/${name}`,
  name: `ask ${name}`,
  // All are `ask`: stopping the turn you started is part of starting one, and a
  // file handed over (`handed.ts`) is part of the message that will name it —
  // as something said out loud (`voice.ts`) is of the words it becomes.
  needs: 'ask' as Scope,
  mutates: true,
  says: name,
}))

/**
 * The notification routes: **one path per thing a device may ask about being
 * told**, and the table is `PUSHINGS`.
 *
 * A fourth table, and the one whose subject is not the work at all: a
 * subscription is this browser saying where to reach it, which is the category
 * `LIFECYCLE` is. It is a second table rather than two more entries there
 * because it has **a setting of its own** — and in this package a setting is
 * enforced by a table that is not built when it is off, so that a crafted call
 * is the `404` of a path nobody built rather than a `403` naming a setting.
 *
 * `read` and no more, which is the scope the whole table is at: being told
 * that two things want you reveals nothing this device could not already read.
 * The trusted-origin layer the guard applies above `read` is therefore not
 * reached, and is re-asked in `admitPush` instead with the argument for why —
 * a read-only credential that crossed a network in the clear must not buy an
 * outbound request.
 *
 * `/api/notify/...` and deliberately **not** `/api/push`, which
 * `test/routes.test.ts` keeps out of every table: that one is a git push, and
 * two meanings of one word in a route table is the ambiguity somebody resolves
 * by guessing.
 */
export const PUSHES: readonly Route[] = Object.keys(PUSHINGS).map((name) => ({
  method: 'POST' as const,
  path: `/api/notify/${name}`,
  name: `notify ${name}`,
  needs: 'read' as Scope,
  mutates: true,
  notifies: name,
}))

/**
 * What only an owner may do, and only at this machine's own door: another
 * machine's Tade carrying its setup here (`carried.ts`), asking what to run
 * here to be shown one of its agents (`attached.ts`), asking what the person
 * missed while away (`since.ts`), sharing the person's notes
 * (`shared-notes.ts`), what this machine is (`machine.ts`), work handed
 * here to start (`taken.ts`), and a project moved here (`opened.ts`).
 *
 * A table of its own because each is the SSH key's: the
 * carry writes the config beyond `settingReach`'s `open` tier — preferences,
 * files and, on a press, keys — and so is the one exception to "no route
 * reaches a credential", and the attach line is the one answer that is a way
 * into a lane, and the take the one route that makes work; `test/routes.test.ts`
 * names each rather than lets one slip. What
 * makes them no wider than what already was is who may use them: an owner
 * session, which is the SSH key's (`owner.ts`), on the loopback listener for a
 * loopback `Host` (`here`), which from anywhere else is that same SSH
 * connection — and whoever holds the key can already edit `config.yaml` and
 * attach to a lane over it. No setting turns them on, because none would add
 * anything: each is answered where the window wired it, and the `404` of a
 * path nobody built to anybody with no session on every other door.
 *
 * **And a paired device**, on every one of them, on any door: presence, the
 * carry, the attach line, the catch-up, sharing notes, where each project is,
 * what this machine is, a document, a tool that reads, its public name's
 * records, taking work, opening a project and connecting a source. Every
 * paired device is the person's own — their phone is the screen they can pull
 * the plug on, so it may do what their SSH key may — and off this machine's
 * door it is asked what acting asks, a trusted origin and the passkey.
 * Revoking it is read at every request.
 */
export const OWNED: readonly Route[] = [
  {
    method: 'POST',
    path: '/api/carry',
    name: 'carry',
    needs: 'read',
    mutates: true,
    here: true,
  },
  {
    method: 'POST',
    path: '/api/attach',
    name: 'attach',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What the person missed while they were away (`since.ts`): a read, folded
  // over this machine's journal from the last moment it counted them present.
  // A `POST` and `here` like its neighbours — an owner's, through SSH — and it
  // changes nothing; it is here rather than in `ROUTES` because it is read
  // from the cursor an owner's presence wrote, which no phone carries.
  {
    method: 'POST',
    path: '/api/since',
    name: 'since',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // The person's notes shared with the machine that asks (`shared-notes.ts`):
  // what it gives is written into this home's `memory.jsonl`, which every
  // agent here is told — so an owner's, as an edit to that file over SSH is.
  {
    method: 'POST',
    path: '/api/notes/share',
    name: 'share notes',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Every machine's journal shared with the machine that asks (`shared-feeds.ts`):
  // what it gives is kept as a copy in this home, apart from this machine's own
  // journal and checked against each feed's hash chain; what it asks for is
  // this machine's journal and the copies it holds — so an owner's, as an edit
  // to a file in this home over SSH is.
  {
    method: 'POST',
    path: '/api/feeds/share',
    name: 'share feeds',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Another machine's whole projection, told here in pieces (`projection-told.ts`):
  // kept as a copy in this home for this machine's page to draw that machine —
  // so an owner's, as an edit to a file in this home over SSH is.
  {
    method: 'POST',
    path: '/api/projection',
    name: 'projection',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // One orchestrator conversation on every machine (`shared-conversation.ts`):
  // what it gives is kept as a copy in this home, apart from this machine's
  // own record and checked against the chain over its lines; what it asks for
  // is this machine's conversation; and the turn lease this machine keeps as
  // the hub — so an owner's, as an edit to a file in this home over SSH is.
  {
    method: 'POST',
    path: '/api/conversation',
    name: 'conversation',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Another machine of the person's acting here through this machine's own
  // gate (`shared-acts.ts`): what it reaches is what this machine's own
  // orchestrator reaches, which the SSH key to this box reaches already.
  {
    method: 'POST',
    path: '/api/acts',
    name: 'acts',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What this machine's orchestrator wants done on a machine that links here,
  // which this one can never call: handed over when that one asks.
  {
    method: 'POST',
    path: '/api/acts/outbox',
    name: 'acts outbox',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What is said on another of the person's machines, whose one conversation
  // with the orchestrator this machine owns (`hub-words.ts`): words it may
  // already say on this machine's tab there, kept here until they are said.
  {
    method: 'POST',
    path: '/api/hub/words',
    name: 'hub words',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // A press on another machine's row from this door's page — the Mac's agent
  // on ipax's — put in the outbox for that machine and answered once it ran it
  // through its own gate (`pressed-there.ts`): the person's own device's, as
  // every other machine's row on the page is.
  {
    method: 'POST',
    path: '/api/there/press',
    name: 'press there',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Where each project is checked out here and the branches its work is on
  // (`repositories.ts`): a path on this machine, which no phone reads, for the
  // fetch another machine of the person's makes over the same SSH. A read.
  {
    method: 'POST',
    path: '/api/repositories',
    name: 'repositories',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // One project as this machine's window draws it (`side.ts`): its agents,
  // its queued work, its schedules and requests, what changed in its checkout,
  // its files, its notes and where it is — what another of the person's
  // machines draws that project from, as its own. A read, with paths in it.
  {
    method: 'POST',
    path: '/api/side',
    name: 'side',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What is on disk in one of those projects, pressed there (`disk.ts`): a
  // file, a change with what git says of it, or its branches — the one
  // owner's route that takes a path, confined by the window to the tree the
  // side was drawn from. A read.
  {
    method: 'POST',
    path: '/api/disk',
    name: 'disk',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What this machine is, for another of the person's that links to it
  // (`machine.ts`): its version, its public name's health, its own problems,
  // its schedules' looks and its documents. One of its documents, as text
  // (`document.ts`). And one of its extension tools that only reads, run with
  // its own settings (`tool-read.ts`). Each a read an `ssh` already allows.
  {
    method: 'POST',
    path: '/api/machine',
    name: 'machine',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Tade started again on the code on disk now (`restarted.ts`), from the
  // page's restart bar: what the SSH key that started it may do. A press that
  // would stop lanes is answered with how many and does nothing, so stopping
  // work is a second press on the number somebody was shown.
  {
    method: 'POST',
    path: '/api/restart',
    name: 'restart',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // The orchestrator alone started again on what it is signed in as now
  // (`restarted.ts`): what `/login` on this machine's tab elsewhere ends in.
  // Smaller than a restart, which the same key may ask for; no lane stops.
  {
    method: 'POST',
    path: '/api/orchestrator/restart',
    name: 'orchestrator restart',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // The orchestrator's own sign-in, driven from the person's own phone
  // (`signing-in.ts`): `/login` typed on the away view's line, carried out on
  // this machine in a lane of the window's, the phone typing the code back.
  {
    method: 'POST',
    path: '/api/orchestrator/sign-in',
    name: 'orchestrator sign-in',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Settings › Accounts for every machine of the person's (`accounts.ts`):
  // this machine's sign-ins and the presses on them, or another machine's,
  // asked over this one's link to it as its owner. What the SSH key that
  // reaches each machine may do there.
  {
    method: 'POST',
    path: '/api/accounts',
    name: 'accounts',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What another machine of the person's has, told here (`inventory-told.ts`):
  // its sign-ins and keys by name and digest, kept as a copy in this home so
  // a guided setup run here can walk it. A file written in this home, which
  // an edit over the same SSH already is; nothing in the journal.
  {
    method: 'POST',
    path: '/api/inventory',
    name: 'inventory',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // What one of this machine's watches has already found (`watch-seen.ts`):
  // its keys and its cursor, for another machine of the person's taking back
  // a watch it left here, so nothing this machine acted on is offered twice.
  // A read of what `watch_found` wrote here, which an `ssh` already allows.
  {
    method: 'POST',
    path: '/api/watch/seen',
    name: 'watch seen',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Whose each duty is, where one repository is a project on several of the
  // person's machines (`duties.ts`): a claim can make a watch here hold off,
  // which an edit to this box's config over SSH could do too.
  {
    method: 'POST',
    path: '/api/duties',
    name: 'duties',
    needs: 'read',
    mutates: true,
    here: true,
  },
  {
    method: 'POST',
    path: '/api/document',
    name: 'document',
    needs: 'read',
    mutates: true,
    here: true,
  },
  {
    method: 'POST',
    path: '/api/tool',
    name: 'tool',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // The records this machine's public name needs, looked at now (`records.ts`):
  // what `tade host domain` says here, asked only while somebody there has its
  // Settings › Remotes open, because the look is asking the world. A read.
  {
    method: 'POST',
    path: '/api/records',
    name: 'records',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Work another machine of the person's hands this one (`taken.ts`): made
  // queued work in one of its projects, which the window here starts by its
  // own rule. The one route that makes work — what `ssh` here and `tade run
  // start` in that shell already allow the same key.
  {
    method: 'POST',
    path: '/api/take',
    name: 'take',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // A project another machine of the person's is moving here (`opened.ts`):
  // cloned with this machine's own credentials where it is not checked out
  // yet, and opened through the window's own door — what `ssh` here and
  // `git clone` already allow the same key.
  {
    method: 'POST',
    path: '/api/open',
    name: 'open',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // A source's guided page as it stands, and one press on it (`connected.ts`):
  // for another machine of the person's whose browser cannot reach this one's
  // own `/connect`, because its link ends in a socket no browser opens. What
  // the SSH key could already do here: edit `config.yaml`.
  {
    method: 'POST',
    path: '/api/connect',
    name: 'connect',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // This machine's away view, for a tab of another machine's AWAY VIEW panel
  // (`away-there.ts`): a look, a code written as `tade web pair` writes one, a
  // device signed out, every one — what the SSH key already does here with
  // `tade web pair`, `tade web devices` and `tade web revoke`.
  {
    method: 'POST',
    path: '/api/away',
    name: 'away',
    needs: 'read',
    mutates: true,
    here: true,
  },
]

/**
 * The guided pages that connect a source (`connected.ts`):
 * the page, a press per thing it does — making the app, keeping what the
 * source's own page showed the person, installing it — and where the source
 * sends the browser back, a path apiece, and the table is each source's
 * `CONNECT_FLOWS`.
 *
 * A table of its own because none of them is anything a device asks: the page
 * and its presses are this machine's alone (`here`) and ask no session, since
 * turning a source on is `never`-tier — a press there carrying a ticket only
 * somebody running as the person was handed (`connect-tickets.ts`), because
 * loopback is every account on this machine —
 * **but a paired device**, every one of which is the person's own, is asked
 * for them on any other door under its session, as every other act of its is: its cookie and
 * token, an exact `Origin`, a trusted origin and the passkey;
 * the two callbacks are on whichever door the source was told to send the
 * browser to — the public name, or this machine's own where it has none — and
 * are answered only for a one-time word a press here minted, for that host.
 * None of them grants anything: connecting makes the forge read as the app and
 * the doorbell ring, and whose words count stay three acts in Settings ›
 * Intake. Built always, and answered only where the window wired the half
 * that knows the sources; anywhere else the `404` of a path nobody built.
 *
 * `/connect/...` and not `/api/...`, which is the page's.
 */
export const CONNECTS: readonly Route[] = [
  {
    method: 'GET',
    path: '/connect',
    name: 'connect page',
    needs: 'read',
    mutates: false,
    here: true,
    connects: 'page',
  },
  // Each source's presses and callbacks, as its flow says (`CONNECT_FLOWS`):
  // GitHub makes and installs and comes back after each, Slack makes, keeps
  // what its own page shows the person, and comes back once it is installed.
  ...CONNECT_SOURCES.flatMap((source): Route[] => [
    ...CONNECT_FLOWS[source].presses.map(
      (press): Route => ({
        method: 'POST',
        path: `/connect/${source}/${press}`,
        name: `connect ${source} ${press}`,
        needs: 'read',
        mutates: true,
        here: true,
        connects: 'press',
        source,
        press,
      }),
    ),
    ...CONNECT_FLOWS[source].backs.map(
      (back): Route => ({
        method: 'GET',
        path: `/connect/${source}/${back}`,
        name: `connect ${source} ${back}`,
        needs: 'read',
        mutates: false,
        connects: 'back',
        source,
        back,
      }),
    ),
  ]),
]

/**
 * The doorbells: **one path per source a delivery may come
 * from**, and the table is `HOOK_SOURCES`.
 *
 * A third kind of table beside `ROUTES` and the five a setting turns on, and
 * built only where a public name is (`routesFor`): a webhook is a source's
 * server reaching this one over the internet, which is what a public name is
 * for and nothing else here is. Each is answered only while its source has a
 * secret, read at the delivery (`hooked.ts`), so a source nobody connected is
 * the `404` of a path nobody built — absence is the enforcement, as it is for
 * acting. Public, because no delivery has a session; mutating, because one
 * leaves a line and makes a look; and none of the five jobs, because what it
 * does is wake a schedule and never anything a device asks for.
 *
 * `/hooks/...` and not `/api/...`, which is the page's.
 */
export const HOOKS: readonly Route[] = HOOK_SOURCES.map((source) => ({
  method: 'POST' as const,
  path: `/hooks/${source}`,
  name: `hook ${source}`,
  needs: 'read' as Scope,
  mutates: true,
  public: true as const,
  rings: source,
}))

/**
 * **The window itself, for a phone that draws its own copy** (`windowed.ts`,
 * §10 T3 of the Duo plan). The look is a read — it asks for the window's state
 * on this device's streams and changes nothing about the work, like `looking`
 * — so it is answered whatever acting says; the act is an act, asked a trusted
 * origin like every other, and built only where acting is on.
 */
export const WINDOW: readonly Route[] = [
  {
    method: 'POST',
    path: '/api/window/look',
    name: 'window look',
    needs: 'read',
    mutates: true,
    windows: 'look',
  },
  {
    method: 'POST',
    path: '/api/window/act',
    name: 'window act',
    needs: 'steer',
    mutates: true,
    windows: 'act',
  },
]

/**
 * The one act on a terminal (`shells.ts`): opened, typed into, resized, closed.
 * Asked exactly what `window act` is, which types into the same lanes, and built
 * only where acting is on.
 */
export const SHELL: readonly Route[] = [
  {
    method: 'POST',
    path: '/api/shell/act',
    name: 'shell act',
    needs: 'steer',
    mutates: true,
    shells: true,
  },
]

/**
 * The table this listener answers from, which is a fact about the config.
 *
 * Built once, when the server is made, which is why turning any of the
 * capabilities **on** waits for a restart and turning one **off** does not:
 * the table is the strongest half of each gate and the live re-read
 * (`WebActing.unlocked`, `WebAsking.unlocked`) is the half that can only
 * ever take authority away. Asymmetric in the safe
 * direction, and each setting's own words say so.
 */
export function routesFor(surface: Surface): readonly Route[] {
  return [
    ...ROUTES,
    ...(surface.acting ? [...ACTS, ...ANSWERS_THERE, ...SHELL] : []),
    ...(surface.talking ? ASKS : []),
    ...(surface.pushing ? PUSHES : []),
    ...WINDOW.filter((route) => route.windows === 'look' || surface.acting),
    ...OWNED,
    ...CONNECTS,
    ...(surface.publicName === null ? [] : HOOKS),
  ]
}

/** The route for a method and a path, and the segment it matched. */
export function routeFor(
  method: string,
  path: string,
  routes: readonly Route[] = ROUTES,
): { route: Route; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method) continue
    const params = match(route.path, path, route.under === true)
    if (params !== null) return { route, params }
  }
  return null
}

/**
 * Whether a path is one route's, and what its one parameter was.
 *
 * Segment by segment, with nothing joined onto a path: a parameter is one
 * segment of a URL, already percent-decoded, and what each route does with one
 * is look it up in something it already holds. There is no route that builds a
 * file path out of a parameter, which is why there is nothing here that has to
 * refuse `..`.
 *
 * **Every route is matched under the method it was asked for**, so a path that
 * exists under another method finds nothing and is a `404` like any other. Not
 * a `405`: the design's answer to a capability being off is `404`, and a `405`
 * would tell whoever is probing that the path is real.
 */
function match(pattern: string, path: string, under = false): Record<string, string> | null {
  const wanted = pattern.split('/')
  const got = path.split('/')
  if (under) {
    // Everything below the prefix, and never the prefix itself: `/assets` is
    // a folder and not a file, so it answers nothing.
    if (got.length <= wanted.length) return null
    return matchParts(wanted, got.slice(0, wanted.length)) === null
      ? null
      : { rest: got.slice(wanted.length).join('/') }
  }
  if (wanted.length !== got.length) return null
  return matchParts(wanted, got)
}

function matchParts(
  wanted: readonly string[],
  got: readonly string[],
): Record<string, string> | null {
  const params: Record<string, string> = {}
  for (let at = 0; at < wanted.length; at++) {
    const part = wanted[at] ?? ''
    const value = got[at] ?? ''
    if (part.startsWith(':')) {
      if (value === '') return null
      params[part.slice(1)] = value
      continue
    }
    if (part !== value) return null
  }
  return params
}
