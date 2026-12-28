// A task's name out of what somebody asked for: the first four words of it,
// lower case, joined with hyphens. Kept verbatim beside the name in the task
// file (`intent_spoken`); this is only the handle.

/** `Fix the flaky checkout test` as `fix-the-flaky-checkout`; `task` where nothing is left. */
export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join('-')
  return slug.length > 0 ? slug : 'task'
}
