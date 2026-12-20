// The Reload bar's flow, kept out of boot.js: warning, one confirmation, and
// never a lost answer retried as a new act.
import { confirmAct } from './make.js'

export async function offerReload(restarting, ctx, paint, confirm = confirmAct) {
  const before = restarting.standing()
  if (before.busy || before.going) return
  if (before.failed) {
    ctx.announce(before.said ?? 'Tade did not reload. Look in Settings before trying again.')
    paint()
    return
  }
  restarting.back()
  await restarting.press()
  const standing = restarting.standing()
  if (standing.going) return
  if (standing.failed || standing.cannot) {
    ctx.announce(standing.said ?? 'Tade did not reload.')
    paint()
    return
  }
  confirm('Reload', () => void restarting.press(), {
    sure: 'Reload? Press again',
    what: standing.said ?? '',
  })
}
