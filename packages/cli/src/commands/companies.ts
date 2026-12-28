import {
  accountSaid,
  accountsOfCompany,
  companiesOf,
  configRefused,
  defaultConfigPath,
  groupTitle,
  linkedTo,
  loadConfig,
  membersOf,
  orchestratorSettings,
  orchestratorUnset,
  perCompany,
} from '@tade/core'
import type { Command } from 'commander'
import { configExit, type Io } from '../io.ts'
import { linking } from './links.ts'

// Which project groups are companies, and whose each account is (`core/src/companies.ts`),
// from a terminal. Each change is said first and saved on a press, as a link is.

export function registerCompanies(program: Command, io: Io, setExit: (code: number) => void): void {
  const companies = program
    .command('companies')
    .description('Project groups that are companies, and the accounts that are each one’s own')
    .option('--json', 'machine-readable output')
    .action(async (opts: { json?: boolean }) => {
      const cfg = await loadConfig(defaultConfigPath())
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      const { config } = cfg
      const found = companiesOf(config).map((name) => ({
        company: name,
        title: groupTitle(config, name),
        accounts: accountsOfCompany(config, name),
        ...(perCompany(config)
          ? {
              orchestrator: config.groups[name]?.orchestrator?.account ?? null,
              tadeReaches: config.groups[name]?.tade_reaches === true,
            }
          : {}),
        projects: membersOf(config, name).map((project) => ({
          project,
          links: linkedTo(config, project),
        })),
      }))
      if (opts.json) {
        io.out(JSON.stringify({ companies: found }, null, 2))
        return
      }
      if (found.length === 0) {
        io.out('No companies: `tade companies mark <group>` makes a project group one.')
        return
      }
      const named = (all: readonly (string | null)[]) =>
        all.map((one) => accountSaid(config, one)).join(', ')
      for (const { company, title, accounts, projects } of found) {
        io.out(`${title}: ${named(accounts) || 'no accounts yet'}`)
        if (perCompany(config))
          io.out(
            `  its orchestrator: ${orchestratorUnset(config, company) ?? `on ${accountSaid(config, orchestratorSettings(config, company).account ?? null)}`}${config.groups[company]?.tade_reaches === true ? ' Tade hears of it too.' : ''}`,
          )
        for (const { project, links } of projects)
          io.out(`  ${project.padEnd(22)} ${named(links) || 'no account that can run it'}`)
      }
    })
  companies
    .command('mark <group>')
    .description('Make a project group a company: its projects run only on accounts of its own')
    .action((group: string) => linking(io, setExit, { do: 'company', group, on: true }))
  companies
    .command('clear <company>')
    .description('Make it an ordinary project group again: its accounts are nobody’s')
    .action((group: string) => linking(io, setExit, { do: 'company', group, on: false }))
  companies
    .command('add <company> <account>')
    .description(
      'Give an account to a company — `default` for your own sign-in. Again, to confirm who is signed in to it now',
    )
    .action((company: string, account: string) =>
      linking(io, setExit, { do: 'give', account, company }),
    )
  companies
    .command('remove <company> <account>')
    .description('Take an account from a company: it is nobody’s')
    .action((_company: string, account: string) =>
      linking(io, setExit, { do: 'give', account, company: null }),
    )
  companies
    .command('orchestrators <which>')
    .description(
      'One orchestrator for every project (`one`), or one for each company beside Tade’s own (`each`)',
    )
    .action((which: string) => {
      if (which === 'one' || which === 'each')
        return linking(io, setExit, { do: 'orchestrators', each: which === 'each' })
      io.err('Say `one` for one orchestrator for every project, or `each` for one per company.')
      setExit(1)
    })
  companies
    .command('orchestrator <company> <account>')
    .description('Which of its accounts a company’s orchestrator runs on')
    .action((company: string, account: string) =>
      linking(io, setExit, { do: 'runs-on', company, account }),
    )
  companies
    .command('reach <company> <how>')
    .description('Whether Tade’s own orchestrator hears of a company too: `on` or `off`')
    .action((company: string, how: string) => {
      if (how === 'on' || how === 'off')
        return linking(io, setExit, { do: 'reach', company, on: how === 'on' })
      io.err('Say `on` or `off`.')
      setExit(1)
    })
}
