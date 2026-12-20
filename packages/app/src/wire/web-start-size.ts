import { AGENT_STARTS } from '@tade/core'
import { cleanText, type WebMenus } from '@tade/web'
import { sizeLabel } from '../start-size.ts'
import { sizesForTask } from './start-size.ts'
import type { Halving } from './web-halves.ts'

/** Add only model labels and the preselection to a menu that already offers Start. */
export function withStartSizes(
  menus: WebMenus,
  deps: Pick<Halving, 'home' | 'tade' | 'config'>,
): WebMenus {
  return {
    async menu(task) {
      const menu = await menus.menu(task)
      const starts = menu?.items.filter(
        (item) => item.off === null && (item.id === 'start' || item.id === 'queue-start'),
      )
      if (!starts?.length) return menu
      if ((await deps.tade.events({ types: [...AGENT_STARTS], task })).length > 0) return menu
      const { choices, current } = await sizesForTask(deps.home, deps.config(), task)
      const startSizes = choices.map(({ size, model }) => ({
        id: size,
        label: sizeLabel(size),
        note: cleanText(model, []).text.slice(0, 200),
        current: size === current,
        off: null,
      }))
      for (const start of starts) start.startSizes = startSizes
      return menu
    },
  }
}
