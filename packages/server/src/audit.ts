import type { EventType, TadeEvent } from '@tade/core/events'

// A Tade Server's audit log (design §13.1 "every privileged act in events
// with its actor", §6.3, §17 phase 6): not a second record, a reading of the
// one journal — the lines that changed who may do what, what the server let
// somebody do, and what it forgot — each with who caused it (`actor`) and whom
// it was about (`for`). Paged by the index, never by reading the files.
//
// **Tamper-evident by the chain the journal already keeps**: every line that
// is not a sample is folded into the next, and each sealed segment says where
// its chain began and ended (`segments.json`). Walking the lines again and
// finding another chain is a segment somebody changed outside the server's two
// rewrites — compaction, which moves no chain, and erasure, which writes down
// the chains it moved (`user_erased`).

/** The kinds of line an audit reads. */
export const AUDITED: readonly EventType[] = [
  'user_invited',
  'invite_withdrawn',
  'user_joined',
  'role_changed',
  'user_disabled',
  'user_enabled',
  'identity_linked',
  'identity_unlinked',
  'mode_changed',
  'grant_changed',
  'access_checked',
  'user_exported',
  'user_erased',
  'retention_swept',
  'config_changed',
  'journal_compacted',
  'web_paired',
  'web_revoked',
  'web_denied',
]

/** One line of the audit, as a person reads it: when, who, about whom, what. */
export interface Audited {
  seq: number
  ts: string
  type: string
  actor: string
  for: string | null
  task: string | null
  what: string
}

const str = (value: unknown): string => (typeof value === 'string' ? value : String(value ?? ''))

/** What a line says happened, in a few words: ids, roles and counts, never anybody's words. */
export function whatOf(event: TadeEvent): string {
  const d = event.detail
  switch (event.type) {
    case 'user_invited':
      return `invited somebody as ${str(d.role)} (${str(d.invite)})`
    case 'invite_withdrawn':
      return `withdrew invitation ${str(d.invite)}`
    case 'user_joined':
      return `joined as ${str(d.role)}`
    case 'role_changed':
      return `role ${str(d.from)} → ${str(d.to)}`
    case 'user_disabled':
      return 'taken off'
    case 'user_enabled':
      return 'put back'
    case 'identity_linked':
      return `linked ${str(d.integration)}:${str(d.external)}`
    case 'identity_unlinked':
      return `unlinked ${str(d.integration)}:${str(d.external)}`
    case 'mode_changed':
      return `mode ${str(d.from)} → ${str(d.to)}`
    case 'grant_changed':
      return d.what === 'channel'
        ? `channel ${str(d.channel)} starts work in ${Array.isArray(d.projects) ? d.projects.join(', ') || 'no project' : 'any project'}`
        : d.what === 'opened'
          ? `${str(d.project)} opened to everybody by role`
          : `${str(d.user)} on ${str(d.project)}: ${str(d.from ?? 'none')} → ${str(d.to ?? 'none')}`
    case 'access_checked':
      return d.started === true
        ? `started (${str(d.asked)}${d.can ? `: ${str(d.login)} may ${str(d.can)} ${str(d.repo)}` : ''})`
        : `refused (${str(d.asked)}): ${str(d.refused)}`
    case 'user_exported':
      return `exported: ${str(d.lines)} lines, ${str(d.files)} files`
    case 'user_erased':
      return `erased: ${str(d.blanked)} lines blanked in ${Array.isArray(d.segments) ? d.segments.length : 0} segments`
    case 'retention_swept':
      return `swept ${str(d.tasks)} finished tasks' transcripts (${str(d.keep_days)} days)`
    case 'config_changed':
      return `setting ${str(d.path ?? d.key)}`
    case 'journal_compacted':
      return `compacted segment ${str(d.segment)}: ${str(d.dropped)} samples`
    default:
      return event.type.replace(/_/g, ' ')
  }
}

/** The audit's lines out of the journal's, oldest first. */
export function audited(events: readonly TadeEvent[]): Audited[] {
  return [...events]
    .sort((a, b) => a.seq - b.seq)
    .map((event) => ({
      seq: event.seq,
      ts: event.ts,
      type: event.type,
      actor: event.actor ?? 'system',
      for: event.for ?? null,
      task: event.task ?? null,
      what: whatOf(event),
    }))
}

/** One line of the audit as `tade server audit` prints it. */
export function auditLine(one: Audited): string {
  const about = one.for && one.for !== one.actor ? ` → ${one.for}` : ''
  const task = one.task ? ` [${one.task}]` : ''
  return `${one.ts}  #${one.seq}  ${one.actor}${about}${task}  ${one.what}`
}
