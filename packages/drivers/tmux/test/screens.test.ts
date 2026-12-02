import { describe, expect, it } from 'vitest'
import { Screens, type Viewer, viewerFrom } from '../src/screens.ts'

// Which of the screens on a lane sets its size, without a tmux: the rule the
// conformance suite holds with real terminals, and the corners of it a real
// terminal cannot be put in on purpose.

const OWN = { cols: 122, rows: 37 }
const LAPTOP = { cols: 330, rows: 63 }
const PHONE = { cols: 60, rows: 40 }

const at = (id: string, size: { cols: number; rows: number }, activity = 100): Viewer => ({
  id,
  window: '@1',
  activity,
  ...size,
})
/** The clock a look is made by, in the seconds tmux counts. */
const s = (seconds: number) => seconds * 1_000

describe('which screen sets a lane’s size', () => {
  it('leaves a lane nobody is looking at as it is', () => {
    expect(new Screens().look([], OWN, s(1))).toBeNull()
  })

  it('is the terminal looking, whatever its Tade draws it at before or after a look', () => {
    const screens = new Screens()
    screens.drawnAt(OWN, false, s(100))
    expect(screens.look([at('1', LAPTOP)], OWN, s(101))).toEqual(expect.objectContaining(LAPTOP))
    screens.drawnAt({ cols: 90, rows: 20 }, false, s(102))
    expect(screens.look([at('1', LAPTOP)], LAPTOP, s(103))).toEqual(LAPTOP)
  })

  it('goes back to its Tade’s size once when the last terminal goes, and then leaves it', () => {
    const screens = new Screens()
    screens.drawnAt(OWN, false, s(100))
    screens.look([at('1', LAPTOP)], OWN, s(101))
    expect(screens.look([], LAPTOP, s(102))).toEqual(OWN)
    expect(screens.look([], LAPTOP, s(103))).toBeNull()
  })

  it('a Tade started again keeps the terminal the lane already fills, over one tmux calls newer', () => {
    // The laptop was resized last, which tmux does not count as activity.
    const screens = new Screens()
    const both = [at('1', LAPTOP, 100), at('2', PHONE, 200)]
    expect(screens.look(both, LAPTOP, s(300))).toEqual(LAPTOP)
    expect(screens.look(both, LAPTOP, s(301))).toEqual(LAPTOP)
  })

  it('a Tade started again gives a lane filling nothing to the terminal last active', () => {
    const screens = new Screens()
    const both = [at('1', LAPTOP, 200), at('2', PHONE, 100)]
    expect(screens.look(both, OWN, s(300))).toEqual(LAPTOP)
  })

  it('a terminal that grew is the one used, though no key came from it', () => {
    const screens = new Screens()
    screens.look([at('1', LAPTOP, 100), at('2', PHONE, 200)], PHONE, s(300))
    const grown = { cols: 331, rows: 63 }
    expect(screens.look([at('1', grown, 100), at('2', PHONE, 200)], PHONE, s(301))).toEqual(grown)
  })

  it('leaves the size at the terminal left when the Tade that was setting it closes', () => {
    const screens = new Screens()
    screens.look([at('1', LAPTOP)], LAPTOP, s(101))
    expect(screens.left()).toBeNull()
    screens.drawnAt(OWN, true, s(102))
    expect(screens.look([at('1', LAPTOP)], LAPTOP, s(103))).toEqual(OWN)
    expect(screens.left()).toEqual(LAPTOP)
  })
})

describe('a terminal as tmux lists it', () => {
  it('reads one', () => {
    expect(viewerFrom('client|@3|4242|330|63|1796219218|attached,focused,UTF-8')).toEqual({
      id: '4242',
      window: '@3',
      cols: 330,
      rows: 63,
      activity: 1_796_219_218,
    })
  })

  it('is nobody where it has no size to give, or no say in it', () => {
    for (const row of [
      '',
      '@3|0||||4242|120|40',
      'client|@3|4242|0|0|1796219218|attached',
      'client|@3|4242|330||1796219218|attached',
      'client|@3|4242|330|63|1796219218|attached,control-mode',
      'client|@3|4242|330|63|1796219218|attached,ignore-size',
      'client||4242|330|63|1796219218|attached',
    ]) {
      expect(viewerFrom(row), row).toBeNull()
    }
  })
})
