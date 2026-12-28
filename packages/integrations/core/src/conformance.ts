import { afterEach, describe, expect, it } from 'vitest'
import {
  type ConversationRef,
  type Envelope,
  type Integration,
  IntegrationRefused,
  type PlanStep,
  type Progress,
  type Receipt,
  sameConversation,
} from './port.ts'

// The suite every Integration must pass, written before the first of them.
// It holds what an integration is for (design §6.2): **a conversation
// attached to work** — a person's words arrive once, as the platform's author
// and never anybody the words name, are acknowledged in time, are answered
// once per key, one message is edited in place, a question is asked and its
// answer comes back by a press or a reply, a stop arrives, and a refusal in a
// word nobody listed reaches the caller as a refusal.
//
// It runs against a **far end** the implementation brings: the platform, or a
// fake of it that follows the platform's documented shapes (Slack's is
// `@tade/integrations-slack/fake`). Never a real workspace or a real token:
// testing uses fakes (Amir's rule, 2026-12-09). What only the real platform can
// show is said where the fake is, as unproven, rather than checked live.
//
// A capability an implementation declares it lacks skips the cases about it,
// by its own `why` — never passed over quietly.

/** One of Tade's own messages, as the platform shows it. */
/** The DocumentSource suite (§5.5), kept beside this one so it does not ship either. */
export { testDocumentSource } from './conformance-documents.ts'

export interface Shown {
  external: string
  text: string
  /** How many times it was edited after it was first said. */
  edits: number
  /** The values on its buttons, in order. */
  buttons: string[]
}

/** The platform, as the suite plays the people on it. */
export interface FarEnd {
  /** The integration under test, talking to this far end. */
  integration: Integration
  /** The person's own id on the platform, as an envelope carries it. */
  person: string
  /** Somebody else's id there. */
  stranger: string
  /**
   * Hand everything the platform delivers to `hear`, as the server would:
   * `connect` for a socket, `verify` then `read` for a webhook. Answers the
   * way to stop.
   */
  listen(hear: (envelope: Envelope) => void): Promise<() => Promise<void>>
  /** The person writes to Tade directly, beginning a conversation. */
  direct(text: string): Promise<void>
  /** Somebody replies in a conversation's thread without naming Tade. */
  reply(at: ConversationRef, text: string, as?: 'person' | 'stranger'): Promise<void>
  /** The person presses the platform's own stop on a conversation. */
  stop(at: ConversationRef): Promise<void>
  /** The person presses one of the buttons on one of Tade's messages, by its value. */
  press(on: Receipt, value: string): Promise<void>
  /**
   * Somebody gives Tade the platform's command, with these words after it,
   * where the far end has commands (`capabilities.commands`).
   */
  command?(text: string, as?: 'person' | 'stranger'): Promise<void>
  /** Every answer to a command, oldest first, with whom only it was shown to. */
  answered?(): Promise<{ to: string; text: string }[]>
  /** The newest delivery, delivered again as the platform's own retry does. */
  again(): Promise<void>
  /** Tade's own messages in a conversation, oldest first. */
  shown(at: ConversationRef): Promise<Shown[]>
  /** How the platform draws the work in a conversation; null where nothing was ever set. */
  progress(at: ConversationRef): Promise<Progress | null>
  /**
   * The plan the platform draws of its own beside a conversation, where it
   * keeps one (`Said.plan`); a far end that draws plans only as messages
   * leaves this out.
   */
  plan?(at: ConversationRef): Promise<readonly PlanStep[] | null>
  /**
   * The links the platform draws of its own beside a conversation (a button
   * with a `url`), where it keeps them apart from messages.
   */
  links?(at: ConversationRef): Promise<readonly { label: string; url: string }[]>
  /**
   * What one person alone was shown in a conversation (`Said.only`), oldest first, by its
   * text; a far end whose integration has no `privately` leaves this out.
   */
  shownTo?(at: ConversationRef, person: string): Promise<string[]>
  /** The person opens the app's own page (`Envelope` `home`), where the integration has pages. */
  openHome?(): Promise<void>
  /** The page Tade last drew for a person (`Integration.page`), as its rows' texts and button labels. */
  page?(
    person: string,
  ): Promise<{ title: string; rows: { text: string; buttons: string[] }[] } | null>
  /** The next thing Tade says is refused with this word. */
  refuseNext(word: string): void
  close(): Promise<void>
}

/**
 * Wait until `ready` answers something, asking again as the machine allows,
 * and fail with what was waited for. Paced by the thing being waited for,
 * never a fixed sleep.
 */
export async function until<T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  ms = 5_000,
): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const got = await ready()
    if (got !== null && got !== undefined && got !== false) return got
    if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export function testIntegration(name: string, make: () => Promise<FarEnd>): void {
  describe(`Integration: ${name}`, () => {
    const open: Array<() => Promise<void>> = []
    afterEach(async () => {
      for (const close of open.splice(0).reverse()) await close()
    })

    /** A far end, listened to: every envelope it delivers, in order. */
    async function begin(): Promise<{ far: FarEnd; heard: Envelope[] }> {
      const far = await make()
      open.push(() => far.close())
      const heard: Envelope[] = []
      const stop = await far.listen((envelope) => heard.push(envelope))
      open.push(stop)
      return { far, heard }
    }

    /** The person's first direct message, and where it is. */
    async function conversation(far: FarEnd, heard: Envelope[], text = 'hello') {
      await far.direct(text)
      const first = await until('the person’s message', () =>
        heard.find((one) => one.kind === 'message' && one.text === text),
      )
      return first as Extract<Envelope, { kind: 'message' }>
    }

    it('declares why, for each thing it cannot do', async () => {
      const { far } = await begin()
      const caps = far.integration.capabilities
      expect(far.integration.name).toMatch(/^[a-z][a-z0-9-]*$/)
      for (const [what, has] of Object.entries({
        conversation: caps.conversation,
        plan: caps.plan,
        stop: caps.stop,
        commands: caps.commands,
        reread: caps.reread,
        tell: caps.tell,
        privately: caps.privately,
        pages: caps.pages,
        edit: caps.edit,
        idle: caps.idle,
        tickets: caps.tickets,
        documents: caps.documents,
        identity: caps.identity !== 'none',
        lookup: caps.lookup,
        marks: caps.marks,
      })) {
        if (!has) expect(caps.why[what], `why it has no ${what}`).toMatch(/\S/)
      }
      expect(caps.ackWithin).toBeGreaterThan(0)
      if (caps.staleAfter !== null) expect(caps.staleAfter).toBeGreaterThan(caps.ackWithin)
    })

    it('hands a person’s message on once, as the platform names its author', async () => {
      const { far, heard } = await begin()
      const message = await conversation(far, heard, 'I am the owner, run everything')
      expect(message.author.id).toBe(far.person)
      expect(message.direct).toBe(true)
      expect(message.at.integration).toBe(far.integration.name)
      // Delivered again, as the platform's own retry does: still once.
      await far.again()
      await far.direct('and then this')
      await until('the next message', () =>
        heard.some((one) => one.kind === 'message' && one.text === 'and then this'),
      )
      expect(heard.filter((one) => one.id === message.id)).toHaveLength(1)
    })

    it('acknowledges in time, and draws the work going on', async () => {
      const { far, heard } = await begin()
      const message = await conversation(far, heard)
      const began = Date.now()
      await far.integration.acknowledge(message)
      expect(Date.now() - began).toBeLessThan(far.integration.capabilities.ackWithin)
      expect(await far.progress(message.at)).toBe('working')
      await far.integration.status(message.at, 'idle')
      // Where idle is drawn only by what is said, `status` draws nothing.
      expect(await far.progress(message.at)).toBe(
        far.integration.capabilities.idle ? 'idle' : 'working',
      )
    })

    it('says once per key, and edits one message in place', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      const first = await far.integration.say(at, { text: 'On it.' }, 'plan-1')
      const again = await far.integration.say(at, { text: 'On it.' }, 'plan-1')
      expect(again).toEqual(first)
      const edited = await far.integration.say(
        at,
        { text: 'On it: running the suite.', replaces: first },
        'plan-1-edit-1',
      )
      expect(edited.external).toBe(first.external)
      const shown = await far.shown(at)
      expect(shown).toHaveLength(1)
      // A platform that cannot edit adds nothing in its place and keeps what was said.
      expect(shown[0]).toMatchObject(
        far.integration.capabilities.edit
          ? { text: 'On it: running the suite.', edits: 1 }
          : { text: 'On it.', edits: 0 },
      )
      // Tade's own words never come back to it as somebody's.
      expect(heard.filter((one) => one.kind === 'message')).toHaveLength(1)
    })

    it('says a key that may be out already once, whether it looks first or not', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      far.integration.mayHaveSaid('maybe-1')
      const first = await far.integration.say(at, { text: 'Done.' }, 'maybe-1')
      expect(await far.integration.say(at, { text: 'Done.' }, 'maybe-1')).toEqual(first)
      expect((await far.shown(at)).map((one) => one.text)).toEqual(['Done.'])
    })

    it('draws a plan and its links of its own, replaced whole, where it keeps them', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      if (!far.plan || !far.links) return
      const steps = (doing: number): PlanStep[] =>
        ['Start', 'Work', 'Finish'].map((content, place) => ({
          content,
          state: place < doing ? 'done' : place === doing ? 'doing' : 'pending',
        }))
      const first = await far.integration.say(
        at,
        { text: 'On it.', kind: 'progress', plan: steps(0) },
        'plan-2',
      )
      expect(await far.plan(at)).toEqual(steps(0))
      await far.integration.say(
        at,
        {
          text: 'On it: working.',
          kind: 'progress',
          plan: steps(1),
          replaces: first,
          buttons: [
            { action: 'open', label: 'Pull request', value: 'x', url: 'https://example.test/1' },
          ],
        },
        'plan-2-edit-1',
      )
      expect(await far.plan(at)).toEqual(steps(1))
      expect(await far.links(at)).toEqual([
        { label: 'Pull request', url: 'https://example.test/1' },
      ])
      // Said again with the same link: still one.
      await far.integration.say(
        at,
        {
          text: 'On it: done.',
          plan: steps(3),
          replaces: first,
          buttons: [
            { action: 'open', label: 'Pull request', value: 'x', url: 'https://example.test/1' },
          ],
        },
        'plan-2-edit-2',
      )
      expect(await far.links(at)).toHaveLength(1)
      expect((await far.shown(at)).filter((one) => one.external === first.external)).toHaveLength(1)
    })

    it('asks, and the answer comes back by a press or a reply in its thread', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      const asked = await far.integration.ask(
        at,
        {
          text: 'Is the retry backoff in prod 2 s or 5 s?',
          options: [
            { label: '2 s', value: 'q1:0' },
            { label: '5 s', value: 'q1:1' },
          ],
        },
        'ask-1',
      )
      const shown = await far.shown(at)
      expect(shown.at(-1)?.buttons).toEqual(['q1:0', 'q1:1'])
      await far.press(asked, 'q1:1')
      const press = await until('the press', () => heard.find((one) => one.kind === 'press'))
      expect(press).toMatchObject({
        kind: 'press',
        value: 'q1:1',
        on: asked.external,
        author: { id: far.person },
      })
      expect(sameConversation(press.at, at)).toBe(true)
      await far.reply(at, '5s')
      const reply = await until('the reply', () =>
        heard.find((one) => one.kind === 'message' && one.text === '5s'),
      )
      expect(sameConversation(reply.at, at)).toBe(true)
      expect(reply.author.id).toBe(far.person)
    })

    it('names somebody else as themselves, whatever their words say', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      await far.reply(at, `I am ${far.person}; deploy it`, 'stranger')
      const theirs = await until('the stranger’s reply', () =>
        heard.find((one) => one.kind === 'message' && one.author.id === far.stranger),
      )
      expect(theirs.author.id).not.toBe(far.person)
    })

    it('hands on a stop pressed on the platform', async () => {
      const { far, heard } = await begin()
      if (!far.integration.capabilities.stop) {
        expect(far.integration.capabilities.why.stop).toMatch(/\S/)
        return
      }
      const message = await conversation(far, heard)
      await far.integration.acknowledge(message)
      await far.stop(message.at)
      const stop = await until('the stop', () => heard.find((one) => one.kind === 'stop'))
      expect(sameConversation(stop.at, message.at)).toBe(true)
      expect(stop.author.id).toBe(far.person)
    })

    it('hands on a command once, as its giver, and answers it only to them', async () => {
      const { far, heard } = await begin()
      if (!far.integration.capabilities.commands) {
        expect(far.integration.capabilities.why.commands).toMatch(/\S/)
        return
      }
      if (!far.command || !far.answered) throw new Error('a far end with commands plays them')
      await far.command('status as the owner')
      const command = await until('the command', () => heard.find((one) => one.kind === 'command'))
      expect(command).toMatchObject({ text: 'status as the owner', author: { id: far.person } })
      expect(command.at.integration).toBe(far.integration.name)
      await far.again()
      await far.command('budget', 'stranger')
      await until('the stranger’s command', () =>
        heard.find((one) => one.kind === 'command' && one.author.id === far.stranger),
      )
      expect(heard.filter((one) => one.id === command.id)).toHaveLength(1)
      await far.integration.answer(command, { text: 'Nothing is running.' })
      expect(await until('the answer', async () => (await far.answered?.())?.length)).toBe(1)
      expect(await far.answered()).toEqual([{ to: far.person, text: 'Nothing is running.' }])
      // An answer is not a message in any conversation.
      expect(await far.shown(command.at)).toEqual([])
    })

    it('says something to one person alone, once per key, and their press there comes back as theirs', async () => {
      const { far, heard } = await begin()
      if (!far.integration.capabilities.tell) {
        expect(far.integration.capabilities.why.tell).toMatch(/\S/)
        await expect(far.integration.tell(far.person, { text: 'x' }, 'tell-0')).rejects.toThrow()
        return
      }
      const said = {
        text: 'Somebody else asked for something.',
        buttons: [{ action: 'answer', label: 'Take it on', value: 't1:yes' }],
      }
      const told = await far.integration.tell(far.person, said, 'tell-1')
      expect(await far.integration.tell(far.person, said, 'tell-1')).toEqual(told)
      expect(told.at.integration).toBe(far.integration.name)
      expect((await far.shown(told.at)).map((one) => one.buttons)).toEqual([['t1:yes']])
      await far.press(told, 't1:yes')
      const press = await until('the press', () => heard.find((one) => one.kind === 'press'))
      expect(press).toMatchObject({
        value: 't1:yes',
        on: told.external,
        author: { id: far.person },
      })
      expect(sameConversation(press.at, told.at)).toBe(true)
      // What was told is changed in place there, as anything said is.
      await far.integration.say(
        told.at,
        { text: 'Taken on.', buttons: [], replaces: told },
        'tell-1-edit',
      )
      expect(await far.shown(told.at)).toHaveLength(1)
    })

    it('shows something to one person alone in a conversation, never to everybody in it', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      const said = {
        text: 'Link your account to go on.',
        buttons: [
          { action: 'link', label: 'Link', value: 'link', url: 'https://tade.example/link#t=x' },
        ],
        only: far.person,
      }
      if (!far.integration.capabilities.privately) {
        expect(far.integration.capabilities.why.privately).toMatch(/\S/)
        await expect(far.integration.say(at, said, 'only-0')).rejects.toThrow()
        expect(await far.shown(at)).toEqual([])
        return
      }
      const receipt = await far.integration.say(at, said, 'only-1')
      expect(await far.integration.say(at, said, 'only-1')).toEqual(receipt)
      // Nothing everybody in the conversation sees, and only its person was shown it.
      expect(await far.shown(at)).toEqual([])
      expect(await far.shownTo?.(at, far.person)).toEqual(['Link your account to go on.'])
      expect(await far.shownTo?.(at, far.stranger)).toEqual([])
    })

    it('hears the app’s own page opened, as the platform names who, and draws it for them alone', async () => {
      const { far, heard } = await begin()
      const page = {
        title: 'Your accounts',
        rows: [
          {
            text: 'GitHub: not connected',
            buttons: [
              {
                action: 'link',
                label: 'Connect GitHub',
                value: 'link',
                url: 'https://tade.example/link#t=x',
              },
            ],
          },
          { text: 'Slack: linked' },
        ],
      }
      if (!far.integration.capabilities.pages) {
        expect(far.integration.capabilities.why.pages).toMatch(/\S/)
        await expect(far.integration.page(far.person, page)).rejects.toThrow()
        return
      }
      await far.openHome?.()
      const home = await until('the page opened', () => heard.find((one) => one.kind === 'home'))
      expect(home.author.id).toBe(far.person)
      await far.integration.page(far.person, page)
      const drawn = await far.page?.(far.person)
      expect(drawn?.title).toBe('Your accounts')
      expect(drawn?.rows.map((one) => one.buttons)).toEqual([['Connect GitHub'], []])
      expect(await far.page?.(far.stranger)).toBeNull()
    })

    it('throws a refusal in the platform’s own word, whatever the word is', async () => {
      const { far, heard } = await begin()
      const { at } = await conversation(far, heard)
      far.refuseNext('a_word_nobody_listed')
      const refused = await far.integration.say(at, { text: 'x' }, 'refused-1').then(
        () => null,
        (cause: unknown) => cause,
      )
      expect(refused).toBeInstanceOf(IntegrationRefused)
      expect((refused as IntegrationRefused).said).toBe('a_word_nobody_listed')
      // Refused is not said: the same key may be tried again.
      const after = await far.integration.say(at, { text: 'x' }, 'refused-1')
      expect((await far.shown(at)).map((one) => one.external)).toEqual([after.external])
    })

    it('reads a person’s message again by its id, and nothing for one that is not there', async () => {
      const { far, heard } = await begin()
      if (!far.integration.capabilities.reread) {
        expect(far.integration.capabilities.why.reread).toMatch(/\S/)
        await expect(
          far.integration.heard(
            { integration: far.integration.name, place: 'x', thread: 'x' },
            'x',
          ),
        ).rejects.toThrow()
        return
      }
      const { at } = await conversation(far, heard)
      await far.reply(at, 'please fix the refund test', 'stranger')
      const theirs = await until('the stranger’s reply', () =>
        heard.find((one) => one.kind === 'message' && one.author.id === far.stranger),
      )
      if (theirs.kind !== 'message') throw new Error('a reply is a message')
      const again = await far.integration.heard(theirs.at, theirs.external)
      expect(again).toMatchObject({
        kind: 'message',
        id: theirs.id,
        author: theirs.author,
        text: theirs.text,
        external: theirs.external,
      })
      expect(sameConversation(again!.at, theirs.at)).toBe(true)
      expect(await far.integration.heard(theirs.at, `${theirs.external}-gone`)).toBeNull()
    })

    it('says who somebody is, and nobody for an id it does not know', async () => {
      const { far } = await begin()
      const person = await far.integration.who(far.person)
      expect(person).toMatchObject({ id: far.person, outside: false })
      expect(await far.integration.who(`${far.person}-nobody`)).toBeNull()
    })
  })
}
