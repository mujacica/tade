import {
  type Button,
  type Connection,
  type ConversationRef,
  type Envelope,
  type ExternalPerson,
  type Integration,
  type IntegrationCapabilities,
  IntegrationRefused,
  type Mark,
  type Page,
  type PlanStep,
  type Progress,
  type Question,
  type Read,
  type Receipt,
  type Said,
  sameConversation,
} from '@tade/integrations-core'
import type { FarEnd, Shown } from '@tade/integrations-core/conformance'

// A platform in memory, and an integration with it: what the server's surface
// layer is tested with when the test is about Tade rather than about Slack
// (`@tade/integrations-slack` has its own fake, which follows Slack's shapes).
// It passes the same suite (`testIntegration`), so what a test of the surface
// layer learns from it holds for every integration that passes too.
//
// The test plays the people on it (`direct`, `reply`, `stop`, `press`) and
// reads what Tade said there (`shown`, `progress`), as a person in the
// platform would see it.

/** One of Tade's messages in a conversation. */
interface Kept {
  external: string
  text: string
  edits: number
  buttons: readonly Button[]
  /** What Tade said it was (`Said.kind`), as it last said it. */
  kind: 'reply' | 'progress'
  /** The plan's steps it carried, where it was a plan (`Said.plan`), as last said. */
  plan: readonly PlanStep[] | null
  /** Whom it let know (`Said.mention`), as last said. */
  mention: string | null
}

const CAPABILITIES: IntegrationCapabilities = {
  ingress: 'socket',
  conversation: true,
  plan: true,
  stop: true,
  commands: true,
  reread: true,
  tell: true,
  privately: true,
  pages: true,
  lookup: true,
  marks: true,
  presses: 'with-messages',
  edit: true,
  idle: true,
  identity: 'none',
  tickets: false,
  documents: false,
  install: 'token',
  ackWithin: 1_000,
  staleAfter: null,
  why: {
    identity: 'a scripted platform has nobody to sign in as: a test says who its people are',
    tickets: 'a scripted platform holds conversations, not tickets',
    documents: 'a scripted platform holds conversations, not documents',
  },
}

export class ScriptedIntegration implements Integration {
  readonly name: string
  readonly capabilities = CAPABILITIES
  /** The people on the platform, by id, as the test made them. */
  readonly people = new Map<string, string>([
    ['P1', 'The person'],
    ['P2', 'Somebody else'],
  ])
  /** People on it from another organisation, in a conversation shared with it (`ExternalPerson.outside`). */
  readonly outside = new Set<string>()
  /** Places shared with another organisation, as the platform answers `shared`; one throws for a place a test put in `unsure`. */
  readonly sharedPlaces = new Set<string>()
  /** Places the platform cannot say about: `shared` throws for them. */
  readonly unsure = new Set<string>()
  /** The address the platform verified for somebody, where a test gave one (`ExternalPerson.email`). */
  readonly emails = new Map<string, string>()
  /** What Tade answered each command, as only its giver sees it: by the command's id. */
  readonly answers: { id: string; to: string; text: string }[] = []
  /** Tade's own messages, by conversation. */
  private readonly kept = new Map<string, Kept[]>()
  private readonly drawn = new Map<string, Progress>()
  private readonly keys = new Map<string, Receipt>()
  /** The people's messages, as the platform keeps them: by conversation and id. */
  private readonly said = new Map<string, Extract<Envelope, { kind: 'message' }>>()
  private readonly seen = new Set<string>()
  private readonly hearing = new Set<(envelope: Envelope) => void>()
  private delivered: Envelope | null = null
  private refusing: string | null = null
  private made = 0
  /** What was told to one person alone (`tell`), oldest first: where each is. */
  readonly told: Receipt[] = []
  /** Every call made of it, in order: a test reads what Tade asked of the platform. */
  readonly calls: string[] = []
  /** The mark on each of the people's messages (`mark`), by `<place>/<thread>#<external>`: one at a time. */
  readonly marked = new Map<string, Mark>()
  /** Every mark put on or taken off, in order: `+seen m1`, `-seen m1`. */
  readonly marking: string[] = []
  /** What the platform calls its organisation (`ExternalPerson.workspace`). */
  workspace = 'Scripted'
  /** Keys Tade said may be out already (`mayHaveSaid`): a scripted platform keeps them by key, so has nothing to look for. */
  readonly mayBeOut = new Set<string>()

  constructor(name = 'scripted') {
    this.name = name
  }

  private ref(at: ConversationRef): string {
    return `${at.place}/${at.thread}`
  }

  private next(): string {
    this.made += 1
    return `m${this.made}`
  }

  // --- the people on it, played by a test ---

  /** Deliver an envelope, as the platform does: to whoever is listening. */
  deliver(envelope: Envelope): void {
    this.delivered = envelope
    if (envelope.kind === 'message')
      this.said.set(`${this.ref(envelope.at)}#${envelope.external}`, envelope)
    for (const hear of this.hearing) this.hand(hear, envelope)
  }

  private hand(hear: (envelope: Envelope) => void, envelope: Envelope): void {
    if (this.seen.has(envelope.id)) return
    this.seen.add(envelope.id)
    hear(envelope)
  }

  /** A person writes to Tade directly, beginning a conversation; answers where it is. */
  direct(text: string, author = 'P1'): ConversationRef {
    const external = this.next()
    const at = { integration: this.name, place: `D-${author}`, thread: external }
    this.deliver({
      kind: 'message',
      id: `ev-${external}`,
      at,
      author: { id: author },
      text,
      external,
      direct: true,
    })
    return at
  }

  /** Somebody replies in a thread. */
  reply(at: ConversationRef, text: string, author = 'P1', direct = false): void {
    const external = this.next()
    this.deliver({
      kind: 'message',
      id: `ev-${external}`,
      at,
      author: { id: author },
      text,
      external,
      direct,
    })
  }

  /** Somebody deletes a message of theirs: the platform has it no more. */
  unsay(at: ConversationRef, external: string): void {
    this.said.delete(`${this.ref(at)}#${external}`)
  }

  /** The person presses stop. */
  stop(at: ConversationRef, author = 'P1'): void {
    this.deliver({ kind: 'stop', id: `ev-stop-${this.next()}`, at, author: { id: author } })
  }

  /** The person presses a button by its value. */
  press(on: Receipt, value: string, author = 'P1'): void {
    const message = this.kept.get(this.ref(on.at))?.find((one) => one.external === on.external)
    // Or one shown to this person alone in that conversation (`Said.only`), which keeps no message.
    const button =
      message?.buttons.find((one) => one.value === value) ??
      this.privately
        .filter((one) => one.to === author && sameConversation(one.at, on.at))
        .flatMap((one) => one.said.buttons ?? [])
        .find((one) => one.value === value)
    if (!button) throw new Error(`there is no button ${value} on ${on.external}`)
    this.deliver({
      kind: 'press',
      id: `ev-press-${this.next()}`,
      at: on.at,
      author: { id: author },
      action: button.action,
      value,
      on: on.external,
    })
  }

  /** Somebody gives Tade a command, where they are (a direct place of theirs by default). */
  command(
    text: string,
    author = 'P1',
    place = `D-${author}`,
  ): Extract<Envelope, { kind: 'command' }> {
    const id = `ev-command-${this.next()}`
    const envelope = {
      kind: 'command' as const,
      id,
      at: { integration: this.name, place, thread: id },
      author: { id: author },
      text,
    }
    this.deliver(envelope)
    return envelope
  }

  /** The newest delivery, again. */
  again(): void {
    if (this.delivered) this.deliver(this.delivered)
  }

  /** Tade's messages in a conversation, oldest first. */
  shown(at: ConversationRef): Shown[] {
    return (this.kept.get(this.ref(at)) ?? []).map((one) => ({
      external: one.external,
      text: one.text,
      edits: one.edits,
      buttons: one.buttons
        .filter((button) => button.url === undefined)
        .map((button) => button.value),
    }))
  }

  /**
   * What was shown to one person alone (`Said.only`), oldest first: where, to whom, and what,
   * buttons and all. Nobody else in the conversation sees these (`shown` leaves them out).
   */
  readonly privately: { at: ConversationRef; to: string; key: string; said: Said }[] = []

  /** Each person's page of the app's own, as Tade last drew it (`page`). */
  readonly pages = new Map<string, Page>()

  /** Somebody opens the app's own page: a `home` envelope. */
  openHome(person = 'P1'): void {
    this.deliver({
      kind: 'home',
      id: `home-${this.next()}`,
      at: { integration: this.name, place: `D-${person}`, thread: '' },
      author: { id: person },
    })
  }

  /** What one person alone was shown in a conversation (`Said.only`), oldest first. */
  shownTo(at: ConversationRef, person: string): Said[] {
    return this.privately
      .filter((one) => one.to === person && sameConversation(one.at, at))
      .map((one) => one.said)
  }

  /** Tade's messages in a conversation, as they are kept, buttons and all. */
  messages(at: ConversationRef): readonly Kept[] {
    return this.kept.get(this.ref(at)) ?? []
  }

  progress(at: ConversationRef): Progress | null {
    return this.drawn.get(this.ref(at)) ?? null
  }

  /** The next thing Tade says is refused with this word. */
  refuseNext(word: string): void {
    this.refusing = word
  }

  // --- the integration ---

  read(body: string): Read {
    const envelope = JSON.parse(body) as Envelope
    if (this.seen.has(envelope.id)) return { envelopes: [] }
    this.seen.add(envelope.id)
    return { envelopes: [envelope] }
  }

  async connect(hear: (envelope: Envelope) => void): Promise<Connection> {
    this.calls.push('connect')
    this.hearing.add(hear)
    return {
      close: async () => {
        this.hearing.delete(hear)
      },
    }
  }

  async acknowledge(envelope: Envelope): Promise<void> {
    this.calls.push('acknowledge')
    this.drawn.set(this.ref(envelope.at), 'working')
  }

  private refused(doing: string): void {
    const word = this.refusing
    if (word === null) return
    this.refusing = null
    throw new IntegrationRefused(this.name, doing, word)
  }

  mayHaveSaid(key: string): void {
    this.mayBeOut.add(key)
  }

  async say(at: ConversationRef, said: Said, key: string): Promise<Receipt> {
    const before = this.keys.get(key)
    if (before) return before
    if (said.only !== undefined) {
      this.calls.push('privately')
      this.refused('privately')
      // Shown to them alone, and not kept as the conversation's: there is nothing to edit.
      const receipt = { at, external: this.next(), key }
      this.privately.push({ at, to: said.only, key, said })
      this.keys.set(key, receipt)
      return receipt
    }
    this.calls.push(said.replaces ? 'edit' : 'say')
    this.refused(said.replaces ? 'edit' : 'say')
    const list = this.kept.get(this.ref(at)) ?? []
    this.kept.set(this.ref(at), list)
    if (said.replaces) {
      if (!sameConversation(said.replaces.at, at))
        throw new IntegrationRefused(this.name, 'edit', 'not_in_this_conversation')
      const message = list.find((one) => one.external === said.replaces?.external)
      if (!message) throw new IntegrationRefused(this.name, 'edit', 'message_not_found')
      message.text = said.text
      message.edits += 1
      message.buttons = said.buttons ?? []
      message.kind = said.kind ?? 'reply'
      message.plan = said.plan ?? null
      message.mention = said.mention ?? null
      const receipt = { at, external: message.external, key }
      this.keys.set(key, receipt)
      return receipt
    }
    const external = this.next()
    list.push({
      external,
      text: said.text,
      edits: 0,
      buttons: said.buttons ?? [],
      kind: said.kind ?? 'reply',
      plan: said.plan ?? null,
      mention: said.mention ?? null,
    })
    const receipt = { at, external, key }
    this.keys.set(key, receipt)
    return receipt
  }

  /** One person's own place (`D-<person>`, as `direct` writes from), a thread begun there. */
  async tell(person: string, said: Said, key: string): Promise<Receipt> {
    const before = this.keys.get(key)
    if (before) return before
    this.calls.push('tell')
    this.refused('tell')
    if (!this.people.has(person)) throw new IntegrationRefused(this.name, 'tell', 'user_not_found')
    const thread = this.next()
    const receipt = await this.say(
      { integration: this.name, place: `D-${person}`, thread },
      said,
      key,
    )
    this.told.push(receipt)
    return receipt
  }

  async page(person: string, page: Page): Promise<void> {
    this.calls.push('page')
    this.refused('page')
    this.pages.set(person, page)
  }

  async answer(command: Extract<Envelope, { kind: 'command' }>, said: Said): Promise<void> {
    this.calls.push('answer')
    this.refused('answer')
    this.answers.push({ id: command.id, to: command.author.id, text: said.text })
  }

  ask(at: ConversationRef, question: Question, key: string): Promise<Receipt> {
    return this.say(
      at,
      {
        text: question.text,
        buttons: question.options.map((one) => ({
          action: 'answer',
          label: one.label,
          value: one.value,
        })),
        ...(question.mention ? { mention: question.mention } : {}),
      },
      key,
    )
  }

  async status(at: ConversationRef, progress: Progress): Promise<void> {
    this.calls.push(`status:${progress}`)
    this.drawn.set(this.ref(at), progress)
  }

  async who(externalId: string): Promise<ExternalPerson | null> {
    const name = this.people.get(externalId)
    const email = this.emails.get(externalId)
    return name === undefined
      ? null
      : {
          id: externalId,
          name,
          outside: this.outside.has(externalId),
          workspace: this.workspace,
          ...(email !== undefined ? { email } : {}),
        }
  }

  async shared(place: string): Promise<boolean> {
    this.calls.push('shared')
    if (this.unsure.has(place)) throw new IntegrationRefused(this.name, 'shared', 'cannot_say')
    return this.sharedPlaces.has(place)
  }

  async lookup(email: string): Promise<string | null> {
    this.calls.push('lookup')
    const wanted = email.toLowerCase()
    for (const [id, address] of this.emails) if (address.toLowerCase() === wanted) return id
    return null
  }

  async mark(
    at: ConversationRef,
    external: string,
    to: Mark | null,
    from: Mark | null,
  ): Promise<void> {
    // Not refused by `refuseNext`, which is about what is said: a test refusing a say means that say.
    this.calls.push(`mark:${to ?? 'none'}`)
    const key = `${this.ref(at)}#${external}`
    if (from !== null && this.marked.get(key) === from) {
      this.marked.delete(key)
      this.marking.push(`-${from} ${external}`)
    }
    if (to !== null) {
      this.marked.set(key, to)
      this.marking.push(`+${to} ${external}`)
    }
  }

  /** The mark on one of the people's messages now, or null. */
  markOn(at: ConversationRef, external: string): Mark | null {
    return this.marked.get(`${this.ref(at)}#${external}`) ?? null
  }

  async heard(
    at: ConversationRef,
    external: string,
  ): Promise<Extract<Envelope, { kind: 'message' }> | null> {
    this.calls.push('heard')
    return this.said.get(`${this.ref(at)}#${external}`) ?? null
  }
}

/** The scripted platform as the conformance suite plays it. */
export function scriptedFarEnd(): FarEnd {
  const integration = new ScriptedIntegration()
  return {
    integration,
    person: 'P1',
    stranger: 'P2',
    listen: async (hear) => {
      const connection = await integration.connect(hear)
      return () => connection.close()
    },
    direct: async (text) => {
      integration.direct(text)
    },
    reply: async (at, text, as) => integration.reply(at, text, as === 'stranger' ? 'P2' : 'P1'),
    stop: async (at) => integration.stop(at),
    press: async (on, value) => integration.press(on, value),
    command: async (text, as) => {
      integration.command(text, as === 'stranger' ? 'P2' : 'P1')
    },
    answered: async () => integration.answers.map(({ to, text }) => ({ to, text })),
    again: async () => integration.again(),
    shown: async (at) => integration.shown(at),
    progress: async (at) => integration.progress(at),
    shownTo: async (at, person) => integration.shownTo(at, person).map((one) => one.text),
    openHome: async () => integration.openHome('P1'),
    page: async (person) => {
      const page = integration.pages.get(person)
      return page
        ? {
            title: page.title,
            rows: page.rows.map((row) => ({
              text: row.text,
              buttons: (row.buttons ?? []).map((one) => one.label),
            })),
          }
        : null
    },
    refuseNext: (word) => integration.refuseNext(word),
    close: async () => {},
  }
}
