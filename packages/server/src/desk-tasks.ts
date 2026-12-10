// A task's own page on the desk (design §8.3, §8.4): `<origin>/desk/tasks/<project>/<task>`,
// the desk opened on that task's agent's conversation. A boxed commit names it
// as `Tade-Session:` (`server-github.ts`); the desk serves its page there and
// its script reads the task back out of the address the same way (`desk.js`).

/** Where a task's own page on the desk begins. */
const TASK_PAGE = '/desk/tasks/'

/**
 * A task's page on the desk served at `origin` — `<origin>/desk/tasks/<project>/<task>`,
 * each part of its id encoded — which opens that task's agent's conversation, and
 * which a boxed commit's `Tade-Session:` names (design §8.3, `server-github.ts`).
 */
export function taskOnDesk(origin: string, task: string): string {
  return `${origin.replace(/\/+$/, '')}${TASK_PAGE}${task.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * The task a desk path names (`taskOnDesk`'s, as a browser asks for it), or null
 * where it names none: a project and a task, no part empty, `.` or `..`, and
 * no part that decodes to a slash and so would name another task.
 */
export function taskOfDeskPath(path: string): string | null {
  if (!path.startsWith(TASK_PAGE)) return null
  const parts = path.slice(TASK_PAGE.length).split('/')
  if (parts.length < 2) return null
  let decoded: string[]
  try {
    decoded = parts.map(decodeURIComponent)
  } catch (err) {
    // An address that is not percent-encoded names no task; anything else is ours.
    if (err instanceof URIError) return null
    throw err
  }
  if (decoded.some((part) => part === '' || part === '.' || part === '..' || /[/\\\0]/.test(part)))
    return null
  return decoded.join('/')
}
