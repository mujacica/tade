import { type Config, groupTitle, NEW_GROUP, type Setting, type SettingGroup } from '@tade/core'
import { GROUP_ROWS_MOST, type GroupRowSaid, GroupSaid, groupAsked } from '@tade/protocol/groups'
import { cleanText, isCredential } from '@tade/web'
import type { WebGroupReads } from '@tade/web/reads'
import { settingRev } from './web-plain-settings.ts'

// One group of projects' own Settings page for a device (`tade/1`'s `group` read, `groupPages`):
// **the rows this machine's own Settings › Project groups draws for that group** — which projects
// are in it, what they share, its orchestrator where it is a company, and removing it — each with
// the revision the `set` verb checks (`settingRev`), so a phone writes one through the very path the
// window's Settings writes (`groupWrites` for which projects share what) and a stale screen is
// refused there. `id=` empty is the new-group row alone. A credential's row is left out whole.

/** The kinds a device draws, out of the window's (`SettingKind`): a model is a choice of words here. */
function kindOf(one: Setting): GroupRowSaid['kind'] {
  const kind = one.type.kind
  if (
    kind === 'flag' ||
    kind === 'choice' ||
    kind === 'text' ||
    kind === 'number' ||
    kind === 'act'
  )
    return kind
  return 'text'
}

function rowOf(group: SettingGroup, one: Setting, clean: (text: string) => string): GroupRowSaid {
  const type = one.type
  return {
    path: one.path,
    title: clean(one.title).slice(0, 200),
    means: clean(one.means).slice(0, 1_000),
    section: one.section ?? '',
    kind: kindOf(one),
    value: clean(one.value).slice(0, 2_000),
    fallback: clean(one.fallback).slice(0, 2_000),
    options: type.kind === 'choice' ? type.options.slice(0, 60).map((o) => clean(o)) : [],
    words: {
      on: type.kind === 'flag' ? (type.words?.on ?? '') : '',
      off: type.kind === 'flag' ? (type.words?.off ?? '') : '',
      press: type.kind === 'act' || type.kind === 'text' ? (type.press ?? '') : '',
      sure: type.kind === 'act' ? clean(type.sure) : '',
    },
    says: (one.says?.lines ?? []).slice(0, 20).map((line) => clean(line).slice(0, 400)),
    was: settingRev(group, one),
  }
}

/** The `group` read over this machine's own settings rows. */
export function groupReads(deps: {
  rows: () => readonly SettingGroup[]
  config: () => Pick<Config, 'groups'>
  known: () => readonly string[]
}): WebGroupReads {
  return {
    async read(query) {
      const id = groupAsked(query)
      if (id === null) return null
      const clean = (text: string) => cleanText(text, deps.known()).text
      const groups = deps.rows().filter((one) => one.id === 'project-groups')
      const config = deps.config()
      const whose = (one: Setting) => (id === '' ? one.path === NEW_GROUP : one.scope === id)
      const found = groups.flatMap((group) =>
        group.settings
          .filter((one) => whose(one) && !isCredential(group, one))
          .map((one) => rowOf(group, one, clean)),
      )
      const said: GroupSaid = {
        id,
        title: id === '' ? 'New group' : groupTitle(config, id),
        rows: found.slice(0, GROUP_ROWS_MOST),
        more: Math.max(0, found.length - GROUP_ROWS_MOST),
        why: id !== '' && !Object.hasOwn(config.groups, id) ? `there is no group ${id} here` : null,
      }
      // Each row held to the schema: one that would not fit costs itself, never the page.
      const kept = said.rows.filter((one) => GroupSaid.shape.rows.element.safeParse(one).success)
      return JSON.stringify({
        ...said,
        rows: kept,
        more: said.more + said.rows.length - kept.length,
      })
    },
  }
}
