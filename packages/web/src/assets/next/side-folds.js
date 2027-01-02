// Which sections of a project's side are open, kept on this device: what was folded stays folded
// when the page is opened again. One preference for the side, not one a project, as the Agents
// list's Hide finished is.

const FOLDS_KEY = 'tade:side:folds'

/** What was last chosen for each section: true where it was opened. Nothing said is its own way. */
export function foldsKept(storage) {
  try {
    const said = JSON.parse((storage ?? globalThis.localStorage)?.getItem(FOLDS_KEY) ?? '{}')
    return said !== null && typeof said === 'object' && !Array.isArray(said) ? said : {}
  } catch (err) {
    // Blocked storage, or words that are not ours: every section is as it comes.
    if (err?.name === 'SecurityError' || err instanceof SyntaxError) return {}
    throw err
  }
}

/** Keep one section's fold, at the press. */
export function keepFold(key, open, storage) {
  const all = { ...foldsKept(storage), [key]: open }
  try {
    const kept = storage ?? globalThis.localStorage
    kept?.setItem(FOLDS_KEY, JSON.stringify(all))
  } catch (err) {
    // It still holds for this page where browser storage is blocked or full.
    if (err?.name === 'SecurityError' || err?.name === 'QuotaExceededError') return
    throw err
  }
}
