import { z } from 'zod'

// One agent's menu, as `tade/1` reads it (`place.ts`'s `menu` read, `menus`): **the window's own
// list** — what a right-click on its row offers (`menuItems` in `@tade/app`), each item with the
// window's word for why it cannot be done now (`off`), cut to what the asking device may ask —
// answered by the very half away's `GET /api/agent/:project/:task/menu` answers with (`@tade/web`'s
// `agent-menu.ts`, `menuHere`). So a phone's menu and the window's are one function of one agent.
//
// **Typed, not a generic page**: a device draws it natively — a list, a picker of models grouped by
// what pays for them, a box to rename in, the removal question — and every press is a verb it
// already sends through `act`, with the body that verb takes. Nothing here is a command to run:
// `verb` is a name in the machine's verb table, looked up again there and refused where it is not.

/** The most items one menu says: the window's ~18, and a preview per dev server. */
export const MENU_ITEMS_MOST = 60
/** The most choices under one item: a harness's models across every account it may run as. */
export const MENU_CHOICES_MOST = 200

const Words = (most: number) => z.string().max(most)
const Verb = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z-]*$/)
/** What an act sends beside the verb's own fields: a name and a short value each. */
const With = z.record(z.string().min(1).max(40), z.string().max(200))

/** One choice under an item: a model, a level, an account, a start's size. */
export const MenuChoice = z.strictObject({
  /** What the act sends: the model id, the level, the account's name (`''` its own sign-in). */
  id: Words(300),
  label: Words(300),
  /** The one it is on now. */
  current: z.boolean(),
  /** Why it cannot be chosen now, in the window's own word. */
  off: Words(300).nullable(),
  note: Words(300).nullable(),
  /** The heading it is listed under (for a model, what pays for its provider); absent where none. */
  group: Words(200).optional(),
})
export type MenuChoice = z.infer<typeof MenuChoice>

/** What a press on an item's page does on the device itself: nothing asked of the machine. */
export const MENU_PAGE_DOES = [
  'open',
  'copy-branch',
  'copy-link',
  'changes',
  'share',
  'files',
  'preview',
] as const

/**
 * What pressing an item does (`agent-menu.ts`'s `MenuAct`):
 *
 * - `verb` — one `act` of `verb`, the verb's own body and `with`'s fields beside it;
 * - `type` — one `act` whose body carries what is typed, starting from `value`: one line sent as
 *   `title` (`rename`), or with `lines` several sent as `words` (`retell`); `empty` where nothing
 *   typed is an answer too;
 * - `choose` — a list, and the act carries the chosen `id` (`model`, `thinking`, `account`), or
 *   `why` none could be listed;
 * - `page` — the device's own: open the agent, copy its branch or link, its changes or files,
 *   share its changes, or open its dev server on `port` (`preview`);
 * - `here` — only at the machine, drawn off with the window's reason and never sent; `asks` where
 *   the device may ask Tade for it in words instead.
 */
export const MenuAct = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('verb'), verb: Verb, with: With.optional() }),
  z.strictObject({
    kind: z.literal('type'),
    verb: Verb,
    value: Words(8_000),
    with: With.optional(),
    lines: z.boolean().optional(),
    empty: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('choose'),
    verb: Verb,
    choices: z.array(MenuChoice).max(MENU_CHOICES_MOST),
    why: Words(300).nullable(),
  }),
  z.strictObject({
    kind: z.literal('page'),
    does: z.enum(MENU_PAGE_DOES),
    /** The dev server's port, for `preview` alone. */
    port: z.int().min(1).max(65_535).optional(),
  }),
  z.strictObject({ kind: z.literal('here'), asks: z.boolean().optional() }),
])
export type MenuAct = z.infer<typeof MenuAct>

/** One item, as the window's menu has it, and what a press on it does. */
export const MenuItem = z.strictObject({
  id: Words(80),
  label: Words(200),
  /** Why it cannot be done now, in the window's own word; null where it can. */
  off: Words(300).nullable(),
  note: Words(300).nullable(),
  danger: z.boolean(),
  /** A rule above it, where the window draws one. */
  divider: z.boolean(),
  /** The window's removal question, asked before the press: what it would lose, and what else. */
  remove: z
    .strictObject({
      lines: z.array(Words(400)).max(12),
      anyway: z.boolean(),
      resume: z.boolean(),
      finish: z.boolean(),
    })
    .optional(),
  /** The sizes a first start may take; absent on a resume, which keeps its model. */
  startSizes: z.array(MenuChoice).max(8).optional(),
  act: MenuAct,
})
export type MenuItem = z.infer<typeof MenuItem>

/** A `menu` read's answer: one agent's items, or why there are none. */
export const MenuSaid = z.strictObject({
  task: Words(300),
  /** Whether this device reads the task at all; `false` is answered with no items. */
  here: z.boolean(),
  items: z.array(MenuItem).max(MENU_ITEMS_MOST),
  /** Why there are no items, in words, where the window could not build them. */
  why: Words(300).nullable(),
})
export type MenuSaid = z.infer<typeof MenuSaid>

/** A task as a `menu` read names it: `project/name`, as a task id is written. */
export const MENU_TASK = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/

/** Whether a `menu` read asks what it may: a task by its id, an empty query, no event. */
export function menuAsked(ask: { task: string; query: string; n: number | null }): boolean {
  return ask.query === '' && ask.n === null && ask.task.length <= 200 && MENU_TASK.test(ask.task)
}
