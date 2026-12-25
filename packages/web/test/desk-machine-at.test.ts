import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  chosenPlace,
  keptOn,
  machineAtHeld,
  machineAtIn,
  onMachine,
} from '../src/assets/next/machine-at.js'
import { HOME, type Place, pathOf } from '../src/assets/next/place.js'

// Each machine on the rail keeps where it was left on this device — its
// project, its agent, the Work screen open — so choosing it again lands there.
// Amir, 23 Dec: "Clicking on laptop in the sidebar opens an agent, then I click
// on server open an agent, click on laptop and server back and no agent is
// selected". Switching machines must never clear what was chosen on the one left.

class Kept {
  readonly held = new Map<string, string>()
  getItem(key: string) {
    return this.held.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.held.set(key, value)
  }
}

/** The page's own globals, as a test stands them in. */
const page = globalThis as unknown as {
  localStorage?: Kept
  location?: { pathname: string; search: string }
}

const history = {
  pushed: [] as string[],
  pushState: (_s: unknown, _t: string, path: string) => void history.pushed.push(path),
}

beforeEach(() => {
  page.localStorage = new Kept()
  page.location = { pathname: '/', search: '' }
  history.pushed.length = 0
})
afterEach(() => {
  delete page.localStorage
  delete page.location
})

/** What the page does on a press of a machine's tile: choose it, and land where `chosenPlace` says. */
function press(at: ReturnType<typeof machineAtHeld>, id: string, now: Place): Place {
  const next = chosenPlace(at, id, null, now, () => history)
  at.seen(next)
  return next
}

describe('where each machine on the rail was left', () => {
  it('comes back to the agent each machine had open, switching back and forth', () => {
    const at = machineAtHeld()
    // On the laptop, an agent opened.
    let place: Place = {
      ...HOME,
      view: 'agents',
      project: 'tade',
      task: 'tade/search',
      machine: 'here',
    }
    at.seen(place)
    // To the server, and an agent opened in its second project.
    place = press(at, 'ipax', place)
    expect(place.machine).toBe('ipax')
    place = onMachine({ ...HOME, view: 'agents', project: 'web', task: 'web/page' }, place)
    expect(place.machine).toBe('ipax')
    at.seen(place)
    // Back to the laptop: its agent, as it was.
    place = press(at, 'here', place)
    expect(place).toMatchObject({ machine: 'here', project: 'tade', task: 'tade/search' })
    // To the server again: its agent, as it was.
    place = press(at, 'ipax', place)
    expect(place).toMatchObject({ machine: 'ipax', project: 'web', task: 'web/page' })
    // And the address says so, so a reload lands there too.
    expect(history.pushed.at(-1)).toBe('/?m=ipax&v=agents&j=web&t=web/page')
  })

  it('keeps it on this device past the page, and a machine never left lands on its agents', () => {
    const one = machineAtHeld()
    one.seen({ ...HOME, view: 'changes', project: 'web', of: '', machine: 'ipax' })
    const again = machineAtHeld()
    expect(pathOf(again.back('ipax'))).toBe('/?m=ipax&v=changes&j=web')
    expect(again.back('build-box')).toMatchObject({ view: 'agents', machine: 'build-box' })
  })

  it('never keeps the Inbox, which is every machine’s, and reads back only addresses of this page', () => {
    expect(keptOn({ ...HOME, view: 'you' })).toBe(false)
    expect(keptOn({ ...HOME, view: 'agents' })).toBe(true)
    expect(
      machineAtIn(JSON.stringify({ ipax: '/?m=ipax&v=agents', evil: 'https://x.invalid/' })),
    ).toEqual(new Map([['ipax', '/?m=ipax&v=agents']]))
    expect(machineAtIn('not json')).toEqual(new Map())
  })

  it('keeps an address inside a machine on it, and the Inbox on this one', () => {
    const there = { ...HOME, view: 'agents', machine: 'ipax' }
    expect(onMachine({ ...HOME, view: 'notes' }, there).machine).toBe('ipax')
    expect(onMachine({ ...HOME, view: 'you' }, there).machine).toBe('here')
  })
})
