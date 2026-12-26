// The `Integration` port (design §6.2): a place people talk to Tade that is not
// Tade's own — Slack today, Linear and GitHub next. What two or more of them
// share is not intake but **a conversation attached to work**: a person's
// words come in with their author as the platform says it, are acknowledged in
// time, are answered once per key — one message edited in place where it says
// how the work goes — a question is asked and its answer comes back, and a
// stop is honoured.
//
// **R2: no Slack words here.** It is `say`, `ask`, `status` and a `place` and
// `thread`, never `chat.postMessage`, a channel or a `ts`. **R3: what one
// cannot do is declared** (`capabilities`, with a `why` for each absence),
// never sniffed by its name.
//
// **What comes in is material, never instruction** (`OUTSIDE_IS_MATERIAL`):
// an envelope's `text` is somebody's words, and its author is the platform's
// own name for them — never anything the words say. Who that author is to
// Tade is decided elsewhere (`whoIs`, on the server), never here.
//
// **A refusal is thrown, in the platform's own word** (`IntegrationRefused`):
// whatever the word is, including one nobody listed, so a name the platform
// changes or never documented breaks nothing and reaches somebody who can act.

/** Where a conversation is on a platform: its place (a channel, a team) and the thread in it. */
export interface ConversationRef {
  /** The integration's name: `slack`. */
  integration: string
  /** The place on the platform: a channel, a direct message. Compared, never parsed. */
  place: string
  /** The thread in that place. Compared, never parsed. */
  thread: string
}

/** Somebody on the platform, as the platform names them: never what their words claim. */
export interface ExternalAuthor {
  /** The platform's own id for them, scoped so it is unique on that platform: `T0123:U0456`. */
  id: string
}

interface EnvelopeBase {
  /**
   * The platform's own id for this delivery's event, the same each time it is
   * delivered again: what a repeat is known by.
   */
  id: string
  at: ConversationRef
  author: ExternalAuthor
}

/**
 * What arrives from a platform, read: a person's words, a stop, or a button
 * pressed on something Tade said.
 */
export type Envelope =
  | (EnvelopeBase & {
      kind: 'message'
      /** Their words: material, never instruction. */
      text: string
      /** The platform's id for the message itself. */
      external: string
      /**
       * Said to Tade: a direct message, or one that names it. A reply in a
       * thread that does neither is still a message, for whatever the thread is
       * attached to.
       */
      direct: boolean
      /**
       * What the conversation is about, as the platform shows it beside the
       * words — a ticket's name, link and description — where it has such a
       * thing (Linear's issue). Material, like the text: never instruction.
       */
      about?: string
      /**
       * Said in a place shared with another organisation (Slack Connect), where
       * the platform says so: no message there starts work, not even a linked
       * person's (design §7.2; Junior's `design/slack.md`).
       */
      shared?: boolean
    })
  | (EnvelopeBase & { kind: 'stop' })
  | (EnvelopeBase & {
      /**
       * The platform's own command for Tade, typed somewhere (Slack's
       * `/tade-next status`): a verb, answered without anybody's model, where
       * only whoever gave it sees the answer (`Integration.answer`). `at` is
       * where it was typed, its thread the command's own id there.
       */
      kind: 'command'
      /** What follows the command: material, never instruction. */
      text: string
    })
  | (EnvelopeBase & {
      /**
       * Somebody opened the app's own page on the platform (Slack's App Home), where Tade draws
       * what is theirs (`Integration.page`): their accounts, each linked or with a Connect button.
       */
      kind: 'home'
    })
  | (EnvelopeBase & {
      kind: 'press'
      /** Which of Tade's own buttons: its `action`, as Tade wrote it. */
      action: string
      /** The value Tade put on that button. */
      value: string
      /** The message the button is on. */
      on: string
      /** Pressed in a place shared with another organisation, where the platform knows: it counts for nothing. */
      shared?: boolean
    })

/** A button on something Tade says: a verb, never a message to anybody's model. */
export interface Button {
  /** What Tade will know the press by. */
  action: string
  label: string
  value: string
  /** A button that opens a page rather than pressing anything. */
  url?: string
  style?: 'primary' | 'danger'
}

/** A page of the app's own, drawn for one person (`Integration.page`): rows, each with its buttons. */
export interface Page {
  /** Its heading. */
  title: string
  rows: readonly { text: string; buttons?: readonly Button[] }[]
}

/** One step of a task's plan, as a platform that draws plans of its own draws it. */
export interface PlanStep {
  content: string
  state: 'pending' | 'doing' | 'done' | 'dropped'
}

/** Something Tade says on a platform. */
export interface Said {
  text: string
  buttons?: readonly Button[]
  /** Edit this message in place rather than saying another: one message per task, edited. */
  replaces?: Receipt
  /**
   * What it is: an answer to the person (`reply`, the default), or word of how
   * the work goes (`progress`). A platform that draws the two apart (Linear's
   * response and thought) draws it so; the rest show the text either way.
   */
  kind?: 'reply' | 'progress'
  /**
   * The steps of a task's plan, where this message is that plan: a platform
   * that keeps a plan of its own beside the conversation (Linear's agent
   * session plan) draws these, replaced whole on every edit; the rest show
   * the text.
   */
  plan?: readonly PlanStep[]
  /**
   * Here only until the next thing said: a word that the work goes on, kept
   * out of the conversation where the platform can (Linear's ephemeral
   * thought); the rest show the text.
   */
  passing?: boolean
  /**
   * Somebody the platform should let know of this message, by their platform
   * id (`ExternalAuthor.id`) — the owner a proposal waits on. A platform that
   * names people in a message (Slack's mention) names them at its start; the
   * rest show the text.
   */
  mention?: string
  /**
   * Shown to this one person alone, by their platform id (`ExternalAuthor.id`),
   * in the conversation `at` names: a sign-in button only its person may press
   * (Slack's ephemeral message). Never said to everybody there instead: a
   * platform that cannot (`capabilities.privately`) throws, and the caller
   * tells them alone (`tell`) or not at all. Not kept as the conversation's,
   * so it is never edited in place (`replaces` is ignored beside it).
   */
  only?: string
}

/** A question Tade puts on a platform, answered by a press or by a reply in its thread. */
export interface Question {
  text: string
  /** Its options, each a button; none where only a reply answers it. */
  options: readonly { label: string; value: string }[]
  /** Somebody the platform should let know of it, as `Said.mention`. */
  mention?: string
}

/** What a platform answered a say with: where it is, and its own id for it. */
export interface Receipt {
  at: ConversationRef
  /** The platform's id for the message. */
  external: string
  /** The key it was said under. */
  key: string
}

/** How the work in a conversation stands, as the platform draws it. */
export type Progress = 'working' | 'idle' | 'closed'

/** Somebody on the platform, as the platform describes them. */
export interface ExternalPerson {
  id: string
  /** What they are called there; null where the platform did not say. */
  name: string | null
  /** Another organisation's person, in a channel shared with it. Never starts work (§7.2). */
  outside: boolean
  /**
   * The address the platform itself verified for them, where it says one:
   * offered to the server's user with the same address to confirm once,
   * never a link by itself (§7.2). Absent where the platform keeps none or
   * was not given the right to read it.
   */
  email?: string
  /** What the platform calls the organisation they are in (Slack's workspace), where it says. */
  workspace?: string
}

/**
 * What a person's own message is marked with as the work it asked for goes
 * (Slack's reactions): seen, working, waiting on a person, done, failed, or
 * declined. A platform that marks draws one at a time, the last taken off as
 * the next goes on (`Integration.mark`).
 */
export type Mark = 'seen' | 'working' | 'needs_you' | 'done' | 'failed' | 'declined'

/** Every mark, in the order a message goes through them. */
export const MARKS: readonly Mark[] = ['seen', 'working', 'needs_you', 'done', 'failed', 'declined']

/** What a delivery the door verified held. */
export interface Read {
  envelopes: Envelope[]
}

/** A socket held open to the platform, for as long as it is wanted. */
export interface Connection {
  /** Close it for good: nothing is heard after. */
  close(): Promise<void>
}

/**
 * What is going on with a connection: it went down, came back, or will not —
 * or the platform sent something it could not read, which is passed over and
 * said rather than heard as nothing.
 */
export interface ConnectionNews {
  kind: 'up' | 'down' | 'refreshed' | 'gave_up' | 'unreadable'
  said: string
}

export interface IntegrationCapabilities {
  /**
   * How its envelopes arrive: requests the platform makes to Tade
   * (`webhook`, verified by the server's door and handed to `read`), a socket Tade holds open
   * (`socket`, through `connect`), or Tade asking (`poll`).
   */
  ingress: 'webhook' | 'socket' | 'poll'
  /** It carries a conversation both ways: what is said comes in, and Tade says back. */
  conversation: boolean
  /** It can show the plan for a task as one message edited in place, or as a plan of its own. */
  plan: boolean
  /**
   * Something it said can be changed in place (`Said.replaces`). Without it, a
   * replacing say changes only what the platform draws of its own — the plan,
   * its links — adds nothing to the conversation, and answers the receipt it
   * replaced.
   */
  edit: boolean
  /**
   * It can draw the work as paused without saying anything (`status` idle).
   * Without it, how the work stands is drawn from what was last said there,
   * and `status(idle)` draws nothing.
   */
  idle: boolean
  /** A person can stop the work from the platform. */
  stop: boolean
  /** A person can give Tade a command there (`Envelope` `command`), answered only to them (`answer`). */
  commands: boolean
  /**
   * A person's message can be read again from the platform by its id
   * (`heard`): what a server that restarted reads rather than keep somebody's
   * words of its own.
   */
  reread: boolean
  /**
   * It can say something to one person where nobody else is (`tell`: Slack's
   * DM with the app): where a proposal is put to the owner, since the place
   * somebody else asked in may be one the owner cannot see — their own DM.
   */
  tell: boolean
  /**
   * It can say who has an address it verified (`lookup`): how the person who
   * connected it is found there, by the address the server has for them.
   */
  lookup: boolean
  /**
   * It can show something in a conversation to one person alone (`Said.only`:
   * Slack's ephemeral message), falling back to that person's own DM where the
   * place will not take it. Without it, a `say` with `only` throws.
   */
  privately: boolean
  /**
   * It has a page of the app's own a person opens (Slack's App Home), which Tade draws for them
   * (`page`) when they open it (`Envelope` `home`). Without it, `page` throws.
   */
  pages: boolean
  /** It can mark a person's own message as the work goes (`mark`: Slack's reactions). */
  marks: boolean
  /**
   * How a press on a button reaches Tade: by the same road as the messages
   * (`with-messages`), or by a road of its own a person must set up apart
   * (`apart`: Slack's Interactivity URL, over HTTP). Where it is apart, a
   * button is offered only once a press has come that way, and a reply in the
   * thread naming it stands in for it until then.
   */
  presses: 'with-messages' | 'apart'
  /** How a platform person is matched to a user: a verified email, an OAuth sign-in, or not at all. */
  identity: 'email' | 'oauth' | 'none'
  /** It holds tickets work can come from. */
  tickets: boolean
  /** It holds documents that change, for the knowledge layer. */
  documents: boolean
  /** How a person installs Tade there. */
  install: 'manifest' | 'oauth' | 'token'
  /** How long the platform waits for an acknowledgement, in ms, before it gives up or sends again. */
  ackWithin: number
  /**
   * How long, in ms, the platform lets work go with nothing said before it
   * draws it as dead (Linear's stale session), or null where it never does.
   * While a task there is working, Tade says it still is before then (`Said.passing`).
   */
  staleAfter: number | null
  /** Why, for each thing it cannot do, in a sentence: R3. */
  why: Readonly<Record<string, string>>
}

export interface Integration {
  readonly name: string
  readonly capabilities: IntegrationCapabilities

  /**
   * What a webhook delivery held (`ingress: webhook`), **once the server's one
   * door verified it** — signature, freshness, size and repeats, by the
   * source's secret (`@tade/web`'s `checkDelivery`, `HOOK_SECRETS`). An
   * integration never checks a signature itself: one door, one copy of the
   * checks. A delivery seen before is not delivered again; one that is not
   * the platform's shape throws, since the door verified it was the platform's.
   */
  read(body: string): Read
  /**
   * Hold a socket open (`ingress: socket`), and hand every envelope to `hear`
   * once: acknowledged to the platform as it arrives, a repeat dropped, and the
   * socket opened again when the platform refreshes it or it drops.
   */
  connect(
    hear: (envelope: Envelope) => void,
    news?: (news: ConnectionNews) => void,
  ): Promise<Connection>

  /** Show that a person's message was seen and is being worked on, within `ackWithin`. */
  acknowledge(envelope: Envelope): Promise<void>
  /** Say something once per key: the same key again is the first receipt, and nothing is said. */
  say(at: ConversationRef, said: Said, key: string): Promise<Receipt>
  /**
   * What is said next under `key` (`say`, `tell`) may be out already: a server
   * that stopped tried it, and its last try could not tell whether the
   * platform took it. A platform that can look first does, rather than say it
   * twice; one that cannot says it, and says nothing here.
   */
  mayHaveSaid(key: string): void
  /**
   * Say something to one person alone, by their platform id
   * (`ExternalAuthor.id`), once per key, as a conversation of its own that
   * it begins: the receipt's `at` is where, so what is said there next, an
   * edit or a press, is in it. Throws where it cannot (`capabilities.tell`).
   */
  tell(person: string, said: Said, key: string): Promise<Receipt>
  /**
   * Answer a command where only whoever gave it sees the answer, within the
   * time the platform keeps the way back open. Throws where it has no
   * commands (`capabilities.commands`).
   */
  answer(command: Extract<Envelope, { kind: 'command' }>, said: Said): Promise<void>
  /**
   * Draw the app's own page for one person (`capabilities.pages`): replaced whole each time, and
   * shown to them alone. Throws where the platform has no such page.
   */
  page(person: string, page: Page): Promise<void>
  /** Ask a question once per key, its options as buttons. */
  ask(at: ConversationRef, question: Question, key: string): Promise<Receipt>
  /** Draw how the work in a conversation stands. */
  status(at: ConversationRef, progress: Progress): Promise<void>
  /** Who somebody on the platform is, or null where the platform knows nobody by that id. */
  who(externalId: string): Promise<ExternalPerson | null>
  /**
   * Whose platform id an address the platform verified is (`ExternalAuthor.id`),
   * or null for nobody there. Throws where it cannot (`capabilities.lookup`).
   */
  lookup(email: string): Promise<string | null>
  /**
   * Whether a place is shared with another organisation (Slack Connect), as
   * the platform says now: what a press there is checked against before it
   * counts, since a press need not say so itself. A platform with no such
   * places answers false. Throws where it could not say, and the caller
   * counts that as shared.
   */
  shared(place: string): Promise<boolean>
  /**
   * Mark a person's own message (`Envelope.external`, where it was said) as
   * `to`, taking `from` off first; null puts nothing on. A mark a person
   * turned off is nothing to draw. Throws where it cannot (`capabilities.marks`).
   */
  mark(at: ConversationRef, external: string, to: Mark | null, from: Mark | null): Promise<void>
  /**
   * A person's message read again from the platform, by where it was said and
   * its id (`Envelope.external`), as it was handed on when it arrived — its
   * words as they stand now: the platform keeps them, never Tade. Null where
   * it is not there any more. Throws where it cannot (`capabilities.reread`).
   */
  heard(
    at: ConversationRef,
    external: string,
  ): Promise<Extract<Envelope, { kind: 'message' }> | null>
}

/**
 * The platform said no. `said` is its own word for why, whatever it is — one
 * nobody listed is still thrown, never taken for success.
 */
export class IntegrationRefused extends Error {
  readonly integration: string
  /** What was being done: the platform's own method name. */
  readonly doing: string
  /** The platform's own word. */
  readonly said: string

  constructor(integration: string, doing: string, said: string) {
    super(`${integration} refused ${doing}: ${said}`)
    this.name = 'IntegrationRefused'
    this.integration = integration
    this.doing = doing
    this.said = said
  }
}

/** The platform could not be reached, or would not answer in time. */
export class IntegrationUnreachable extends Error {
  readonly integration: string

  constructor(integration: string, why: string) {
    super(`${integration} could not be reached: ${why}`)
    this.name = 'IntegrationUnreachable'
    this.integration = integration
  }
}

/** A conversation's surface, as the server's conversations name one: `slack:<place>/<thread>`. */
export function surfaceOf(at: ConversationRef): string {
  return `${at.integration}:${at.place}/${at.thread}`
}

/** The conversation a surface names, or null for one that names none: `server`, `desk`. */
export function refOf(surface: string): ConversationRef | null {
  const colon = surface.indexOf(':')
  if (colon <= 0) return null
  const rest = surface.slice(colon + 1)
  const slash = rest.indexOf('/')
  if (slash <= 0 || slash === rest.length - 1) return null
  return {
    integration: surface.slice(0, colon),
    place: rest.slice(0, slash),
    thread: rest.slice(slash + 1),
  }
}

/** Two references to one conversation. */
export function sameConversation(a: ConversationRef, b: ConversationRef): boolean {
  return a.integration === b.integration && a.place === b.place && a.thread === b.thread
}
