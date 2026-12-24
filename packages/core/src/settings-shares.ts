import type { Config } from './config.ts'
import type { SettingGroup } from './settings.ts'
import { GUEST_IS_MATERIAL, SHARE_DAYS, SHARE_DAYS_MOST, SHARE_IS_A_LINK } from './shares.ts'

// Shares, as a person changes them: three rows, each a default a new link is
// made with. The live links themselves are not settings — they are listed
// with a revoke each, on the Desk's Settings › Shares and the window's Away
// page (`shares.ts`). Its own file because `settings.ts` is at its budget.

export function sharesGroup(config: Config): SettingGroup {
  const shares = config.shares
  return {
    id: 'shares',
    title: 'Shares',
    about: `A task’s document or its changes, handed to somebody by a link: Share copies it in one press. ${SHARE_IS_A_LINK} ${GUEST_IS_MATERIAL}`,
    keywords: ['share', 'shares', 'link', 'links', 'guest', 'reader', 'readers', 'revoke'],
    settings: [
      {
        path: 'shares.enabled',
        saidAs: ['share links', 'sharing links'],
        title: 'Share links',
        means: `on: Share makes a link anyone can open; off: no link is made, and none made before opens anything. ${SHARE_IS_A_LINK}`,
        value: String(shares.enabled),
        fallback: 'true',
        type: { kind: 'flag' },
        live: true,
        keywords: ['share', 'link', 'guest'],
      },
      {
        path: 'shares.days',
        saidAs: ['share link days', 'links last'],
        title: 'A link lasts',
        means: `days; a new link opens nothing after this — ${SHARE_DAYS_MOST} at the most`,
        value: String(shares.days),
        fallback: `${SHARE_DAYS} days`,
        type: { kind: 'number', unit: 'days' },
        live: true,
        keywords: ['expire', 'expiry', 'days', 'share'],
      },
      {
        path: 'shares.comments',
        saidAs: ['readers comment', 'guest comments'],
        title: 'Readers may comment',
        means: `on: a new link lets its readers comment, and read-only is one toggle on it; off: new links are read-only. ${GUEST_IS_MATERIAL}`,
        value: String(shares.comments),
        fallback: 'true',
        type: { kind: 'flag' },
        live: true,
        keywords: ['comment', 'read-only', 'guest', 'share'],
      },
    ],
  }
}
