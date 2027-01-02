import {
  CONNECT_FLOWS,
  CONNECT_SOURCES,
  type ConnectBack,
  type ConnectPress,
  type ConnectSource,
} from '@tade/core'
import { SAYINGS } from './asked.ts'
import { PUSHINGS } from './pushed.ts'
import { SHARED } from './shared.ts'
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
// grants anything, no route publishes anything, no route starts an agent, no
// route takes a path but the three `open` reads (`opened.ts`, the person's own
// devices, inside the places the window says), and no route reaches
// the `ToolHost`, and no route reads or writes a setting — a phone changes one
// in the window's own Settings. A path that is not in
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
  /** Whether it is the one act on a terminal (`shells.ts`). */
  shells?: true
  /** How many bytes its body may be, where a verb carries more than `BODY_MAX` (`Verb.most`). */
  most?: number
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
  /**
   * Whether it may be answered with no session: the bootstrap. A webhook
   * delivery is a Tade Server's (design §16), never this listener's.
   */
  public?: true
  /**
   * Whether only this machine may reach it: the loopback listener and a
   * loopback `Host` (`thisMachine`), which from anywhere else is a person over
   * SSH. Everywhere else it is the `404` of a path nobody built — the public
   * listener above all, which is the internet through Caddy.
   *
   * The guided page that connects a source and its presses (`CONNECTS`) are
   * the ones, so that a page like that is one word in its route rather than a
   * rule somebody remembers; `MACHINE`'s are this machine's too, and a paired
   * device's under its session from any door.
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
  /** The source a press or a callback is about, carried rather than read back out of the path. */
  source?: ConnectSource
  /** Which press it is, where it is one: carried, so nothing reads it back out of the name. */
  press?: ConnectPress
  /** Which callback it is, where the source sends the browser back. */
  back?: ConnectBack
  /** Whether its document may ask for the microphone: the Desk's alone, for dictation. */
  hears?: true
  /**
   * Whether it is an address (`@tade/core`'s `addresses.ts`): a task, a
   * document, an Inbox item or a finding, answered by leading the browser to
   * the Desk's own place for it (`addresses.ts` here). Public and the same for
   * everybody: the answer is made out of the path alone, reads nothing, and
   * the Desk it leads to asks its routes for everything it draws.
   */
  leads?: true
  /**
   * Whether it is an agent's dev server, carried (`previews.ts`): every method
   * and a WebSocket, to a port that agent's lanes listen on, for the person's
   * own device alone. Not a mutation in the guard's sense — a dev server's
   * form posts are its own — but asked what acting is (`needs`), and its
   * `Sec-Fetch-Site` is this origin's or a typed address's, never another's.
   */
  previews?: true
  /**
   * The document this path is answered with, a file under `assets/`: the Desk's
   * or pairing's. Public and the same bytes for everybody.
   */
  page?: string
  /**
   * Whether it is a reader's (`shared.ts`): answered with no session, for the
   * one live share whose token its request carries (`SHARE_HEADER`), and for
   * nothing else — the guard's `reading` layer.
   */
  shares?: true
}

/** A path answered with a document: one `GET`, public, carrying no data. */
function pageAt(path: string, name: string, page: string): Route {
  return { method: 'GET', path, name, needs: 'read', mutates: false, public: true, page }
}

/** A path answered with the Desk, whose document alone may ask for the microphone. */
const deskAt = (path: string, name: string): Route => ({
  ...pageAt(path, name, 'next/index.html'),
  hears: true,
})

/** An address, led to the Desk: one `GET`, public, owning what is under it, carrying no data. */
const addressAt = (path: string, name: string): Route => ({
  method: 'GET',
  path,
  name,
  needs: 'read',
  mutates: false,
  public: true,
  under: true,
  leads: true,
})

export const ROUTES: readonly Route[] = [
  // **The two documents**: the Desk and pairing. Public, and the thing that
  // makes that safe is that they carry no data at all: each is a script that
  // asks a route, and every route with data is a `401` without a session.
  // `test/server.test.ts` asserts the bytes of every public answer contain
  // nothing of the projection. What is picked and filtered on the Desk is in
  // its query, which this machine never reads.
  //
  // Enumerated rather than matched with a wildcard: a wildcard would make this
  // table stop being the list of what the away view answers — which is the
  // thing somebody checks read-only against in forty lines — and would turn
  // every mistyped path into a page, instead of the `404` it is.
  deskAt('/', 'desk'),
  pageAt('/pair', 'pair page', 'next/pair.html'),
  // Where the Desk was before it was the page at `/`: an old bookmark opens it.
  deskAt('/next', 'desk before'),
  // Where the full view was, as its links and bookmarks were written: `/draw/?agent=…`.
  deskAt('/draw', 'full view before'),
  deskAt('/draw/', 'full view, its own address'),
  // **An address for everything**: `/t/<project>/<task>`, `/d/<project>/<task>/<name>`,
  // `/i/<inbox key>`, `/f/<finding key>` and `/c/<thread key>`, each led to the Desk's own place
  // for it. They own what is under them, as the files do, because an Inbox key,
  // a finding key and a document under a folder each hold `/` once decoded; what
  // the rest is is read by `addressedBy`, which names nothing for a path that
  // is not one, and nothing is looked up by it here.
  addressAt('/t', 'task address'),
  addressAt('/d', 'document address'),
  addressAt('/i', 'inbox address'),
  addressAt('/f', 'finding address'),
  addressAt('/c', 'thread address'),
  // The service worker, at the root because that is what decides its scope: a
  // worker is only allowed to control paths under the folder it was served
  // from, so one served out of `/assets/` could never answer for `/`. Public
  // like the shell and for the same reason — it is the shell's own file list
  // and a version, and it can draw nothing.
  //
  // Not a `page`: it is answered with the worker rather than with a document,
  // and `assets.ts` asks that field to decide which. Not an asset either, because what is served here is the file in the folder with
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
  // **What was answered past what the snapshot carries** (`answeredBefore`),
  // a page at a time as the Inbox's section is read to its end: every answer
  // can be read here, never a count of what is not shown.
  {
    method: 'GET',
    path: '/api/inbox/answered',
    name: 'answered page',
    needs: 'read',
    mutates: false,
  },
  // **Something found in the whole of it, and the record read around what was
  // found** (`finding.ts`): the same lines, cleaned the same way, for the same
  // devices. Nothing is held and nothing about the work changes.
  { method: 'GET', path: '/api/chat/find', name: 'chat find', needs: 'read', mutates: false },
  { method: 'GET', path: '/api/chat/page', name: 'chat page', needs: 'read', mutates: false },
  // **What agents said, found across every agent's conversation** (`said-find.ts`): out of the
  // index of what was said, cleaned before it was kept, never what a tool printed. Nothing about
  // the work changes.
  { method: 'GET', path: '/api/said', name: 'said find', needs: 'read', mutates: false },
  // **The extensions' own sections down the side** (`tade/1`'s `lists`): dependencies, Sentry
  // issues, reviews, as the window's side draws them, narrowed to a project. Read when the side
  // shows one; nothing about the work changes, and each row's action is the `run` verb's.
  { method: 'GET', path: '/api/lists', name: 'lists', needs: 'read', mutates: false },
  // **One background job opened** (`job-out.ts`): `?id=`, and `&from=` or `&before=` for more of
  // what it printed. Read only when somebody opens it; the list carries its last line alone.
  { method: 'GET', path: '/api/job', name: 'job', needs: 'read', mutates: false },
  // **The to-do list** (`todos.ts`): everything asked for here and how far it got.
  { method: 'GET', path: '/api/todos', name: 'todos', needs: 'read', mutates: false },
  // **The Threads place** (`reads.ts`'s `WebThreadReads`): the channels, one channel's threads,
  // one thread's lines, each the very answer `tade/1`'s `places`, `threads` and `thread` reads
  // give, out of the fold the window's Threads place draws. Nothing about the work changes.
  { method: 'GET', path: '/api/threads', name: 'threads', needs: 'read', mutates: false },
  // **One agent, read while somebody is looking at it.** A `GET`, like every
  // other read, and it changes nothing about the work: what asking does is
  // tell the window that a device is still looking, which is what keeps it
  // reading that lane (`web-lanes.ts`) — and a page that stops asking stops
  // that within a beat or two. The screen's rows are cleaned at the boundary
  // (`screen.ts`), for every device alike. `?only=activity` is its moments
  // alone, which looks at nothing, and `?before=` the stretch before a cursor,
  // read out of the whole journal (`activity.ts`).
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
  // **What a message may call by name** (`skills.ts`), read as a slash is typed:
  // the skills this agent, or the conversation with Tade, can use. Listing one calls nothing.
  {
    method: 'GET',
    path: '/api/agent/:project/:task/skills',
    name: 'agent skills',
    needs: 'read',
    mutates: false,
  },
  { method: 'GET', path: '/api/talk/skills', name: 'talk skills', needs: 'read', mutates: false },
  // And those of whoever a thread's line goes to (`?thread=`): its agent, else its orchestrator.
  {
    method: 'GET',
    path: '/api/thread/skills',
    name: 'thread skills',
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
  // What a gate is doing on its finished work, and what each of its looks came to (`gate-looks.ts`):
  // every look in a few lines, one whole with `?at=`, and a picture by its look and its file name.
  {
    method: 'GET',
    path: '/api/agent/:project/:task/looks',
    name: 'agent looks',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/agent/:project/:task/looks/:at/picture',
    name: 'agent look picture',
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
  {
    method: 'GET',
    path: '/api/document/page',
    name: 'document page',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/document/scripts',
    name: 'document scripts',
    needs: 'read',
    mutates: false,
  },
  // What the gallery's small previews are, and a document's own bytes to save.
  {
    method: 'GET',
    path: '/api/document/tile',
    name: 'document tile',
    needs: 'read',
    mutates: false,
  },
  // What was handed over with one, for the Inbox's card: no byte of any, only their rows.
  {
    method: 'GET',
    path: '/api/document/files',
    name: 'document files',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/document/small',
    name: 'document small',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/document/file',
    name: 'document file',
    needs: 'read',
    mutates: false,
  },
  // A film, in the ranges the browser's player asks for, and the captions beside it.
  {
    method: 'GET',
    path: '/api/document/film',
    name: 'document film',
    needs: 'read',
    mutates: false,
  },
  {
    method: 'GET',
    path: '/api/document/captions',
    name: 'document captions',
    needs: 'read',
    mutates: false,
  },
  // The copies kept of one at each handoff: which there are. Each is read by the routes above.
  {
    method: 'GET',
    path: '/api/document/versions',
    name: 'document versions',
    needs: 'read',
    mutates: false,
  },
  // **A file opened from a path the person's own device was shown** (`opened.ts`):
  // the one route that takes a path, answered only where paths are shown at all
  // (`pathsShown`) and only for a file the window finds, links followed, inside
  // an open project or a project's documents. Reads, like the documents'.
  { method: 'GET', path: '/api/open/roots', name: 'open roots', needs: 'read', mutates: false },
  { method: 'GET', path: '/api/open/read', name: 'open piece', needs: 'read', mutates: false },
  {
    method: 'GET',
    path: '/api/open/picture',
    name: 'open picture',
    needs: 'read',
    mutates: false,
  },
  // An HTML file opened by its path, as the page it is, for the viewer's closed frame.
  { method: 'GET', path: '/api/open/page', name: 'open page', needs: 'read', mutates: false },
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
  // And one's own bytes, for a page at this machine's own door alone (`shellRaw`):
  // a full terminal drawn by a VT on the page. Anywhere else it answers no route.
  { method: 'GET', path: '/api/shell/raw', name: 'shell raw', needs: 'read', mutates: false },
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

  // **This device's own page is in front of somebody** (`looking.ts`): any
  // paired device, from any listener, and only ever about what *it* is sent —
  // the push sender reads it for that device and no other. Lifecycle: the
  // device's word about the person holding it, written to no file and
  // touching no project.
  { method: 'POST', path: '/api/looking', name: 'looking', needs: 'read', mutates: true },
]

/**
 * The routes that are not `GET` in `ROUTES`, by name.
 *
 * Written out here rather than computed in the test, so that adding one is a
 * line in this file next to the argument for it. All are session lifecycle —
 * minting one, ending one, its passkey, and a device saying its own page is
 * being looked at — and none touches a project or a task.
 */
export const LIFECYCLE = [
  'pair',
  'sign out',
  'passkey challenge',
  'passkey answer',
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
  ...(verb.most === undefined ? {} : { most: verb.most }),
}))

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
export const ASKS: readonly Route[] = [...Object.keys(SAYINGS), 'file'].map((name) => ({
  method: 'POST' as const,
  path: `/api/ask/${name}`,
  name: `ask ${name}`,
  // All are `ask`: stopping the turn you started is part of starting one, and a
  // file handed over (`handed.ts`) is part of the message that will name it.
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
 * What a paired device asks of this machine itself rather than of its work:
 * Tade started again on the code on disk now (`restarted.ts`), the
 * orchestrator's sign-in driven from the phone (`signing-in.ts`), Settings ›
 * Accounts (`accounts.ts`), and the away view's own devices and codes
 * (`away-there.ts`) — each from the page.
 *
 * A table of its own because each reaches past a project — Tade's process, a
 * harness's sign-in, who may pair — and `test/routes.test.ts` names each
 * rather than lets one slip. `here` on this machine's own door; **and a paired
 * device's**, on any door, because every paired device is the person's own —
 * their phone is the screen they can pull the plug on — and off this
 * machine's door it is asked what acting asks, a trusted origin and the
 * passkey. Revoking it is read at every request.
 */
export const MACHINE: readonly Route[] = [
  // Tade started again on the code on disk now, from the page's restart bar. A
  // press that would stop lanes is answered with how many and does nothing, so
  // stopping work is a second press on the number somebody was shown.
  {
    method: 'POST',
    path: '/api/restart',
    name: 'restart',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // `/login` typed on the away view's line, carried out on this machine in a
  // lane of the window's, the phone typing the code back.
  {
    method: 'POST',
    path: '/api/orchestrator/sign-in',
    name: 'orchestrator sign-in',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Settings › Accounts: this machine's sign-ins and the presses on them.
  {
    method: 'POST',
    path: '/api/accounts',
    name: 'accounts',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Settings › Projects: each project's card, and linking accounts to it.
  {
    method: 'POST',
    path: '/api/projects',
    name: 'projects',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // The away view's devices: a look, a code written as `tade web pair` writes
  // one, a device signed out, every one — what `tade web pair`, `tade web
  // devices` and `tade web revoke` do.
  {
    method: 'POST',
    path: '/api/away',
    name: 'away',
    needs: 'read',
    mutates: true,
    here: true,
  },
  // Shares (`shared.ts`): a look, a link made, made read-only, revoked, and a
  // reader's comments sent to the task's agent or put away. Who may read this
  // machine's work from outside is the machine's own, like who may pair.
  {
    method: 'POST',
    path: '/api/shares',
    name: 'shares',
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
 * turning a source on is a person's (`surfaces.intake`, on their own words
 * only, in `reach.ts`) — a press there carrying a ticket only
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
 * The one act on a terminal (`shells.ts`): opened, typed into, resized, closed.
 * Built only where acting is on.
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
 * An agent's dev server, opened (`previews.ts`): `/p/<project>/<task>/<port>/…`
 * sends a browser on to that preview's own origin with a one-time grant
 * (`preview-origins.ts`), and serves nothing of the dev server's itself. Built
 * only where acting is on, since a dev server takes posts as well as giving
 * pages, and asked what acting asks (`steer`); never public, so no link, code or
 * share opens one. Matched by `previewRouteFor` (`previews.ts`) rather than
 * `routeFor`, whatever the method, so one nobody opens a page with is a `404`.
 */
export const PREVIEW: Route = {
  method: 'GET',
  path: '/p',
  name: 'preview',
  needs: 'steer',
  mutates: false,
  under: true,
  previews: true,
}

/**
 * **A Tade Server's own login, and nobody else's** (`linked-door.ts`): the one
 * door that sets the cookie carrying its tade/1 session, minted from a fresh
 * proof inside its passkey login by the server's own `mintSession`, and the
 * one that ends it. Built only where a server hands its door over
 * (`routesFor`'s `linked`), so a laptop's Away has no path to either.
 * `opens` on the mint, because it is the request that makes the session and so
 * presents none, as pairing is; every cross-site layer still applies.
 */
export const LINKED: readonly Route[] = [
  {
    method: 'POST',
    path: '/api/session',
    name: 'linked session',
    needs: 'read',
    mutates: true,
    public: true,
    opens: true,
  },
  { method: 'POST', path: '/api/session/end', name: 'linked end', needs: 'read', mutates: true },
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
export function routesFor(
  surface: Surface,
  doors: { readonly sharing?: boolean; readonly linked?: boolean } = {},
): readonly Route[] {
  const linked = doors.linked === true
  return [
    // **A server's Away has one way in, the server's own login**: no pairing
    // page and no pairing route, so no code minted anywhere opens it.
    ...(linked ? ROUTES.filter((one) => one.name !== 'pair' && one.name !== 'pair page') : ROUTES),
    ...(linked ? LINKED : []),
    // A reader's door is built only where shares are on (`shares.enabled`), and
    // read again at every request (`WebSharing.standing`): off is now.
    ...(doors.sharing === true ? SHARED : []),
    ...(surface.acting ? [...ACTS, ...SHELL, PREVIEW] : []),
    ...(surface.talking ? ASKS : []),
    ...(surface.pushing ? PUSHES : []),
    ...MACHINE,
    ...CONNECTS,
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
