import { MENU_CHOICES_MOST, MENU_ITEMS_MOST, MenuSaid } from '@tade/protocol/menus'
import type { AgentMenuOut } from '@tade/web'

// One agent's menu for a `tade/1` device (`menu` read, `menus`): **the page's own answer**
// (`WebServer.linkMenu`, which is `menuHere` — the window's `menuItems` built by `agentMenuDoors`,
// cut to what that device may ask, with each item's reason where it is off) — never a second list.
// So the Mac app, a phone's app and the away page draw one function of one agent.
//
// What leaves is held to the protocol's schema (`MenuSaid`): a harness that lists more models than
// a device draws is cut and said on the item, and an item that would not fit is left out rather
// than costing the menu.

/** The page's answer as the protocol carries it: within its caps, each item checked on its own. */
export function menuSaid(menu: AgentMenuOut): MenuSaid {
  const items = menu.items.slice(0, MENU_ITEMS_MOST).flatMap((item) => {
    const act =
      item.act.kind === 'choose' && item.act.choices.length > MENU_CHOICES_MOST
        ? {
            ...item.act,
            choices: item.act.choices.slice(0, MENU_CHOICES_MOST),
            why:
              item.act.why ??
              `${item.act.choices.length - MENU_CHOICES_MOST} more are chosen at the machine`,
          }
        : item.act
    const one = MenuSaid.shape.items.element.safeParse({ ...item, act })
    return one.success ? [one.data] : []
  })
  const said = { task: menu.task.slice(0, 300), here: menu.here, items, why: menu.why }
  const whole = MenuSaid.safeParse(said)
  return whole.success
    ? whole.data
    : {
        task: said.task,
        here: said.here,
        items: [],
        why: 'that agent’s menu could not be said here',
      }
}
