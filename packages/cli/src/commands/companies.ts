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
      for (const { title, accounts, projects } of found) {
        io.out(`${title}: ${named(accounts) || 'no accounts yet'}`)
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
}
