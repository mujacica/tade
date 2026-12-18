import {
  configRefused,
  defaultConfigPath,
  loadConfig,
  printable,
  printableLines,
  tadeHome,
} from '@tade/core'
import { loadExtensions } from '@tade/orchestrator'
import type { Command } from 'commander'
import { configExit, Exit, type Io } from '../io.ts'

// The judge's own eval, from the command line: ask a candidate judge the
// questions Jev already asked about recorded changes (`judge`), counted beside
// the recorded answers and the verdicts people wrote.
//
// **`judge` asks a judge**, and costs what that does: it loads the extensions
// and calls `jev_replay` as you, with your ceiling.

/** A positive number from a flag, or undefined with the reason said. */
function positive(said: string | undefined, flag: string, io: Io): number | null | undefined {
  if (said === undefined) return undefined
  const n = Number(said)
  if (!Number.isFinite(n) || n <= 0) {
    io.err(`${flag} is a number above nought, not ${said}`)
    return null
  }
  return n
}

export function registerEval(program: Command, io: Io, setExit: (code: number) => void): void {
  const evals = program
    .command('eval')
    .description(
      'The judge’s own eval: ask a candidate judge the questions Jev already asked, and count it beside the recorded answers and the verdicts',
    )

  evals
    .command('judge')
    .description(
      'Ask a candidate judge the questions Jev already asked about recorded changes, and count it beside the recorded answers and the verdicts',
    )
    .requiredOption('--ceiling <usd>', 'the most it may spend, in dollars')
    .option('--judge <name>', 'the candidate judge, by its name in Tade')
    .option('--model <version>', 'the version the candidate answers with')
    .option('--last <n>', 'how many recorded changes, newest first', '10')
    .option('--project <name>', 'only this project’s changes')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(
      async (opts: {
        ceiling: string
        judge?: string
        model?: string
        last: string
        project?: string
        config: string
      }) => {
        const ceiling = positive(opts.ceiling, '--ceiling', io)
        const last = positive(opts.last, '--last', io)
        if (!ceiling || last === null) {
          setExit(Exit.invalidInput)
          return
        }
        const cfg = await loadConfig(opts.config)
        if (!cfg.ok) {
          io.err(configRefused(cfg))
          setExit(configExit(cfg))
          return
        }
        try {
          const host = await loadExtensions({ config: cfg.config, home: tadeHome() })
          const answer = await host.call(
            'jev_replay',
            {
              ceiling_usd: ceiling,
              ...(opts.judge ? { judge: opts.judge } : {}),
              ...(opts.model ? { model: opts.model } : {}),
              ...(last !== undefined ? { last } : {}),
              ...(opts.project ? { project: opts.project } : {}),
            },
            { caller: { kind: 'you' } },
          )
          // A judge's answer, and what a runner said: printed as text.
          io.out(printableLines(answer.text))
        } catch (err) {
          io.err(printable(err instanceof Error ? err.message : String(err)))
          setExit(Exit.error)
        }
      },
    )
}
