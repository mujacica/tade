// Settings › Updates on the server's desk, in words: the version line, what
// a restart would interrupt, how a run went, and what the confirm sheets say.
// Pure, with no import, so the page (`updates-view.js`) and a test read the
// same functions. The state is `/v1/updates`' (`self-update.ts`).

/** The version line: what runs, and what is newer or why that is not known. */
export function versionSaid(state) {
  const runs = `Tade ${state.version}`
  if (state.newer) return `${runs} · ${state.newer}`
  if (state.asked && !state.cannotTell) return `${runs} · the newest`
  return `${runs} · ${state.cannotTell ?? 'nobody has asked what is current'}`
}

/** When what is current was last asked, in words. */
export function askedSaid(state, now) {
  if (!state.asked) return 'never asked'
  const minutes = Math.max(0, Math.round((now - Date.parse(state.asked)) / 60_000))
  if (minutes < 1) return 'asked just now'
  if (minutes < 60) return `asked ${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `asked ${hours} h ago` : `asked ${Math.round(hours / 24)} days ago`
}

/** What a restart would interrupt, as the list under it says it. */
export function interruptsSaid(interrupts) {
  if (interrupts.length === 0)
    return 'Nothing: agents in boxes keep working, and every conversation carries on.'
  return `${interrupts.length === 1 ? '1 thing' : `${interrupts.length} things`} would be interrupted. Agents in boxes keep working.`
}

/** A run, in one line: who, when, and how it ended. */
export function runSaid(run) {
  const when = run.at.slice(0, 16).replace('T', ' ')
  if (run.ended === null) return `Running since ${when.slice(11)} UTC, started by ${run.by}.`
  if (run.ok) {
    const moved =
      run.to && run.to !== run.from
        ? `from ${run.from} to ${run.to}`
        : `on ${run.from}, nothing moved`
    return `${when} UTC · ${run.by} · updated ${moved}.`
  }
  return `${when} UTC · ${run.by} · failed${run.code === null ? '' : `, exit ${run.code}`}.`
}

/** Who may press, and why not, for the page's controls: the server's word decides at the press. */
export function pressesOf(state) {
  const running = state.running !== null
  return {
    update: {
      on: !running && state.command !== null,
      why: running
        ? 'An update is running.'
        : state.command === null
          ? `Nothing can update this server from here: ${state.cannot ?? 'its install says no command'}.`
          : null,
    },
    restart: {
      on: !running && state.restart.can,
      why: running ? 'An update is running: it restarts once it ends.' : state.restart.why,
    },
  }
}

/** The confirm sheet before an update. */
export function updateAsk(state) {
  return {
    title: 'Update the server?',
    from: `Tade ${state.version}`,
    to: state.newer ?? 'its newest',
    note: state.command,
    bullets: [
      'Runs the command above, the one its install says, as the server’s own user.',
      'Where it moves Tade, the server starts itself again onto it, and says so to everyone using it.',
      ...state.interrupts.map((one) => `Interrupts ${one.what}.`),
      'Agents in boxes keep working.',
    ],
    yes: 'Update',
    tone: 'primary',
  }
}

/** The confirm sheet before a restart. */
export function restartAsk(state) {
  return {
    title: 'Restart the server?',
    note: interruptsSaid(state.interrupts),
    bullets: [
      ...state.interrupts.map((one) => `Interrupts ${one.what}.`),
      'Everyone using the server is told, in their conversation with their Tade.',
      'Back in a few seconds; this page waits for it.',
    ],
    yes:
      state.interrupts.length === 0
        ? 'Restart'
        : `Restart and interrupt ${state.interrupts.length}`,
    tone: state.interrupts.length === 0 ? 'primary' : 'danger',
  }
}

/** What a read of `/v1/updates` means: the state, nothing to draw (not this person's), or why it failed. */
export function readOf(got) {
  if (got.status === 403 || got.status === 404) return { hidden: true }
  if (got.status !== 200) return { failed: got.json?.why ?? `The server answered ${got.status}.` }
  return { state: got.json }
}

/**
 * Following a run and the restart after it, a read at a time: where it began
 * (`wasBoot`), when (`since`) and for how long (`waitMs`), whether a restart was asked for.
 */
export function following({ wasBoot, since, waitMs, restarting = false }) {
  return { wasBoot, until: since + waitMs, waitMs, restarting, away: false, last: null }
}

/**
 * One read while following (`got`, or `error` where it threw), at `now`. Says
 * the state to draw, what to say, and whether following is over: the server
 * back as another start of itself (`boot`), the run over with no restart to
 * come, or the deadline passed — said with the last thing a read failed with,
 * since a server down mid-restart is the restart, never trouble until then.
 */
export function followed(track, { got = null, error = null }, now) {
  const next = { ...track }
  let state = null
  if (error || got?.status !== 200) {
    next.away = true
    next.last = error?.message ?? got?.json?.why ?? `the server answered ${got?.status}`
  } else {
    state = got.json
    if (state.boot !== track.wasBoot)
      return {
        track: next,
        state,
        said: `The server is back, on Tade ${state.version}.`,
        failed: false,
        end: true,
      }
    // An update that moved Tade restarts the server a moment after it ends: waited for too.
    const moved = state.last?.ok && state.last.to !== state.last.from && state.restart.can
    if (!state.running && !next.away && !next.restarting && !moved)
      return { track: next, state, said: null, failed: false, end: true }
  }
  if (now >= track.until) {
    const why = next.last ? `: ${next.last}` : ''
    return {
      track: next,
      state,
      said: `The server did not come back within ${Math.round(track.waitMs / 1000)} seconds${why}.`,
      failed: true,
      end: true,
    }
  }
  return { track: next, state, said: null, failed: false, end: false }
}

/**
 * What a press of Update or Restart came to: what to say, whether to follow
 * it (and as a restart), and the list of what a restart interrupts where the
 * server counted otherwise than the page showed.
 */
export function pressedOf(which, got) {
  if (got.status === 202)
    return {
      said: which === 'update' ? 'Updating. What it prints is below.' : got.json?.said,
      failed: false,
      follow: true,
      restarting: which === 'restart',
      interrupts: null,
    }
  return {
    said: got.json?.why ?? `The server answered ${got.status}.`,
    failed: true,
    follow: false,
    restarting: false,
    interrupts: Array.isArray(got.json?.interrupts) ? got.json.interrupts : null,
  }
}
