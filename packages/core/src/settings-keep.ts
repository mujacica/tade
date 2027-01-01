import type { Config } from './config.ts'
import { CONVERSATIONS_KEPT_BY_DEFAULT } from './conversations-kept.ts'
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
          "megabytes; past it the oldest sampled byte counts are dropped on the next open — 86% of the lines, which nothing reads back; a laptop's tade/1 replies and their pointers also compact on open, the newest 256 kept",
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
        path: 'documents.versions',
        title: 'Keep versions of documents',
        means:
          'on: a copy is kept each time an agent hands a document over, to read again and to see what changed; they are deleted with the document. Off: no new copy is made, and the ones there stay',
        value: String(config.documents.versions),
        fallback: 'true',
        type: { kind: 'flag' } as const,
        live: true,
        keywords: ['documents', 'versions', 'history', 'copies', 'changes', 'compare', 'older'],
      },
      {
        path: 'documents.keep_versions',
        title: 'Versions kept of one document',
        means:
          'how many of a document’s versions are kept, the newest; 0 keeps every one. What is over it goes the next time that document is handed over',
        value: String(config.documents.keep_versions),
        fallback: '0',
        type: { kind: 'number', unit: 'versions, 0 for no limit', from: 0 } as const,
        live: true,
        keywords: ['documents', 'versions', 'history', 'limit', 'keep'],
      },
      {
        path: 'documents.refresh',
        title: 'Update an open document by itself',
        means:
          'on: a document you are reading in the away view is read again once it is written again, unless you are writing about it. Off: it says so, and you press to read the new one',
        value: String(config.documents.refresh),
        fallback: 'true',
        type: { kind: 'flag' } as const,
        live: true,
        keywords: ['documents', 'live', 'refresh', 'reload', 'update'],
      },
      {
        path: 'documents.scripts',
        title: 'Run the scripts in a document',
        means:
          'on: a page an agent made works as soon as it is opened in the away view — its buttons, charts and forms — with no way to the network, to Tade or to your login. One with something shaped like a key in it never runs. Off: no document runs anything, for anybody. A shared link never does',
        value: String(config.documents.scripts),
        fallback: 'true',
        type: { kind: 'flag' } as const,
        live: true,
        keywords: ['documents', 'scripts', 'javascript', 'interactive', 'html', 'run', 'artifacts'],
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
          'gigabytes; when the disk under Tade’s home or a project has less free, or less than 5% of it, the orchestrator is told what is taking it and what Tade could clean itself',
        value: String(config.disk.warn_below_gb),
        fallback: '50 GB',
        type: { kind: 'number', unit: 'GB', decimals: true } as const,
        live: true,
        keywords: ['disk', 'space', 'free', 'full', 'storage', 'warn', 'percent'],
      },
      {
        path: 'disk.agent_soft_gb',
        title: 'Ask when one agent’s folders grew past',
        means:
          'gigabytes; when the folders one agent works and builds in grew more than this since it began, the Inbox asks whether it should carry on; nothing is stopped, and 0 never asks',
        value: String(config.disk.agent_soft_gb),
        fallback: '10 GB',
        type: { kind: 'number', unit: 'GB', decimals: true } as const,
        live: true,
        keywords: ['disk', 'space', 'agent', 'grew', 'growth', 'cap', 'ledger', 'build', 'scratch'],
      },
      {
        path: 'conversations.keep',
        saidAs: [
          'conversations of removed tasks',
          'keep conversations',
          'conversation retention',
          'archived conversations',
        ],
        title: 'Conversations of removed tasks',
        means:
          'how long a removed task’s agent conversation is kept compressed in Tade’s home, and how much of them at most, as 14 days, 10 GB (either alone, or 0 for no limit); the oldest go first past either, and the journal says so — or delete to take one away with its task, or keep to keep every one; the orchestrator’s and a chat’s are never touched',
        value: config.conversations.keep,
        fallback: CONVERSATIONS_KEPT_BY_DEFAULT,
        type: { kind: 'text', placeholder: CONVERSATIONS_KEPT_BY_DEFAULT } as const,
        live: true,
        keywords: [
          'transcripts',
          'conversations',
          'sessions',
          'archive',
          'compress',
          'prune',
          'removed',
          'days',
          'gb',
          'size',
          'disk',
          'keep',
          'delete',
        ],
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
