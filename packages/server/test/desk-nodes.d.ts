// The server desk's `desk/nodes.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as the other desk tests do.

declare module '*/desk/nodes.js' {
  import type { DeskBox, DeskEnvironment, DeskFleet, DeskNode } from '../src/desk-nodes.ts'

  interface Mark {
    glyph: string
    tone: string
  }
  export function agoSaid(ms: number): string
  export function bytesSaid(n: number): string
  export function counted(n: number, one: string, many: string): string
  export function nodeState(node: DeskNode): Mark & { word: string }
  export function providerSaid(node: Pick<DeskNode, 'provider'>): string
  export function nodeLine(node: DeskNode): string
  export function loadShare(node: Pick<DeskNode, 'load' | 'cpus'>): number
  export function slotsOf(
    node: Pick<DeskNode, 'maxBoxes' | 'held' | 'working'>,
  ): Array<'w' | 'i' | ''> | null
  export function spentSaid(spent: DeskNode['spent']): string | null
  export function whoseSaid(box: DeskBox): string
  export function doingSaid(box: DeskBox): string
  export function boxLine(box: DeskBox): string
  export function boxMark(box: DeskBox): Mark
  export function environmentSaid(one: DeskEnvironment): Mark & { word: string; line: string }
  export function fleetLine(fleet: DeskFleet): string
  export function lostCount(fleet: DeskFleet): number
}
