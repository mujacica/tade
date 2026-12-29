import { describe, expect, it } from 'vitest'
import { projectCardsPage } from '../src/assets/next/project-cards.js'

// Projects on the Desk (`project-cards.js`): a card per project, and one
// project's own page. Its rows in Settings, and what its agents reached for
// outside it, are drawn by Settings alone, so its page has to lead there.

describe('one project’s page', () => {
  const answer = {
    projects: [{ name: 'ledger', company: null, runsOn: 'northwind', work: [], offers: [] }],
  }

  it('leads to its own rows in Settings', () => {
    const rows = projectCardsPage(answer, 'ledger').parts.flatMap((part) => part.rows)
    expect(rows.find((one) => one.name === 'Its other settings')?.to).toEqual({
      page: 'settings',
      at: 'projects/ledger',
    })
  })
})
