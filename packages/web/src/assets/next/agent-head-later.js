// `agent-head.js`, read when an agent is first opened, never with the page.

let head = null
let reading = null
let waiting = []
let trouble = null

/** Why it could not be read last time, or null. */
export const agentHeadTrouble = () => trouble

/** Read it and wait for it. */
export async function agentHeadRead() {
  agentHead()
  await reading
  return head
}

/** Read again at the next ask, where it could not be: never by itself. */
export function agentHeadAgain() {
  if (head === null && trouble !== null) reading = null
}

/** The module, or null while it is read; `ready` is told once, when it is here or failed. */
export function agentHead(ready) {
  if (head !== null) return head
  if (ready) waiting.push(ready)
  const tell = () => {
    const told = waiting
    waiting = []
    for (const one of told) one()
  }
  reading ??= import('./agent-head.js')
    .then(async (made) => {
      await made.styled()
      head = made
      trouble = null
      tell()
    })
    // Said where the agent is drawn (`agentHeadTrouble`).
    .catch((err) => {
      trouble = String(err?.message ?? err)
      tell()
    })
  return null
}
