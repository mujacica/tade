import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { benchJournal } from './bench-run.ts'

// The server journal's benchmark at any size (design §6.3):
//
//   node packages/journal/scripts/bench.ts <empty folder on the disk to measure> [events]
//
// 10,000,000 events is the design's run, about 5 GB of segments and 2 GB of
// index; run it at `nice 19` / `ionice -c3` on a machine others are using, as
// the design's figures were. It prints what it measured and writes it beside
// the data as `results.json`.

const dir = process.argv[2]
const events = Number(process.argv[3] ?? 1_000_000)
if (!dir || !Number.isInteger(events) || events < 1) {
  process.stderr.write('usage: node packages/journal/scripts/bench.ts <folder> [events]\n')
  process.exit(2)
}
mkdirSync(dir, { recursive: true })
const result = await benchJournal({ dir, events })
const text = `${JSON.stringify(result, null, 2)}\n`
writeFileSync(join(dir, 'results.json'), text)
process.stdout.write(text)
