import { describe, expect, it } from 'vitest'
import { ELIDED } from '../src/fields.ts'
import {
  cleanScreen,
  cleanText,
  KNOWN_FLOOR,
  SCREEN,
  screenWithoutCredentials,
  withoutCredentials,
} from '../src/screen.ts'
import { HELD_KEY, PRIVATE, screenText } from './fixtures.ts'

// What of an agent's screen may leave the machine.
//
// Asked against the fixture's own strings rather than against a kind of
// string: a scrubber tested for "no `sk-`" passes on every key that does not
// start with one, and the key `known` exists for looks like nothing at all.

const cleaned = (text = screenText(), known: readonly string[] = [HELD_KEY]) =>
  cleanScreen(text, known)
const joined = (text?: string, known?: readonly string[]) => cleaned(text, known).lines.join('\n')

describe('what is taken off an agent’s screen', () => {
  it('takes out every machine path, the Windows kind included', () => {
    const said = joined()
    expect(said).not.toContain(PRIVATE.root)
    expect(said).not.toContain('testperson')
    expect(said).toContain(`$ cat ${ELIDED}`)
  })

  it('takes out a key Tade holds, by its value, even where it looks like nothing', () => {
    expect(joined()).not.toContain(HELD_KEY)
    // And the same screen with nothing known keeps it: the patterns cannot see
    // a key with no shape, which is the whole reason the window hands its keys
    // over rather than trusting a list of shapes.
    expect(joined(screenText(), [])).toContain('Hq4ZpLw8Rt')
  })

  it('finds a key the terminal wrapped onto two rows, on both of them', () => {
    const rows = cleaned().lines
    // Neither half of it survives, though neither row ever held all of it.
    expect(rows.join('')).not.toContain(HELD_KEY.slice(0, 10))
    expect(rows.join('')).not.toContain(HELD_KEY.slice(10))
    expect(rows.some((row) => row.endsWith(`const KEY = "${ELIDED}`))).toBe(true)
  })

  it('takes out what is shaped like a credential, and keeps the name beside it', () => {
    const said = joined()
    expect(said).not.toContain(PRIVATE.credential)
    // A value that looks like nothing, beside a name that says what it is.
    expect(said).not.toContain(PRIVATE.opaque)
    expect(said).toContain(`ANTHROPIC_API_KEY=${ELIDED}`)
    expect(said).toContain(`GITHUB_TOKEN=${ELIDED}`)
    expect(said).toContain(`Bearer ${ELIDED}`)
  })

  it('takes a private key’s whole block, not only the line that names it', () => {
    const said = joined()
    expect(said).not.toContain('b3BlbnNzaC1')
    expect(said).not.toContain('PRIVATE KEY')
  })

  it('takes a password out of a URL and leaves the rest of it', () => {
    const said = joined('git clone https://amir:Wq8zR2kLm4@example.invalid/acme/app.git')
    expect(said).not.toContain('Wq8zR2kLm4')
    expect(said).toContain(`https://${ELIDED}@example.invalid/acme/app.git`)
  })

  it('takes out every character that reorders or hides what is drawn around it', () => {
    const said = joined()
    const points = [...said].map((one) => one.codePointAt(0) ?? 0)
    const hidden = (at: number) =>
      (at >= 0x202a && at <= 0x202e) ||
      (at >= 0x2066 && at <= 0x2069) ||
      (at >= 0x200b && at <= 0x200f)
    expect(points.filter(hidden)).toEqual([])
    // Controls other than the row breaks themselves.
    expect(points.filter((at) => (at < 0x20 && at !== 0x0a) || at === 0x7f)).toEqual([])
    expect(said).toContain('done evil here')
  })

  it('says how many things it took out, and never what they were', () => {
    const answer = cleaned()
    // The path, the two values after a name, the bearer, the Windows path, the
    // private key's block, and the key across the wrap.
    expect(answer.taken).toBe(7)
    expect(JSON.stringify(answer)).not.toContain('sk-fake')
  })
})

describe('what is left alone', () => {
  it('keeps what the agent was doing, which is what somebody opened the page for', () => {
    const said = joined()
    expect(said).toContain('✻ Reading the adapter')
    expect(said).toContain('4 files touched, the tests pass')
    expect(said).toContain('https://example.invalid')
    // A comment marker is not a path, and a page that took it out would say
    // something was there that was not.
    expect(said).toContain('" // the adapter')
  })

  it('looks for no key shorter than the floor, which would only be taking words out', () => {
    expect(KNOWN_FLOOR).toBeGreaterThanOrEqual(8)
    expect(joined('yes, the tests pass', ['yes'])).toBe('yes, the tests pass')
  })

  it('does not take a usage figure for a credential', () => {
    expect(joined('tokens: 1234 · cost $0.12')).toBe('tokens: 1234 · cost $0.12')
  })

  it('says plainly that a value shaped like nothing, beside nothing, is not found', () => {
    // **The other half of `GRANT_MEANS.lanes`, held.** A key that has no
    // issuer's prefix, sits beside no name and is not one Tade holds is a word
    // like any other. A test that pretended otherwise would be the comfortable
    // half of the sentence.
    expect(joined(`  ${PRIVATE.opaque}`, [])).toBe(`  ${PRIVATE.opaque}`)
  })
})

describe('how much of a screen goes', () => {
  it('sends the newest rows and counts the ones above them, never the scrollback', () => {
    const many = Array.from({ length: 300 }, (_, at) => `row ${at}`).join('\n')
    const answer = cleanScreen(many, [])
    expect(answer.lines).toHaveLength(SCREEN.lines)
    expect(answer.lines.at(-1)).toBe('row 299')
    expect(answer.above).toBe(300 - SCREEN.lines)
  })

  it('cuts a row at the width on whole characters, and counts it', () => {
    const long = '🔧'.repeat(SCREEN.width + 5)
    const answer = cleanScreen(long, [])
    expect([...(answer.lines[0] ?? '')]).toHaveLength(SCREEN.width)
    expect(answer.cut).toBe(1)
  })

  it('drops the empty rows under the last thing drawn', () => {
    expect(cleanScreen('one\ntwo\n\n\n   \n', []).lines).toEqual(['one', 'two'])
  })

  it('still finds a key wrapped from the row above the first one kept', () => {
    // The row the budget cuts off is joined to the first row kept before the
    // cut, so half a key cannot ride in at the top of the screen.
    const wide = 60
    const line = `${'x'.repeat(wide - 10)}${HELD_KEY}`
    const rows = [line.slice(0, wide), line.slice(wide), ...Array(SCREEN.lines - 1).fill('ok')]
    const answer = cleanScreen(rows.join('\n'), [HELD_KEY])
    expect(answer.lines[0]).toBe(ELIDED)
    expect(answer.lines.join('')).not.toContain(HELD_KEY.slice(10))
  })
})

// The same rule on what keeps its colours and its lines: what a phone's full
// view is sent (`far-clean.ts`). Every key here is made up.
describe('what is taken out of text that keeps its colours', () => {
  const ESC = String.fromCharCode(27)
  const KEY = 'madeup0key1of2no3shape4atall'
  const ROW = 40
  const row = (text: string) => text.padEnd(ROW, '.')
  const taken = (text: string, known: readonly string[] = [KEY]) => withoutCredentials(text, known)
  const wrapped = (before: string, text: string) => {
    const line = before + text
    const rows: string[] = []
    for (let at = 0; at < line.length; at += ROW) rows.push(line.slice(at, at + ROW))
    return rows
  }

  describe('a key a terminal wrapped', () => {
    it.each([1, 8, KEY.length - 1])(
      'is taken out on both rows, with %i of it on the first',
      (n) => {
        const rows = wrapped('-'.repeat(ROW - n), KEY)
        expect(taken([...rows, 'after'].join('\n'))).toBe(
          `${'-'.repeat(ROW - n)}${ELIDED}\n${ELIDED}\nafter`,
        )
      },
    )

    it('is taken out of every row it runs over, and what follows it on the last stays', () => {
      const long = `${KEY}${'q7w8e9'.repeat(12)}`
      const rows = wrapped('key is ', `${long} and on`)
      expect(rows.length).toBeGreaterThan(2)
      const said = taken(rows.join('\n'), [long])
      expect(said.split('\n')).toHaveLength(rows.length)
      expect(said).toBe(`key is ${ELIDED}\n${ELIDED}\n${ELIDED} and on`)
    })

    it('is taken out where both rows are coloured, and their colours stay', () => {
      const [one = '', two = ''] = wrapped('-'.repeat(30), KEY)
      const said = taken(`${ESC}[32m${one}${ESC}[0m\n${ESC}[32m${two}${ESC}[0m`)
      expect(said).toBe(
        `${ESC}[32m${'-'.repeat(30)}${ELIDED}${ESC}[0m\n${ESC}[32m${ELIDED}${ESC}[0m`,
      )
    })

    it('is found where a wide character is on its row, which takes two of its columns', () => {
      for (const wide of ['漢', '\u{1f527}', 'é']) {
        const columns = wide.startsWith('e') ? 1 : 2
        const first = `${wide}${'-'.repeat(ROW - columns - 10)}${KEY.slice(0, 10)}`
        const said = taken([row('full'), first, KEY.slice(10)].join('\n'))
        expect(said, wide).not.toContain(KEY.slice(0, 10))
        expect(said, wide).not.toContain(KEY.slice(10))
      }
    })

    it('is never made of rows that are not one line', () => {
      // A short row ended where it was ended: the next one is another line.
      const text = [row('full'), `is ${KEY.slice(0, 10)}`, KEY.slice(10)].join('\n')
      expect(taken(text)).toBe(text)
      // Nor is a narrow list a screen whose every row is full.
      const list = `check\nouts1`
      expect(taken(list, ['checkouts1'])).toBe(list)
    })

    it('joins nothing for a shape, so a full row never takes the next one’s words', () => {
      const shaped = `sk-${'a1b2'.repeat(5)}`
      const text = `${shaped.padStart(ROW, '-')}\nordinary words`
      expect(taken(text, [])).toContain('\nordinary words')
    })
  })

  describe('a key with a colour change inside it', () => {
    it('is taken out once, and every colour stays', () => {
      const text = `is ${ESC}[1;31m${KEY.slice(0, 9)}${ESC}[0m${KEY.slice(9)}${ESC}[38:5:2m end`
      expect(taken(text)).toBe(`is ${ESC}[1;31m${ELIDED}${ESC}[0m${ESC}[38:5:2m end`)
    })

    it('is found by its shape where it, or the name before it, is coloured', () => {
      const shaped = `sk-${'a1b2'.repeat(5)}`
      expect(taken(`${ESC}[32m${shaped.slice(0, 8)}${ESC}[33m${shaped.slice(8)}`, [])).not.toMatch(
        /a1b2/,
      )
      expect(taken(`${ESC}[36mAPI_KEY${ESC}[0m=${ESC}[33mwords9like8this`, [])).toBe(
        `${ESC}[36mAPI_KEY${ESC}[0m=${ESC}[33m${ELIDED}`,
      )
    })

    it('is still found in a link’s own address', () => {
      const text = `${ESC}]8;;https://x.invalid/${KEY}${ESC}\\words${ESC}]8;;${ESC}\\`
      expect(taken(text)).not.toContain(KEY)
      expect(taken(text)).toContain('words')
    })

    it('leaves ordinary text with colour in it as it was, every character', () => {
      const text = `${ESC}[32m✓${ESC}[0m passed ${ESC}[1mtests/pay.ts${ESC}[0m\n${row('full')}\nthen`
      expect(taken(text)).toBe(text)
    })
  })

  describe('a private key whose first line has scrolled off', () => {
    const body = (n: number) => `${'Ab3+/Cd4'.repeat(7)}Zz${String(n).padStart(2, '0')}xyzw`
    const END = '-----END OPENSSH PRIVATE KEY-----'

    it('is taken out up from its last line, its short last row too', () => {
      const said = taken([body(1), body(2), 'Ab3=', END, '$ ls'].join('\n'), [])
      expect(said).toBe([ELIDED, ELIDED, ELIDED, ELIDED, '$ ls'].join('\n'))
    })

    it('is taken out where it is numbered, boxed, coloured or carries its own headers', () => {
      for (const rows of [
        [`  11  ${body(1)}`, `  12  ${body(2)}`, `  13  ${END}`],
        [`│ ${body(1)} │`, `│ ${body(2)} │`, `│ ${END} │`],
        [`${ESC}[32m${body(1)}${ESC}[0m`, `${ESC}[32m${body(2)}`, `${END}${ESC}[0m`],
        ['Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,0A1B', '', body(1), body(2), END],
      ]) {
        const said = taken(rows.join('\n'), [])
        expect(said).not.toContain('Ab3+/Cd4')
        expect(said).not.toContain('0A1B')
        expect(said.split('\n')).toHaveLength(rows.length)
      }
    })

    it('leaves the words above it, and what only names one', () => {
      const above = taken(['reading the file', '$ cat key', body(1), END].join('\n'), [])
      expect(above).toBe(['reading the file', '$ cat key', ELIDED, ELIDED].join('\n'))
      const named = `done\nreading\n${END}`
      expect(taken(named, [])).toBe(`done\nreading\n${ELIDED}`)
      const prose = 'withoutCredentialsAnywhere\nan END PRIVATE KEY line closes it'
      expect(taken(prose, [])).toBe(prose)
    })

    it('leaves a certificate’s body, which is drawn the same and is nobody’s secret', () => {
      const cert = [body(1), body(2), '-----END CERTIFICATE-----'].join('\n')
      expect(taken(cert, [])).toBe(cert)
    })

    it('takes out the middle of one Tade knows, with neither end on the screen', () => {
      const known = ['-----BEGIN PRIVATE KEY-----', body(1), body(2), body(3), END].join('\n')
      const text = `above\n${body(2)}\n${body(3)}`
      expect(taken(text, [known])).toBe(`above\n${ELIDED}\n${ELIDED}`)
    })
  })

  it('keeps a line for each line, whatever was taken out of it', () => {
    const key = 'firstlineofone\nsecondlineofone'
    expect(taken(`a\n${key}\nb`, [key])).toBe(`a\n${ELIDED}\n${ELIDED}\nb`)
  })
})

// What a screen does to a key: the two places that clean one, by the same rows.
describe('what is taken out of rows a terminal drew', () => {
  const KEY = 'abcdEFGH1234abcdEFGH1234abcdEFGH1234abcd'
  const both: [string, (rows: string[], known?: string[]) => string[]][] = [
    [
      'screenWithoutCredentials',
      (rows, known = []) => screenWithoutCredentials(rows.join('\n'), known).split('\n'),
    ],
    ['cleanScreen', (rows, known = []) => cleanScreen(rows.join('\n'), known).lines],
  ]
  describe.each(both)('%s', (_, clean) => {
    it('hides the end of a key on the next row, and what follows that stays', () => {
      const rows = [`AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 38)}`, 'cd and on', 'more']
      expect(clean(rows)).toEqual(['AWS_SECRET_ACCESS_KEY=…', '… and on', 'more'])
    })

    it('hides a key drawn again over its name, with a prompt between', () => {
      const rows = [
        `echo past""ed; echo AWS_SECRET_ACCESS_KEY=${KEY.slice(0, 18)}`,
        `${KEY.slice(18)}Box:repo someone$ echo past""ed; echo`,
        KEY,
        'pasted',
      ]
      expect(clean(rows)).toEqual([
        'echo past""ed; echo AWS_SECRET_ACCESS_KEY=…',
        '… someone$ echo past""ed; echo',
        '…',
        'pasted',
      ])
    })

    it('hides a piece of a key it found, over the end of a row that is not full', () => {
      const rows = ['-'.repeat(60), `TOKEN=${KEY}`, 'and abcdEF', 'GH1234ab is it']
      expect(clean(rows)).toEqual(['-'.repeat(60), 'TOKEN=…', 'and …', '… is it'])
    })

    it('hides half of a key Tade knows, where the rest of it is on no row', () => {
      expect(clean([`$ ${KEY.slice(0, 20)}`], [KEY])).toEqual(['$ …'])
      // What two paths share is everybody's.
      expect(clean(['$ cd /home/me/projects/app'], ['/home/me/projects/agent.sock'])).toEqual(
        clean(['$ cd /home/me/projects/app']),
      )
    })

    it('hides a value under a name whose row ended in a space, and a key whose space did', () => {
      expect(clean([`${'-'.repeat(50)} password:`, 'abcdEFGH1234']).at(1)).toBe('…')
      const said = 'correct horse battery'
      const rows = [`${'-'.repeat(27)} correct horse`, 'battery', '='.repeat(42)]
      expect(clean(rows, [said])).toEqual([`${'-'.repeat(27)} …`, '…', rows[2]])
    })
  })
})

// A tool's answer is often one line of a whole bundle, and cleaning it on the
// window's thread is the window frozen for as long. So what is held is how the
// cost grows, and never a time: four times the text is about four times the
// work, where a pattern that tries again from every place in a run is sixteen.
describe('what cleaning costs', () => {
  const RUNS = [
    '1.1.1.',
    'a.b-c_',
    'token',
    'token.',
    '-ey',
    '-eyabcdefgh',
    'eyabcdefgh.',
    'a+',
    'sk-',
    'ghp_abc-',
    'a://b:c:',
    'bearer ',
    'token =',
    ',',
    'Ab3+/Cd4',
    '-----BEGIN PRIVATE KEY ',
  ]
  /**
   * What one run of it costs, over long enough to be work and not the clock, and
   * short enough that a busy machine is seldom at something else meanwhile.
   */
  const took = (work: () => void): number => {
    const from = performance.now()
    let times = 0
    let spent = 0
    while (spent < 0.3) {
      work()
      times += 1
      spent = performance.now() - from
    }
    return spent / times
  }
  /**
   * How much more one costs than the other: the fastest of forty of each, which is
   * what a busy machine moves least, in turn so that what slows it slows both.
   */
  const times = (long: () => void, short: () => void): number => {
    let [most, least] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
    for (let n = 0; n < 40; n += 1) {
      least = Math.min(least, took(short))
      most = Math.min(most, took(long))
    }
    return most / least
  }
  const cleaners: [string, (text: string) => unknown][] = [
    ['withoutCredentials', (text) => withoutCredentials(text, [HELD_KEY])],
    ['screenWithoutCredentials', (text) => screenWithoutCredentials(text, [HELD_KEY])],
    [
      'a row being written',
      (text) => screenWithoutCredentials(text, [HELD_KEY], { widths: [80], open: 0 }),
    ],
    ['cleanText', (text) => cleanText(text, [HELD_KEY])],
    ['cleanScreen', (text) => cleanScreen(text, [HELD_KEY])],
  ]
  for (const [name, clean] of cleaners) {
    it.each(RUNS)(
      `grows in step with the text: ${name}, a line of %j`,
      (unit) => {
        const line = (length: number) => `${unit.repeat(Math.ceil(length / unit.length))}x`
        // Four times the text, held to ten times the cost: a machine doing
        // something else has room, and a cost that grows with the square has none.
        const [short, long] = [line(2_000), line(8_000)]
        expect(
          times(
            () => clean(long),
            () => clean(short),
          ),
        ).toBeLessThan(10)
      },
      120_000,
    )
  }

  it('hides what it hid: every shape, after text that nearly is one', () => {
    const body = 'Zq9LmN4rT7wXy2Kd'
    const made = [
      `API_KEY=${body}`,
      `my.secret-name: "${body}"`,
      `--token=${body}`,
      `token.token.token = '${body}'`,
      `{"passwd":"${body}"}`,
      `x.password\n: ${body}`,
      `eyAAAABBBBcc.ddddEEEE.${body}`,
      `a-ey-eyAAAABBBBcc.ddddEEEE.${body}`,
      `eyAAAABBBBcc.eyDDDDEEEEff.ggggHHHH.${body}`.replace(`.${body}`, body),
      `git+ssh://user:${body}@host`,
      `1a+b://user:${body}@host`,
      `postgres://x:y://user:${body}@host`,
      `Bearer ${body}`,
    ]
    for (const one of made) {
      for (const before of ['', 'token.', '1.1.1. ', 'a+a+ ', 'ey-', 'http://a ']) {
        expect(withoutCredentials(`${before}${one}`, []), `${before}${one}`).not.toContain(body)
      }
    }
  })
})
