import { tadeHome } from '@tade/core'
import { serverHomeSays } from '@tade/status/server-home'
import { HomeBusyError, heldBy, Workbench } from '@tade/workbench'
import { Exit, type Io } from './io.ts'

/** Why a stopped Tade Server's home is not opened here. */
function serverStopped(home: string): string {
  return `${home} is a Tade Server's home and its server is not running, so nothing was done: opening it here would write a journal of its own beside the server's, which nothing reads. Start it (\`tade server run --home ${home}\`) and do this there, or \`tade server status --home ${home}\` says what it holds.`
}

/**
 * Why a command that opens the workbench itself rather than through
 * `withWorkbench` — `tade app`, `tade serve`, `tade chat` — must not open this
 * home, or null where it may. Asked before anything is loaded, since loading
 * extensions writes into the home too. Only a server's home held by nobody is
 * refused here: one its server holds is the busy path `Workbench.open` takes
 * anyway, because the server holds `tade.lock`.
 */
export async function serverHomeRefused(home: string): Promise<string | null> {
  if ((await serverHomeSays(home)) === null) return null
  return (await heldBy(home)) === null ? serverStopped(home) : null
}

/**
 * Run something against the workbench, or explain why we can't.
 *
 * Opening it claims the home directory, so a command run while a window is
 * open is refused rather than left to interleave its writes with the window's.
 * Commands never throw at the user: every failure is a line on stderr and an
 * exit code.
 */
export async function withWorkbench(
  io: Io,
  setExit: (code: number) => void,
  fn: (tade: Workbench) => Promise<void>,
  /**
   * Where to ask instead while a window holds the home, when "there" is not
   * enough to go on — or what to do instead, for a command that can hand its
   * work to that window (`tade task create`).
   */
  there: string | ((busy: HomeBusyError) => Promise<void>) = 'Ask it there',
): Promise<void> {
  let tade: Workbench
  const home = tadeHome()
  try {
    // A Tade Server's home is opened only by its server. Opened here, it took
    // the stopped server's home as a personal one and wrote a journal, lanes
    // and a machine of its own into it (`server-home.ts`), which nothing reads.
    // A server running holds it, and that is the busy path below as ever — the
    // commands that hand their work to it (`task park`, `queue`) still do.
    if ((await serverHomeSays(home)) !== null) {
      const holder = await heldBy(home)
      if (holder === null) {
        io.err(serverStopped(home))
        setExit(Exit.error)
        return
      }
      throw new HomeBusyError(holder, home)
    }
    tade = await Workbench.open({ home })
  } catch (err) {
    if (err instanceof HomeBusyError && typeof there === 'function') {
      try {
        await there(err)
      } catch (instead) {
        io.err(instead instanceof Error ? instead.message : String(instead))
        setExit(Exit.error)
      }
      return
    }
    io.err(
      err instanceof HomeBusyError
        ? `${err.message}. ${there}, or close it first.`
        : err instanceof Error
          ? err.message
          : String(err),
    )
    setExit(Exit.error)
    return
  }
  try {
    await fn(tade)
  } catch (err) {
    io.err(err instanceof Error ? err.message : String(err))
    setExit(Exit.error)
  } finally {
    // Closing lets go of the lanes; it does not stop them.
    await tade.close().catch(() => {})
  }
}
