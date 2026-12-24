---
name: add-journal-index
description: Add or change a journal index — what a server's journal (`@tade/journal`) finds its lines again with — or change the JournalIndex port, its conformance suite, the registry, or the SQLite index's shape and reads. Use when a server needs an index SQLite cannot be (Postgres, for more than one master or past ~500M events), when a read by a column gets slower as the journal grows, or when the index and the segments disagree.
---

# Adding a journal index

A server's journal is append-only JSONL in sealed segments (`packages/journal`), and it is the
truth. The index is derived from it and always safe to delete: it holds a line's **columns and
where the line is** — segment, byte offset, length — and never the line. Every read is a range on
one column in `seq` order, then a positioned read of the lines it names, so nothing reads a whole
file and nothing but the journal holds a line's words.

| | Where |
|---|---|
| The port: `JournalIndex`, `IndexRow`, `Where`, `RangeQuery`, `RebuildScope`, `matchesWhere`, `inScope`, `checkLimit` | `packages/journal-index/core/src/port.ts` |
| The conformance suite every implementation passes (R4) | `packages/journal-index/core/src/conformance.ts` |
| SQLite, the one implementation | `packages/journal-index/sqlite` |
| An in-memory one for tests, recording its calls, `failNextAppend` | `packages/journal-index/scripted` |
| The registry, by name (R1): `JOURNAL_INDEXES`, `openIndex`, `DEFAULT_INDEX` | `packages/journal/src/registry.ts` |

## The index of what was said, beside it

A second port in the same packages, `SaidIndex` (`core/src/said.ts`, its suite
`core/src/conformance-said.ts`, a part of `@tade/journal-index-core/conformance` so it never ships, `makeScriptedSaidIndex`, `openSqliteSaidIndex` over FTS5,
`SAID_INDEXES`/`openSaidIndex` in the registry): what was said in a conversation, found again by its
words. It is the one place Tade keeps words in order to find them, so its rules are its own:

- **What was said, never what a tool printed**: `SAID_KINDS` is `sent`, `reply`, `thought`,
  `question` and `answered`; `put` refuses any other kind (`checkSaid`), a call's input included.
- **Cleaned before it is held**, as the away view cleans what it sends (`workSaid` in
  `@tade/web`'s `work-find.ts`; `cleanText` on a server), so a search never answers whether a key
  was there. That is why it may hold words at all, and why it is not the journal's index.
- **Derived and deletable**: each conversation keeps which record it read and how far
  (`read`, `SaidBatch.record`/`through`); a batch from another record forgets the conversation
  first. A file that will not open is deleted and made again (`keptSaid` in
  `packages/app/src/wire/work-serve.ts`, `openSaid` in `@tade/server`'s `server.ts`).
- **Words match by the start of a word, any case**, a word of several words as a phrase
  (`hasWords`, `ftsQuery`): `refresh-tok` finds `refresh-token`, `fresh` does not find `refresh`.
- **Whose it is**: `SaidSeen` is a server's rule of the streams (`link.ts`'s `readingOf`) — a
  line in a project the person may read, or one in no project that is theirs (`seenBy`) — asked
  at every search, never remembered. `projects()` is what the server narrows by `mayRead`.
- Who feeds it: the window's thread agents' records are read on (`work-said.ts`, bounded by
  `READ_MS` an ask, saying `behind` for the rest), and a server's journal follower over
  `said`/`said_back`/`thread_message` (`@tade/server`'s `said.ts`), numbered by `seq` and
  read again under a new epoch; an erasure and retention forget what they let go of.
- `said.probe.test.ts` holds a rare word's search to what it finds, as `sqlite.probe.test.ts` does.

## Steps

1. A package beside the others, `packages/journal-index/<name>`, depending on
   `@tade/journal-index-core`, exporting one `open<Name>Index(opts)` that answers a `JournalIndex`.
2. Declare its `capabilities` (`durable`, `shared`) with a sentence in `why` for each it lacks (R3):
   the journal never asks which index it has, only what it can do.
3. Pass the suite, with `reopen` when it is durable:
   ```ts
   journalIndexConformance('postgres', () => openPostgresIndex(opts), { reopen: () => openPostgresIndex(opts) })
   ```
4. Add one entry to `JOURNAL_INDEXES`, and read-only opening (`IndexOpening.readonly`) if a
   question asked beside the writer (`tade server log`) can be answered through it.
5. A performance test that fails when a read stops being a seek — the shape of
   `sqlite.probe.test.ts`: the same sparse read timed at two sizes, held to a **ratio**, never to a
   number of milliseconds.
6. A `FLOOR` line in `scripts/coverage-floors.ts`, and `pnpm notices` if it brought a dependency.

## Rules

- **Never hold the line.** A row is columns and a position. The SQLite test fails if a column of
  JSON comes back: the journal is the one place a line's words are, which is what lets erasure and
  compaction be a rewrite of one segment.
- **Every read is inside one origin.** `''` is the home's own journal; a node's name is the copy
  held of its journal. A `seq` means something only in its own journal, so the key is
  `(origin, seq)` and nothing orders one origin's lines against another's.
- **A row seen twice is replaced, never doubled.** Catching up after a crash hands the last batch
  again.
- **`rebuild(scope, rows)` holds exactly those rows for that scope**: one segment's `seq` range after
  compaction, one origin set aside, or everything. Rows outside the scope are untouched.
- **No unbounded read.** `checkLimit` refuses a page that is not a whole number from one up.
- **A closed index throws `IndexClosedError`**, never answers empty: an empty answer reads as
  "nothing happened".
- **What it may never do**: read or rewrite the segments, decide what a line means, or be the reason
  a line is not written. The journal writes first and indexes after; an index that refuses rows is
  said in words (`JournalOptions.trouble`) and caught up from the files at the next open.
- **Call sites never name an implementation**: they go through `openIndex`; a test hands its index
  straight to `Journal.open`.

## Why SQLite, and when not

Measured on ipax (i9-10900, NVMe, XFS, Node 22.23, `better-sqlite3` 13.1.1) at 10M events, in the
design's §6.3:

| | |
|---|---|
| The live path: group commit plus index rows, in the one writer | 63,000 events/s |
| A user's latest 100, read back from the segments | p50 0.25 ms, p99 0.41 ms |
| A task's events (~50) | p50 0.13 ms, p99 0.30 ms |
| A client catching up 1,000 by cursor | p50 2.0 ms, p99 2.4 ms |
| Full rebuild, 5.04 GB in 19 segments | 58 s |
| Index size | 190 B/event; the whole JSON in the row would be 742, 4× larger |

A team's server writes ~50M events a year, so a busy minute is hundreds a second against 63,000.
SQLite stops being enough only with **more than one master** (a shared index: Postgres) or **past
~500M events**, where a rebuild takes about an hour. That is when to build another implementation,
and it is rebuilt from the same segments.

**Name the index on every read.** SQLite's planner chose to walk the primary key `(origin, seq)`
backwards for a read by column, which looks right on a small journal and grows with it: a sparse
read took 4.6 ms at 20k rows and 40.8 ms at 200k. Each column has its own index `(origin, col, seq)`
and every read says which with `INDEXED BY`, chosen task › for › project › actor › types.
`sqlite.probe.test.ts` holds the ratio of those two sizes under 3.

`journal.probe.test.ts` runs the whole §6.3 benchmark (`packages/journal/scripts/bench-run.ts`) on
60k events with floors far under ipax's figures; `node packages/journal/scripts/bench.ts <dir>
<events>` runs it at full size.
