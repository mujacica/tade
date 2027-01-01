import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  INSTALLED_IS_NOT_REVOCABLE,
  INSTALLED_IS_NOT_REVOCABLE_SHORT,
  LAN_IS_PLAINTEXT_SHORT,
  LAST_VIEW_IS_A_COPY,
  LAST_VIEW_IS_A_COPY_SHORT,
  LOCAL_ONLY_ACTS,
  LOCAL_ONLY_SHORT,
  OFFLINE_NEEDS_HTTPS,
  OFFLINE_NEEDS_HTTPS_SHORT,
  PASSKEY_BEFORE_ACTING,
  PASSKEY_BEFORE_ACTING_SHORT,
  PUBLIC_IS_THE_INTERNET,
  PUBLIC_IS_THE_INTERNET_SHORT,
  TALKING_IS_NOT_YOU,
  TALKING_IS_NOT_YOU_SHORT,
  UNSENT_IS_KEPT,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PUSHINGS, readSubscribe } from '../src/pushed.ts'
import { AUTH_BYTES, P256DH_BYTES } from '../src/pushing.ts'
import {
  ACTING_IS_NOT_YOU,
  ACTING_IS_NOT_YOU_SHORT,
  COOKIES_IGNORE_PORTS,
  DEVICES_AND_AGENTS,
  HTTPONLY_IS_NOT_XSS,
  LAN_IS_PLAINTEXT,
  listenOn,
  loopbackHost,
  OFF,
  type Origin,
  sameHost,
  surfaceOf,
  thisMachine,
  trusted,
} from '../src/surface.ts'
import { VERBS } from '../src/verbs.ts'

// Two things this package must never become, and the sentences it must never
// stop saying.

const SRC = new URL('../src/', import.meta.url).pathname

function sources(dir = SRC): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sources(at))
    else if (entry.name.endsWith('.ts')) out.push(at)
  }
  return out
}

const FILES = sources()

/**
 * One source with everything inside backticks taken out.
 *
 * These files name what they must never reach, in the comment that says they
 * do not reach it — so a test over the whole text fails on the explanation
 * rather than on the thing, and a test that fails on its own explanation is
 * one somebody deletes.
 */
function code(text: string): string {
  return text.replaceAll(/`[^`]*`/g, '``')
}

describe('the away server is not the ToolHost', () => {
  it('reaches neither the orchestrator nor its socket', () => {
    // The `ToolHost` is a Unix socket in `@tade/orchestrator`, hosted by the
    // window for its own child agents: undiscoverable, nothing outside the
    // process tree may connect, dead when the window closes. This is a
    // listener a person turns on, for a browser they paired, serving a
    // projection built to leave the machine — on TCP, and on the one Unix
    // socket that is Caddy's way in where a public name is set, which is the
    // internet and is held to less than any TCP listener. Different
    // authority, different threat model — and the only thing they share is
    // the process. A route that could reach the one from the other would hand
    // a phone every tool the orchestrator has.
    // **Reached, not mentioned**, throughout this file. Several of these
    // sources name the thing in the comment that says they do not touch it,
    // and a test that failed on its own explanation is one somebody deletes.
    const problems: string[] = []
    for (const file of FILES) {
      const text = readFileSync(file, 'utf8')
      for (const banned of ['@tade/orchestrator', '@tade/app', '@tade/workbench', 'node:net'])
        if (text.includes(`'${banned}`)) problems.push(`${file} imports ${banned}`)
      // The socket itself, as a value rather than as a word in prose.
      for (const reached of ['new ToolHost', 'ToolHost.listen', 'toolHost.'])
        if (text.includes(reached)) problems.push(`${file} reaches ${reached}`)
    }
    expect(problems).toEqual([])
  })

  it('starts nothing: no spawn, no exec, no detached child', () => {
    // Everything Tade starts runs detached, and this starts nothing at all.
    // A server that could spawn is a server that is one route away from being
    // "run an arbitrary command", which is a `never remote` line.
    const problems: string[] = []
    for (const file of FILES) {
      const text = readFileSync(file, 'utf8')
      for (const banned of [
        'node:child_process',
        'spawn(',
        'execFile(',
        'execSync',
        'spawnSync',
        // `.exec(` is a regular expression's own method and is everywhere in
        // the guard, so the shell forms are named individually rather than by
        // a substring that cannot tell the two apart.
        'exec(`',
        "exec('",
      ])
        if (text.includes(banned)) problems.push(`${file} uses ${banned}`)
    }
    expect(problems).toEqual([])
  })

  it('never reaches what writes a `said` line', () => {
    // `said` has exactly one writer and `namedBy` reads those lines to
    // authorise every `asked`-tier setting change on this machine. A page that
    // could put words in somebody's mouth would inherit authority over all of
    // them.
    for (const file of FILES) {
      const text = readFileSync(file, 'utf8')
      expect(text, `${file} reaches remember()`).not.toMatch(/\.remember\s*\(/)
      expect(text, `${file} reaches say()`).not.toMatch(/\bwire\.say\s*\(/)
    }
  })

  it('writes no config itself: what reaches one is the window’s, through its one door', () => {
    // **Nothing in this package moves a setting.** A carry or a connect page
    // reaches the window, and the window writes through the one door every
    // setting goes through (`Settings.write`), so what the page could reach is
    // a method on an interface and never a function that writes the file.
    const problems: string[] = []
    for (const file of FILES) {
      const text = readFileSync(file, 'utf8')
      // The writers by name, and no `config.yaml`: the path is named in prose
      // in three of these files, and what matters is that nothing calls a
      // function that moves a setting.
      for (const banned of ['writeSetting', 'writeKey', 'applySetting', 'writeFileSync'])
        if (text.includes(banned)) problems.push(`${file} uses ${banned}`)
    }
    expect(problems).toEqual([])
  })
})

describe('what a verb may never reach, as the verb table grows', () => {
  it('has no shape a name, a path or a command could be dispatched on', () => {
    // **The guarantee is the absence**, and this is where it stops being a
    // sentence in `acting.ts`. Every verb reaches the window by somebody
    // adding a method to `WebActing` and an entry to `VERBS`; what this
    // asserts is that nothing anybody added takes a name and dispatches on it.
    //
    // **Code, not prose**, which is the same correction the first test in this
    // file carries: `acting.ts` names every one of these in the comment that
    // says it does not have one, so what is read is the file with everything
    // inside backticks taken out. A test that failed on its own explanation is
    // one somebody deletes.
    const text = code(readFileSync(join(SRC, 'acting.ts'), 'utf8'))
    for (const shape of [
      'run(verb',
      'run(name',
      'call(tool',
      'startAgent',
      'setSetting',
      'writeSetting',
      'approveReview',
    ]) {
      expect(text, `acting.ts has ${shape}`).not.toContain(shape)
    }
  })

  it('declares exactly the methods the verb table has, and nothing else', () => {
    // Both directions, mechanically: a method with no verb is a door nothing
    // opens *yet*, which is the one a route somebody adds in a hurry finds —
    // and a verb with no method is a `404` nobody can explain. The names are
    // read out of the interface rather than out of an object, because the
    // interface is the thing a reviewer reads.
    // The presses a device was missing are a block of their own that `WebActing`
    // extends (`presses.ts`), and the optional thread acts are lent by a machine
    // that holds threads (`verbs-threads.ts`), read the same way.
    const text = readFileSync(join(SRC, 'acting.ts'), 'utf8')
    const block =
      /export interface WebActing extends PressActing \{([\s\S]*?)\n\}/.exec(text)?.[1] ?? ''
    expect(block, 'the WebActing block').not.toBe('')
    const pressing = readFileSync(join(SRC, 'presses.ts'), 'utf8')
    const presses = /export interface PressActing \{([\s\S]*?)\n\}/.exec(pressing)?.[1] ?? ''
    expect(presses, 'the PressActing block').not.toBe('')
    const threading = readFileSync(join(SRC, 'verbs-threads.ts'), 'utf8')
    const threads = /export interface ThreadActing \{([\s\S]*?)\n\}/.exec(threading)?.[1] ?? ''
    expect(threads, 'the ThreadActing block').not.toBe('')
    // And Settings' card presses, lent by a machine that holds its accounts and projects (`verbs-cards.ts`).
    const carding = readFileSync(join(SRC, 'verbs-cards.ts'), 'utf8')
    const cards = /export interface CardsActing \{([\s\S]*?)\n\}/.exec(carding)?.[1] ?? ''
    expect(cards, 'the CardsActing block').not.toBe('')
    const methods = [
      ...`${block}\n${presses}\n${threads}\n${cards}`.matchAll(/^ {2}([a-z][A-Za-z]*)\??\(/gm),
    ].map((one) => one[1])
    expect(methods.filter((one) => one !== 'unlocked').sort()).toEqual(
      VERBS.map((verb) => verb.name).sort(),
    )
  })

  it('declares exactly the two methods the notification table has, and nothing else', () => {
    // Both directions, mechanically, exactly as `WebActing` is held to `VERBS`.
    // The one that matters here is the
    // direction that would add a method: a `send` on this interface is one
    // line from a route, and a route is one line from a device able to make
    // this machine POST to an address of its choosing.
    const text = readFileSync(join(SRC, 'pushing.ts'), 'utf8')
    const block = /export interface WebPushing \{([\s\S]*?)\n\}/.exec(text)?.[1] ?? ''
    expect(block, 'the WebPushing block').not.toBe('')
    const methods = [...block.matchAll(/^ {2}([a-z][A-Za-z]*)\(/gm)].map((one) => one[1])
    expect(methods.filter((one) => one !== 'unlocked').sort()).toEqual(Object.keys(PUSHINGS).sort())
  })

  it('has no shape in the notification half that could send one or read one', () => {
    // The absences, in code. A `send` would make a device the thing that
    // decides when this machine reaches out; a `list` would answer with
    // another phone's endpoint, which is a URL at a push service with a
    // per-device token in it.
    const text = code(readFileSync(join(SRC, 'pushing.ts'), 'utf8'))
    for (const shape of ['send', 'notify', 'test', 'list', 'all', 'devices', 'endpoint(']) {
      expect(text.toLowerCase(), `pushing.ts has ${shape}`).not.toContain(
        `${shape.replace('(', '')}(`,
      )
    }
  })

  it('takes no path, no command and no device in a subscription’s body', () => {
    // The same cross-product the verbs get. The one that would
    // have got away is `device`: a body that could name one would be a phone
    // subscribing another, and the binding is the whole of what makes a
    // subscription safe.
    const every = {
      endpoint: 'https://web.push.apple.com/QDzVM4rMVZ1l0bT8VvPaDQ',
      p256dh: Buffer.alloc(P256DH_BYTES, 4).toString('base64url'),
      auth: Buffer.alloc(AUTH_BYTES, 7).toString('base64url'),
    }
    expect(readSubscribe(every).ok).toBe(true)
    for (const name of [
      'device',
      'path',
      'file',
      'cwd',
      'cmd',
      'command',
      'prompt',
      'setting',
      'scopes',
      'task',
      'project',
      'title',
      'body',
      'url',
    ]) {
      expect(readSubscribe({ ...every, [name]: 'anything' }).ok, name).toBe(false)
    }
  })

  it('takes no path and no command in any verb\u2019s body, over the whole table', () => {
    // The same cross-product `test/verbs.test.ts` runs, asserted here too and
    // on purpose: that file is about what a body parses to, and this one is
    // about the claims this package makes. A verb that accepted one of these
    // is the one that turns a request from a phone into execution.
    const every = {
      task: 'tade/away-steer-and-edit',
      was: 'p0.a0.q0.g0.f0.knone',
      key: 'abcdefgh12345678',
      rev: 0,
    }
    for (const verb of VERBS) {
      for (const name of ['path', 'file', 'cwd', 'cmd', 'command', 'prompt', 'setting', 'scopes']) {
        expect(verb.read({ ...every, [name]: 'anything' }).ok, `${verb.name} ${name}`).toBe(false)
      }
    }
  })
})

describe('what the surface is turned on as', () => {
  it('is off, on this machine, by default', () => {
    expect(OFF.enabled).toBe(false)
    expect(OFF.bind).toBe('loopback')
    expect(listenOn(OFF)).toEqual([])
  })

  it('reads a config that says nothing as off', () => {
    const surface = surfaceOf({
      enabled: false,
      bind: 'lan',
      port: 7654,
      trusted_hosts: ['x'],
      public: '',
      passkey_hours: 12,
      acting: false,
      orchestrator: false,
      push: false,
      push_details: false,
      install: false,
      offline: false,
    })
    // `lan` with `enabled: false` is **off**, not "on the network and
    // waiting": two decisions, and the one deciding whether anything listens
    // is read first. Nothing here can turn on what the file did not.
    expect(surface.enabled).toBe(false)
    expect(surface.bind).toBe('loopback')
    expect(surface.trustedHosts).toEqual([])
    expect(listenOn(surface)).toEqual([])
  })

  it('narrows a kept view under installing, which is narrowed under enabled', () => {
    // Three keys and one direction: nothing here can turn on what the file did
    // not, and `offline` is read **under** `install` rather than beside it —
    // what it is for is the cold open, and there is no cold open without a
    // shell to open. A key that could be on while nothing could read it is a
    // setting Tade accepts and ignores.
    const web = {
      enabled: true,
      bind: 'loopback' as const,
      port: 7654,
      trusted_hosts: [],
      public: '',
      passkey_hours: 12,
      acting: false,
      orchestrator: false,
      push: false,
      push_details: false,
      install: true,
      offline: true,
    }
    expect(surfaceOf(web)).toMatchObject({ installing: true, keepsView: true })
    expect(surfaceOf({ ...web, install: false })).toMatchObject({
      installing: false,
      keepsView: false,
    })
    expect(surfaceOf({ ...web, offline: false })).toMatchObject({
      installing: true,
      keepsView: false,
    })
    expect(surfaceOf({ ...web, enabled: false })).toMatchObject({
      installing: false,
      keepsView: false,
    })
  })

  it('listens on two addresses, explicitly, for each bind', () => {
    // `::` with `ipv6Only: false` accepts IPv4-mapped connections on many
    // systems and not all, so one listener would make which addresses are
    // served a property of the machine rather than of the setting.
    const on = (bind: 'loopback' | 'lan') =>
      listenOn(
        surfaceOf({
          enabled: true,
          bind,
          port: 1,
          trusted_hosts: [],
          public: '',
          passkey_hours: 12,
          acting: false,
          orchestrator: false,
          push: false,
          push_details: false,
          install: false,
          offline: false,
        }),
      )
    expect(on('loopback')).toEqual(['127.0.0.1', '::1'])
    expect(on('lan')).toEqual(['0.0.0.0', '::'])
  })

  it('knows this machine in each of its spellings, and nothing else', () => {
    for (const host of [
      'localhost',
      'LOCALHOST',
      'app.localhost',
      '127.0.0.1',
      '127.1.2.3',
      '::1',
      '[::1]',
    ])
      expect(loopbackHost(host), host).toBe(true)
    for (const host of [
      'localhost.evil.example',
      '192.168.1.10',
      '10.0.0.1',
      '0.0.0.0',
      '127.0.0.1.evil.example',
    ])
      expect(loopbackHost(host), host).toBe(false)
  })

  it('compares a host without its brackets or its case', () => {
    expect(sameHost('[::1]', '::1')).toBe(true)
    expect(sameHost('Studio.TS.NET', 'studio.ts.net')).toBe(true)
    expect(sameHost('a.example', 'b.example')).toBe(false)
  })
})

describe('what a session minted on an origin may ever do', () => {
  const lan = surfaceOf({
    enabled: true,
    bind: 'lan',
    port: 7654,
    trusted_hosts: ['studio.yak-bebop.ts.net'],
    public: '',
    passkey_hours: 12,
    acting: true,
    orchestrator: false,
    push: false,
    push_details: false,
    install: false,
    offline: false,
  })

  // Where each came in: this machine, and a tunnel that connects to it, on the
  // loopback listener; the wifi and a stranger's name on a public one.
  const HERE: Origin = { scheme: 'http', host: '127.0.0.1', listener: 'loopback' }
  const TUNNEL: Origin = { scheme: 'https', host: 'studio.yak-bebop.ts.net', listener: 'loopback' }
  const WIFI: Origin = { scheme: 'http', host: '192.168.1.10', listener: 'public' }
  const STRANGER: Origin = { scheme: 'https', host: 'evil.example', listener: 'public' }

  it('is trusted from this machine', () => {
    expect(trusted(HERE, lan)).toBe(true)
  })

  it('is not trusted for this machine’s name on a public listener', () => {
    // The request that *says* it is this machine, on a listener anybody can
    // reach: one header from across the internet, or a proxy on this box.
    // `thisMachine` needs both halves, so neither half alone is ever trusted.
    const claimed: Origin = { ...HERE, host: 'localhost', listener: 'public' }
    expect(thisMachine(claimed)).toBe(false)
    expect(thisMachine({ ...WIFI, listener: 'loopback' })).toBe(false)
    expect(thisMachine({ ...HERE, host: '[::1]' })).toBe(true)
    expect(trusted(claimed, lan)).toBe(false)
  })

  it('is trusted over https to a host the config trusts', () => {
    expect(trusted(TUNNEL, lan)).toBe(true)
  })

  it('is not trusted over plain HTTP off this machine', () => {
    // `bind: lan` is a read-only transport. A credential that travelled in
    // the clear across a network never buys an act, whatever is turned on
    // later (`Device.clear`).
    expect(trusted(WIFI, lan)).toBe(false)
  })

  it('is not trusted for an https host nobody wrote down', () => {
    // An `https` origin Tade was never told about is somebody else's name
    // resolving here.
    expect(trusted(STRANGER, lan)).toBe(false)
  })
})

describe('the sentences', () => {
  it('say what a LAN is, and the way out in the same breath', () => {
    expect(LAN_IS_PLAINTEXT).toContain('plain HTTP')
    expect(LAN_IS_PLAINTEXT).toContain('same wifi')
    expect(LAN_IS_PLAINTEXT).toContain('tailscale serve')
    // And the clause the away panel says, which keeps the fact and leaves the
    // way out to the bind row's own sentence — short enough for one line there.
    expect(LAN_IS_PLAINTEXT_SHORT).toContain('plain HTTP')
    expect(LAN_IS_PLAINTEXT_SHORT).toContain('same wifi')
    expect(LAN_IS_PLAINTEXT_SHORT.length).toBeLessThan(60)
  })

  it('never promise a LAN is private', () => {
    for (const sentence of [
      LAN_IS_PLAINTEXT,
      LAN_IS_PLAINTEXT_SHORT,
      PUBLIC_IS_THE_INTERNET,
      PUBLIC_IS_THE_INTERNET_SHORT,
      PASSKEY_BEFORE_ACTING,
      PASSKEY_BEFORE_ACTING_SHORT,
      COOKIES_IGNORE_PORTS,
      DEVICES_AND_AGENTS,
      ACTING_IS_NOT_YOU,
    ])
      for (const word of ['secure', 'encrypted', 'private', 'safe'])
        expect(sentence.toLowerCase(), `${word} in ${sentence.slice(0, 30)}`).not.toContain(word)
  })

  it('say a cookie prefix does not isolate ports, which is what it gets named as', () => {
    expect(COOKIES_IGNORE_PORTS).toContain('not isolated by port')
    expect(COOKIES_IGNORE_PORTS).toContain('no cookie prefix changes that')
    // And name the two mitigations that are real, because a correction with no
    // answer in it is one people scroll past.
    expect(COOKIES_IGNORE_PORTS).toContain('exact host')
    expect(COOKIES_IGNORE_PORTS).toContain('TLS')
  })

  it('say what a secure origin is, and that a private address is not one', () => {
    // The fact that surprises people, and the reason it has to be said rather
    // than discovered: a browser refuses all of this off a plain address on a
    // network and explains nothing. `127.0.0.0/8`, `::1` and `localhost` are
    // potentially trustworthy origins; `192.168.*` and `10.*` over plain HTTP
    // are not, however local they feel.
    expect(OFFLINE_NEEDS_HTTPS).toContain('secure origin')
    expect(OFFLINE_NEEDS_HTTPS).toContain('localhost')
    expect(OFFLINE_NEEDS_HTTPS).toContain('not one')
    // And the way out, in the same breath as the refusal.
    expect(OFFLINE_NEEDS_HTTPS).toContain('tailscale serve')
    expect(OFFLINE_NEEDS_HTTPS).toContain('Trusted hostnames')
    // The half people get wrong about the way out: a new name is a new
    // pairing, because a session is bound to the host it was minted on.
    expect(OFFLINE_NEEDS_HTTPS).toContain('pairs again')
    expect(OFFLINE_NEEDS_HTTPS).toContain('nothing is carried across')
    expect(OFFLINE_NEEDS_HTTPS_SHORT).toContain('LAN address is not')
  })

  it('say a 404 does not uninstall, which is the comfortable version of it', () => {
    // The whole reason `/sw.js` answers in both states. A sentence that said
    // *turning it off removes it* would be the easy half, and would be read
    // as a promise about a phone in a drawer.
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('on that device')
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('404')
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('next time that device')
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('never comes back')
    // And what stands instead: what is on the disk is the page and nothing of
    // the work, which is the thing that makes the rest survivable.
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('no project, no task, no note')
    expect(INSTALLED_IS_NOT_REVOCABLE).toContain('without a session')
    expect(INSTALLED_IS_NOT_REVOCABLE_SHORT).toContain('not before')
    for (const comfortable of ['erased', 'wiped', 'removed everywhere', 'guarantee'])
      expect(INSTALLED_IS_NOT_REVOCABLE.toLowerCase(), comfortable).not.toContain(comfortable)
  })

  it('list what a kept view holds rather than calling it minimal', () => {
    // *Minimal* and *redacted* are the words a comfortable version of this
    // would keep while dropping what was actually on the disk. So the list is
    // the sentence, and `test/offline.test.ts` holds the record to it.
    expect(LAST_VIEW_IS_A_COPY).toContain('counts and the moment')
    expect(LAST_VIEW_IS_A_COPY).toContain('no text at all')
    for (const never of ['no title', 'no intent', 'no note', 'no request', 'no name'])
      expect(LAST_VIEW_IS_A_COPY, never).toContain(never)
    expect(LAST_VIEW_IS_A_COPY).toContain('nothing can be acted on')
    expect(LAST_VIEW_IS_A_COPY).toContain('cannot be taken back')
    expect(LAST_VIEW_IS_A_COPY_SHORT).toContain('no text')
  })

  it('say the Desk keeps unsent words, who could read them, and when they go', () => {
    // *No text at all* is true of the view and not of the device, so the one
    // exception is said beside it, with the half nobody likes first.
    expect(UNSENT_IS_KEPT).toContain('to Tade or to an agent')
    expect(UNSENT_IS_KEPT).toContain('anyone who can open that browser can read')
    expect(UNSENT_IS_KEPT).toContain('when it is sent or you clear it')
    expect(UNSENT_IS_KEPT).toContain('unpaired or its session ends')
    expect(UNSENT_IS_KEPT).toContain('the next time it reaches this machine')
    expect(UNSENT_IS_KEPT).toContain('Pictures and files are never kept')
    for (const comfortable of ['encrypted', 'secure', 'private', 'safe'])
      expect(UNSENT_IS_KEPT.toLowerCase(), comfortable).not.toContain(comfortable)
  })

  it('narrow what HttpOnly does, rather than calling it an answer to XSS', () => {
    expect(HTTPONLY_IS_NOT_XSS).toContain('does not keep one from using it')
    expect(HTTPONLY_IS_NOT_XSS).toContain('builds no markup')
    expect(HTTPONLY_IS_NOT_XSS.toLowerCase()).not.toContain('survives')
  })

  it('say what a device acting is, and name what it can never reach', () => {
    // **The list is the load-bearing half**, and it is asserted item by item:
    // every one of these is a `never remote` line with an argument behind it,
    // and a control that quietly stopped naming one would be
    // the comfortable version of this sentence.
    // **Every paired device is the person's own** (§10 T1), so the sentence
    // says it acts as them before it says what the buttons never reach.
    expect(ACTING_IS_NOT_YOU).toContain('Every device you pair is yours and acts as you')
    for (const never of [
      'read a credential',
      'run a command that is not the project’s own checks, an update Tade lists or an extension’s own action',
    ]) {
      expect(ACTING_IS_NOT_YOU, never).toContain(never)
    }
    // And what acting needs, with the way out in the same breath.
    expect(ACTING_IS_NOT_YOU).toContain('https origin you named')
    // Two doors (decided 16 Dec): off this machine, nothing before the login.
    expect(ACTING_IS_NOT_YOU).toContain('only once logged in with its passkey')
    expect(ACTING_IS_NOT_YOU).toContain('paired over a network in the clear does nothing')
    expect(ACTING_IS_NOT_YOU).toContain('journal under the device')
    // **Words a device typed do reach an agent, by the one way there is**: the
    // queue. Said, because a sentence that only listed what never happens
    // would leave somebody thinking they could not.
    expect(ACTING_IS_NOT_YOU).toContain('An agent starts on the words you put in a queue')
    expect(ACTING_IS_NOT_YOU).toContain('or at once as a new agent')
    expect(ACTING_IS_NOT_YOU).toContain('change any setting')
    expect(ACTING_IS_NOT_YOU).toContain('pick up work that came from outside, which approves it')
    // The two that start something: never unseen.
    expect(ACTING_IS_NOT_YOU).toContain('only after the page has shown all of it')
    // A terminal is a shell like any other, so it is the one way past the list.
    expect(ACTING_IS_NOT_YOU).toContain('open a terminal on this machine, type in it and close it')
    expect(ACTING_IS_NOT_YOU).toContain('type into an agent’s own screen')
    expect(ACTING_IS_NOT_YOU).toContain('what is typed there runs as you')
    expect(ACTING_IS_NOT_YOU).toContain('Apart from what is typed in a terminal, acting can never')
  })

  it('names what every verb there is actually does, so the sentence cannot fall behind', () => {
    // **The failure this catches is a verb shipping and the sentence not
    // moving.** It is the one place a person deciding whether to turn acting
    // on reads what they are turning on, and the half that would quietly stop
    // being said is the half that grew. One clause per verb, matched loosely
    // because the sentence is prose and not a list — what is held is that each
    // verb's own act is in it somewhere.
    const said = ACTING_IS_NOT_YOU.toLowerCase()
    const names: Record<string, string> = {
      park: 'hold or release',
      answer: 'answer what an agent is waiting on',
      steer: 'tell one something',
      hurry: 'have it read now what it was told',
      review: 'send it your comments on the lines of its change',
      annotate: 'or the passages of its document',
      queue: 'queued work',
      done: 'mark work finished',
      stop: 'stop an agent',
      close: 'close a project',
      start: 'start one — saying nothing to it',
      remove: 'remove an agent with its worktree and branch',
      rename: 'rename it',
      model: 'switch its model',
      thinking: 'change how hard it thinks',
      account: 'another account',
      budget: 'let it spend $10 more',
      place: 'move it up or down',
      add: 'put work in a queue in your own words',
      queues: 'pause a whole queue',
      clock: 'a schedule or a watch',
      decide: 'decide about a document',
      check: 'run a project’s own checks',
      overrule: 'overrule a red one for a reason',
      merge: 'merge a review where the merge setting allows it',
      comment: 'write a comment on one as you',
      save: 'edit a file in a project’s tree and save it',
      set: 'change any setting',
      note: 'write or forget a note',
      tool: 'turn an extension or a tool server you have on or off',
      connect: 'begin a tool server’s browser sign-in',
      enable: 'turn an extension or a tool server you have on or off',
      update: 'update what tade runs',
      reload: 'reload tade itself',
      chat: 'open or close a chat',
      thread: 'pin, mute, follow, move, link or archive one',
      channel: 'make, rename, archive, pin or mute a channel',
      threadagent: 'start a thread’s own agent or stop it',
      catchup: 'mark what is new in threads read or keep it unread',
      channelmodel: 'choose what new threads in a channel run on',
      accounts: 'add, sign out, rename or remove an account, or choose who agents and tade run as',
      projects: 'link an account to a project or unlink it, or change a group',
      open: 'open a folder as a project',
      agent: 'start a new agent in your own words',
      timer: 'run, rename or remove a schedule or a watch',
      retell: 'change what queued work is told or waits for',
      branch: 'rename the branch of an agent that has a folder of its own',
      // The presses a device was missing (`presses.ts`).
      proposal: 'decide about proposed work',
      finished: 'close every finished agent',
      quit: 'stop a command or a helper tade left running in the background',
      schedule: 'make a schedule',
      hush: 'hush a watch’s trouble',
      where: 'choose whether a check runs here',
      discard: 'delete a document for a reason',
      server: 'write down a tool server of your own, off until it is turned on',
      delete: 'remove one of your own that is off with the credentials tade kept for it',
      run: 'run an extension’s own action',
      push: 'push a task’s branch — never forced',
      approve: 'approve one',
      resolve: 'resolve a conversation on it as you',
      // The Ledger's Inbox rows (piece 8).
      question: 'answer a question put to you by one of its options',
      // The Inbox's Later and what a phone looked at (`verbs-presses.ts`).
      later: 'leave an inbox item for later or bring it back',
      seen: 'say which inbox items you looked at',
      hand: 'hand an inbox item to its orchestrator now',
      dismiss: 'dismiss a failed, stuck or blocked inbox item',
      todo: 'tick an item on the to-do list or take the tick back',
      todoadd: 'put a to-do or a reminder of your own on it',
      todochange: 'reword one of your own or leave one until a time',
      leftovers: 'start an agent for each thing an agent left, or leave them all',
    }
    // Refused in words since a message says who it asks: no device can do it, so none is said to.
    const gone = ['channelanswers']
    expect([...Object.keys(names), ...gone].sort()).toEqual(VERBS.map((verb) => verb.name).sort())
    for (const [verb, clause] of Object.entries(names)) {
      expect(said, `${verb}: ${clause}`).toContain(clause)
    }
    // `tade/1`'s own act, no route's verb: a document's share link (`share-act.ts`).
    expect(said).toContain(
      'make a link that opens a document to anybody who has it or take one back',
    )
    expect(said).toContain('let a link’s readers comment or only read')
    expect(said).toContain('hand a link to somebody on your Tade Server')
  })

  it('say what a device talking to Tade is', () => {
    // **The sentence that must never get comfortable**, and the clause that
    // would go first is the one saying what stands against a stranger's words:
    // a closed list of tools, in code. A control that said *Tade is careful
    // with messages from away* would be this sentence with its argument taken
    // out.
    // **Every paired device is the person's own**, and its words are theirs.
    expect(TALKING_IS_NOT_YOU).toContain('A message from a device you paired is yours')
    expect(TALKING_IS_NOT_YOU).toContain('counts as your own words')
    // And where it is: the transcript, marked, and the journal under the id.
    expect(TALKING_IS_NOT_YOU).toContain('transcript')
    expect(TALKING_IS_NOT_YOU).toContain('journal under its id')
    for (const word of ['secure', 'encrypted', 'private', 'safe', 'harmless']) {
      expect(TALKING_IS_NOT_YOU.toLowerCase(), word).not.toContain(word)
    }
  })

  it('say what stays an act at the machine, as a list rather than a promise', () => {
    // **The list is the load-bearing half**, and every one of these has no
    // route at all — `test/routes.test.ts` reads the same names against the
    // whole of what the listener can serve. A control that quietly stopped
    // naming one would be the comfortable version of this sentence.
    for (const never of [
      'Publishing a persona',
      'granting an account',
      'writing an extension',
      'no route at all',
    ]) {
      expect(LOCAL_ONLY_ACTS, never).toContain(never)
    }
    // And what a device *can* do, in the same breath: a page that
    // only listed refusals would read as a surface nobody finished.
    for (const can of [
      'follow what the work does',
      'pick up a request from outside, which approves it',
      'with all of it shown first',
    ]) {
      expect(LOCAL_ONLY_ACTS, can).toContain(can)
    }
    expect(LOCAL_ONLY_SHORT.length).toBeLessThan(70)
  })

  it('have a short clause for the one line a control gets', () => {
    expect(TALKING_IS_NOT_YOU_SHORT.length).toBeLessThan(70)
    expect(TALKING_IS_NOT_YOU_SHORT).toContain('every paired device talks as you')
    expect(ACTING_IS_NOT_YOU_SHORT).toContain('every paired device acts as you')
    expect(ACTING_IS_NOT_YOU_SHORT.length).toBeLessThan(56)
    // And neither of them says a device acts *for* the person, which is the
    // comfortable phrasing that would make `namedBy` sound like it applied.
    for (const sentence of [ACTING_IS_NOT_YOU, ACTING_IS_NOT_YOU_SHORT]) {
      for (const comfortable of ['on your behalf', 'as if you', 'as though you']) {
        expect(sentence.toLowerCase(), comfortable).not.toContain(comfortable)
      }
    }
  })
})

describe('where a notification goes is a setting and never the environment', () => {
  /** The one file that opens a socket to an address a browser chose. */
  const sender = code(readFileSync(join(SRC, 'push-out.ts'), 'utf8'))

  it('calls the library for the cryptography and never for the sending', () => {
    // `web-push` is here as the harness for two protocols (RFC 8292, RFC 8188)
    // and for nothing else. Its own sender resolves the endpoint again — which
    // is the DNS-rebinding bug with a validator in front of it, because
    // `endpoint.ts` checked *an address* and the library would look the name
    // up a second time. So the socket is Tade's, with a `lookup` that answers
    // with the address that was checked.
    //
    // The behaviour tests beside this one would notice the swap by going red
    // on a request stub nothing called; this notices it in the source, which
    // is where somebody reading the file for the first time looks.
    // Through `webpush()`, which loads it at the first use rather than at import.
    const called = [...sender.matchAll(/webpush\(\)\.(\w+)/g)].map((found) => found[1])
    expect([...new Set(called)].sort()).toEqual(['generateRequestDetails', 'generateVAPIDKeys'])
  })

  it('reads no environment variable anywhere in this package', () => {
    // **The second reason the socket is Tade's.** `https-proxy-agent`, which
    // `web-push`'s sender uses, honours `HTTPS_PROXY` — so on a machine with
    // one set, *where Tade sends something* would be decided by a variable
    // rather than by a setting — and where Tade sends something is a setting
    // only the person's own words reach (`ASKED` in `reach.ts`). Asked of the whole package rather than of the sender, because the
    // property worth having is that nothing in the away view's data boundary
    // has an environment to be steered by.
    for (const file of FILES) {
      expect(code(readFileSync(file, 'utf8')), file).not.toContain('process.env')
    }
  })
})
