import { describe, expect, it } from 'vitest'
import { roleChanges } from '../src/desk/people-view.js'

// What `/people` offers on somebody's row to change their role. The rules —
// only the owner makes or unmakes an admin, nobody changes the owner — are the
// team's (`people.test.ts`); the page has only to offer every role the server
// takes, so an owner can make an admin and take admin away.

describe('the role buttons on /people', () => {
  it('offers every other role, admin included, and takes admin away', () => {
    expect(roleChanges('member')).toEqual([
      { role: 'admin', label: 'Make an admin' },
      { role: 'viewer', label: 'Make a viewer' },
    ])
    expect(roleChanges('viewer').map((one) => one.role)).toEqual(['admin', 'member'])
    expect(roleChanges('admin')).toEqual([
      { role: 'member', label: 'Make a member' },
      { role: 'viewer', label: 'Make a viewer' },
    ])
  })

  it('offers nothing for the owner', () => {
    expect(roleChanges('owner')).toEqual([])
  })
})
