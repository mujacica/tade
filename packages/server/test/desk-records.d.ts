// The server desk's `desk/records.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as the other desk tests do.

declare module '*/desk/records.js' {
  import type {
    DeskAudited,
    DeskKeeping,
    DeskRecords,
    RecordsExport,
    RecordsPerson,
  } from '../src/desk-records.ts'

  interface ChainAnswer {
    intact?: boolean
    segments?: number
    wrong?: { segment: number; why: string }[]
    why?: string
  }

  export const RECORD_KINDS: Array<[string, string]>
  export const KEEP_CHOICES: Array<[number, string]>
  export function recordsPath(kind: string | null, before: number | null): string
  export function whenSaid(at: string, now: number): string
  export function whoSaid(line: Pick<DeskAudited, 'actor' | 'who' | 'yours'>): string
  export function whatSaid(line: Pick<DeskAudited, 'what' | 'whom'>): string
  export function chainSaid(
    chain: ChainAnswer | null,
  ): { word: string; tone: string; line: string | null } | null
  export function keepSaid(keeping: Pick<DeskKeeping, 'days' | 'fallback'>): string
  export function sweptSaid(swept: DeskKeeping['swept'], now: number): string | null
  export function keepPressed(keeping: Pick<DeskKeeping, 'days'>): number | null
  export function erasableOf(people: RecordsPerson[]): RecordsPerson[]
  export function personSaid(person: Pick<RecordsPerson, 'id' | 'name' | 'role' | 'off'>): string
  export function nobodySaid(records: Pick<DeskRecords, 'mode' | 'people'>): string
  export function exportFile(answer: RecordsExport, now: number): { name: string; text: string }
  export function readsSaid(row: import('../src/knowledge-access.ts').WhoReads): {
    who: string
    projects: string
    repos: string
    documents: string
    why: string | null
  }
}
