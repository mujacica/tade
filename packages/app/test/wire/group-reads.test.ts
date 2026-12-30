import { ConfigSchema, settingsOf } from '@tade/core'
import { GroupSaid } from '@tade/protocol/groups'
import { describe, expect, it } from 'vitest'
import { groupReads } from '../../src/wire/group-reads.ts'
import { settingRev } from '../../src/wire/web-plain-settings.ts'

// One group's own Settings page for a device (`group-reads.ts`): the window's Project groups rows
// for that group alone, each with the was `set` takes, the new-group row by an empty id, and a
// query it does not read refused.

const config = ConfigSchema.parse({
  groups: { retail: { title: 'Retail' }, other: { title: 'Other' } },
  projects: {
    shop: { root: '/src/shop', group: 'retail' },
    till: { root: '/src/till' },
  },
})

function reads() {
  const rows = () => settingsOf(config)
  return { reads: groupReads({ rows, config: () => config, known: () => [] }), rows }
}

describe('a group’s own Settings page for a device', () => {
  it('says its rows alone: which projects are in it and what they share, each at its was', async () => {
    const { reads: half, rows } = reads()
    const said = GroupSaid.parse(JSON.parse((await half.read('id=retail')) ?? '{}'))
    expect(said).toMatchObject({ id: 'retail', title: 'Retail', why: null })
    const member = said.rows.find((one) => one.path === 'groups.retail.projects.shop')
    expect(member).toMatchObject({ kind: 'flag', value: 'true', section: 'Projects in it' })
    expect(said.rows.find((one) => one.path === 'groups.retail.projects.till')?.value).toBe('')
    expect(said.rows.some((one) => one.path.startsWith('groups.other'))).toBe(false)
    const group = rows().find((one) => one.id === 'project-groups')
    const setting = group?.settings.find((one) => one.path === 'groups.retail.projects.shop')
    if (group === undefined || setting === undefined) throw new Error('no row')
    expect(member?.was).toBe(settingRev(group, setting))
  })

  it('says the new-group row by an empty id, and refuses a query it does not read', async () => {
    const { reads: half } = reads()
    const fresh = GroupSaid.parse(JSON.parse((await half.read('id=')) ?? '{}'))
    expect(fresh.rows.map((one) => one.path)).toEqual(['new_group'])
    for (const query of ['', 'id=../x', 'name=retail', 'id=retail&x=1'])
      expect(await half.read(query), query).toBeNull()
    const gone = GroupSaid.parse(JSON.parse((await half.read('id=harbor')) ?? '{}'))
    expect(gone.rows).toEqual([])
    expect(gone.why).toBe('there is no group harbor here')
  })
})
