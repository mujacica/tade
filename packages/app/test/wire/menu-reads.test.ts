import { MENU_CHOICES_MOST, MENU_ITEMS_MOST } from '@tade/protocol/menus'
import type { AgentMenuOut, MenuChoiceIn, MenuItemIn } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { menuSaid } from '../../src/wire/menu-reads.ts'

function item(id: string, over: Partial<MenuItemIn> = {}): MenuItemIn {
  return {
    id,
    label: id,
    off: null,
    note: null,
    danger: false,
    divider: false,
    act: { kind: 'verb', verb: 'open' },
    ...over,
  }
}

function menu(items: MenuItemIn[]): AgentMenuOut {
  return { task: 'app/one', here: true, items, why: null }
}

function choice(n: number): MenuChoiceIn {
  return { id: `model-${n}`, label: `Model ${n}`, current: false, off: null, note: null }
}

describe('menuSaid', () => {
  it('cuts choices past the protocol cap and says the cut on the item', () => {
    const choices = Array.from({ length: MENU_CHOICES_MOST + 2 }, (_, n) => choice(n))
    const said = menuSaid(
      menu([
        item('model', {
          act: { kind: 'choose', verb: 'model', choices, why: null },
        }),
      ]),
    )

    const act = said.items[0]?.act
    if (act?.kind !== 'choose') throw new Error('the model item lost its choices')
    expect(act.choices.map((one) => one.id)).toEqual(
      choices.slice(0, MENU_CHOICES_MOST).map((one) => one.id),
    )
    expect(act.why).toBe('2 more are chosen at the machine')
  })

  it('leaves out items past the protocol cap', () => {
    const items = Array.from({ length: MENU_ITEMS_MOST + 2 }, (_, n) => item(`item-${n}`))
    const said = menuSaid(menu(items))

    expect(said.items.map((one) => one.id)).toEqual(
      items.slice(0, MENU_ITEMS_MOST).map((one) => one.id),
    )
  })

  it('drops an item that fails the protocol schema without costing the rest', () => {
    const said = menuSaid(
      menu([item('before'), item('invalid', { label: 'x'.repeat(201) }), item('after')]),
    )

    expect(said.items.map((one) => one.id)).toEqual(['before', 'after'])
    expect(said.why).toBeNull()
  })
})
