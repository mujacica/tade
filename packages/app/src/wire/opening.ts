import { selectAgent } from '../machines.ts'
import { refOf } from '../there.ts'
import { notify, type Wiring } from './context.ts'
import type { ThereDoor } from './server-agent.ts'

// Opening an agent is one act wherever the press came from: the Inbox, Search,
// the queue, a notification, a command or the orchestrator. The selection moves
// machine, then project, then agent (`selectAgent`); an agent on a linked server
// is then looked at through its own door, without toggling the selection back
// off. Reopening a stopped local agent is a separate act (`Agents.openAgent`).

/** Put an agent in front, on this machine or the linked one its row names. */
export function showAgent(wire: Wiring, task: string, door: ThereDoor | null): void {
  const ref = refOf(task)
  const selected = selectAgent(wire.state, ref.id, ref.machine)
  if (ref.machine === null) {
    const project = ref.id.split('/')[0] ?? ''
    if (
      selected.focused !== ref.id ||
      selected.project !== project ||
      selected.machine !== null ||
      selected.elsewhere !== null
    ) {
      notify(wire, `I don't have a pane for ${ref.id}.`)
      return
    }
    wire.put(selected)
    return
  }
  if (door === null) throw new Error(`this window does not link to ${ref.machine}`)
  wire.put(selected)
  door.look(task, false)
}
