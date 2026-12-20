import type { Config } from './config.ts'
import type { SettingGroup } from './settings.ts'

// What Tade keeps and when it lets go of it: the journal's ceiling and how
// long a document somebody decided about is kept. One group because it is one
// question somebody comes with — "what is taking the space, and what goes" —
// and its own file because `settings.ts` is at its budget, the same reason
// `settings-away.ts` and `settings-intake.ts` give.

export function keepGroup(config: Config): SettingGroup {
  return {
    id: 'journal',
    title: 'Journal',
    about:
      'What Tade keeps, and when it lets go. The documents tasks produced outlive their tasks, in each project’s documents folder in Tade’s home, until somebody deletes one or the cleanup takes one that was decided about. events.jsonl is the truth and everything folds over all of it, so its size is what every statistic costs to read. Its index beside it (events.jsonl.db) is derived from it and rebuilt whenever the two disagree — deleting that file is always safe, and costs one rebuild on the next open.',
    keywords: [
      'journal',
      'events',
      'events.jsonl',
      'index',
      'database',
      'db',
      'disk',
      'size',
      'space',
      'history',
      'log',
      'compaction',
      'retention',
      'prune',
      'delete',
    ],
    settings: [
      {
        path: 'journal.max_mb',
        title: 'Journal size',
        means:
          'megabytes; past it the oldest sampled byte counts are dropped on the next open — 86% of the lines, which nothing reads back — and nothing else ever is',
        value: String(config.journal.max_mb),
        fallback: '16 MB',
        type: { kind: 'number', unit: 'MB' } as const,
        live: false,
        keywords: ['compact', 'ceiling', 'grow', 'trace', 'output'],
      },
      {
        path: 'documents.keep_days',
        title: 'Keep decided documents',
        means:
          'days; a document a task produced that somebody decided about this long ago, whose follow-up has all finished, is deleted on the next open and the journal says so — one nobody decided about is never deleted unasked',
        value: String(config.documents.keep_days),
        fallback: '30 days',
        type: { kind: 'number', unit: 'days' } as const,
        live: false,
        keywords: ['documents', 'research', 'analysis', 'cleanup', 'clean up', 'keep'],
      },
      {
        path: 'transcripts.keep_days',
        saidAs: [
          "keep a server's transcripts",
          'keep a server’s transcripts',
          'server transcripts',
          'transcript retention',
        ],
        title: 'Keep a server’s transcripts',
        means:
          'days, on a Tade Server; a finished task’s agent transcript, conversation and thread are deleted this long after it finished, and the journal says so — its own lines hold no words and are kept',
        value: String(config.transcripts.keep_days),
        fallback: '90 days',
        type: { kind: 'number', unit: 'days' } as const,
        live: true,
        keywords: ['transcripts', 'threads', 'retention', 'server', 'privacy', 'keep', 'delete'],
      },
      {
        path: 'notes.keep_days',
        title: 'Keep notes about gone work',
        means:
          'days; a note about a task that finished or was removed this long ago is retired on the next open and the journal says so — no longer told to agents or the orchestrator, still read on asking; a note about a project or about everything is never retired unasked',
        value: String(config.notes.keep_days),
        fallback: '3 days',
        type: { kind: 'number', unit: 'days' } as const,
        live: false,
        keywords: ['notes', 'remember', 'retire', 'duplicate', 'cleanup', 'clean up', 'keep'],
      },
      {
        path: 'disk.warn_below_gb',
        title: 'Warn when free space is below',
        means:
          'gigabytes; when the disk under Tade’s home or a project has less free, the orchestrator is told what is taking it and what Tade could clean itself',
        value: String(config.disk.warn_below_gb),
        fallback: '50 GB',
        type: { kind: 'number', unit: 'GB', decimals: true } as const,
        live: true,
        keywords: ['disk', 'space', 'free', 'full', 'storage', 'warn'],
      },
      {
        path: 'disk.warn_below_percent',
        title: 'Warn when free share is below',
        means:
          'percent of the disk; the same warning, for a disk small enough that the gigabytes would never say it',
        value: String(config.disk.warn_below_percent),
        fallback: '5%',
        type: { kind: 'number', unit: '%', decimals: true } as const,
        live: true,
        keywords: ['disk', 'space', 'free', 'full', 'percent'],
      },
      {
        path: 'disk.transcripts',
        title: 'Conversations of removed tasks',
        means:
          'archive compresses the conversation of a task removed a while ago, or of a closed project, where it is; delete takes it away; keep leaves it — the orchestrator’s and a chat’s are never touched',
        value: config.disk.transcripts,
        fallback: 'archive',
        type: { kind: 'choice', options: ['archive', 'delete', 'keep'] } as const,
        live: true,
        keywords: ['transcripts', 'conversations', 'sessions', 'archive', 'compress', 'disk'],
      },
      {
        path: 'disk.transcripts_days',
        title: 'Keep conversations of removed tasks',
        means:
          'days after its task was removed, or its project closed, before a conversation is archived or deleted',
        value: String(config.disk.transcripts_days),
        fallback: '30 days',
        type: { kind: 'number', unit: 'days' } as const,
        live: true,
        keywords: ['transcripts', 'conversations', 'keep', 'disk'],
      },
      {
        path: 'conversations.archive',
        title: 'Archive removed tasks’ conversations',
        means:
          'on: a removed task’s agent conversation is kept compressed in Tade’s home, so what it said can still be read; off: it is deleted with its task',
        value: String(config.conversations.archive),
        fallback: 'true',
        type: { kind: 'flag' } as const,
        live: true,
        keywords: ['conversations', 'transcripts', 'archive', 'compress', 'removed', 'keep'],
      },
      {
        path: 'conversations.keep_days',
        title: 'Keep archived conversations',
        means:
          'days; an archived conversation of a removed task is deleted this long after it was archived, and the journal says so — 0 is no age limit',
        value: String(config.conversations.keep_days),
        fallback: '14 days',
        type: { kind: 'number', unit: 'days', from: 0 } as const,
        live: true,
        keywords: ['conversations', 'transcripts', 'archive', 'prune', 'days', 'keep'],
      },
      {
        path: 'conversations.keep_gb',
        title: 'Archived conversations at most',
        means:
          'gigabytes; past it the oldest archived conversations are deleted until the archive fits, and the journal says so — 0 is no size limit',
        value: String(config.conversations.keep_gb),
        fallback: '10 GB',
        type: { kind: 'number', unit: 'GB', decimals: true, from: 0 } as const,
        live: true,
        keywords: ['conversations', 'transcripts', 'archive', 'prune', 'size', 'disk', 'gb'],
      },
      {
        path: 'disk.keep_days',
        title: 'Keep batch trees, saved patches and old worktrees',
        means:
          'days; a batch tree nothing ran in, a removed task’s worktree and the patches saved off a removed agent are taken away after this long — unfinished work in a worktree is saved as patches first',
        value: String(config.disk.keep_days),
        fallback: '30 days',
        type: { kind: 'number', unit: 'days' } as const,
        live: true,
        keywords: ['batch', 'worktrees', 'saved', 'patches', 'cleanup', 'disk', 'keep'],
      },
      {
        path: 'disk.keep_saved',
        title: 'Saved patches kept',
        means:
          'the most patch folders kept per project, newest first; one less than a day old is always kept',
        value: String(config.disk.keep_saved),
        fallback: '20',
        type: { kind: 'number', unit: 'folders' } as const,
        live: true,
        keywords: ['saved', 'patches', 'unfinished', 'disk', 'keep'],
      },
      {
        path: 'drivers.pty.scrollback',
        saidAs: ['lane scrollback', 'scrollback', 'scroll back'],
        title: 'Lane scrollback',
        means:
          'lines each lane keeps to scroll back through, when lanes run under pty; every line is memory in every lane for as long as it lives, and fewer is history you cannot get back',
        value: String(config.drivers.pty.scrollback),
        fallback: '10,000 lines',
        type: { kind: 'number', unit: 'lines' } as const,
        live: false,
        keywords: ['scrollback', 'scroll back', 'terminal', 'lines', 'memory', 'ram', 'pty'],
      },
    ],
  }
}
