import { configRefused, loadConfig } from '@tade/core/config-file'
import { defaultConfigPath } from '@tade/core/home'
import { describeSetting, settingsOf } from '@tade/core/settings'
import { inGroups } from '@tade/core/settings-groups'
import { isChanged } from '@tade/core/settings-history'
import type { Command } from 'commander'
import { recordFromShell } from '../config-write.ts'
import { configExit, Exit, type Io } from '../io.ts'

// Reading and changing what Tade has been told.
//
// The file is the truth and stays hand-editable — this writes YAML a person
// would have written — but nobody should have to learn a schema to turn
// approvals on. Every setting says what it is now and what changing it does,
// because the name of a key almost never answers the second question.

/** An account's folder, or the own sign-in on or off: the workbench's act, wherever the home is held. */
async function accountActs(key: string, value: unknown): Promise<string> {
  const { acting } = await import('./accounts.ts')
  const name = /^accounts\.([^.]+)\.folder$/.exec(key)?.[1]
  const said: string[] = []
  const say = (line: string) => void said.push(line)
  await acting(
    { out: say, err: say } as Io,
    () => {},
    name
      ? { do: 'folder', name, folder: typeof value === 'string' && value !== '' ? value : null }
      : { do: 'own', on: value !== false },
    (did) => say(did ?? ''),
  )
  return said.join('\n')
}

export function registerConfig(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('config')
    .description('See what Tade has been told, and change it')
    .option('--check', 'validate the config file and exit, changing nothing')
    .option('--json', 'print the effective config, defaults included')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { check?: boolean; json?: boolean; config: string }) => {
      const result = await loadConfig(opts.config)
      if (!result.ok) {
        // A file it could not read is said as that, never as invalid.
        io.err(result.unreadable ? configRefused(result) : `${result.path}: invalid config`)
        if (!result.unreadable)
          for (const issue of result.issues) io.err(`  ${issue.path || '(file)'}: ${issue.message}`)
        setExit(configExit(result))
        return
      }
      // A setting Tade no longer has is said rather than refused: the file is
      // otherwise fine, and a line somebody can go and delete is worth more
      // than an error that takes the rest of their setup down with it.
      for (const warning of result.warnings) io.err(`${result.path}: ${warning}`)
      // Except a key this Tade has no setting for, where somebody asked for
      // the file to be checked: a window takes the file without it, and a
      // check is where a misspelt one has to be caught.
      if (opts.check && result.unknown.length > 0) {
        io.err(`${result.path}: invalid config`)
        for (const path of result.unknown) io.err(`  ${path}: not a setting this Tade has`)
        setExit(Exit.invalidInput)
        return
      }
      if (opts.check) {
        io.out(result.exists ? `${result.path}: ok` : `${result.path}: not found, using defaults`)
        return
      }
      if (opts.json) {
        io.out(JSON.stringify(result.config, null, 2))
        return
      }
      // Printed rather than drawn where there is nothing to draw on: a pipe
      // wants the settings, not an alternate screen it cannot show.
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        for (const group of inGroups(settingsOf(result.config))) {
          io.out(group.title)
          for (const section of group.sections)
            for (const setting of section.settings)
              io.out(`  ${isChanged(setting) ? '● ' : '  '}${describeSetting(setting)}`)
        }
        return
      }

      // Loaded here rather than imported: the editor is a screen, and a screen
      // is pi-tui and the window's drawing, which every other way into this
      // command, and `tade --help` listing it, would otherwise load for nothing.
      const [{ runScreen, ScreenCancelled }, { editSettings }] = await Promise.all([
        import('@tade/app/screen'),
        import('@tade/app/settings'),
      ])
      try {
        await runScreen({ title: 'Settings', context: [result.path] }, (ui) =>
          editSettings(
            ui,
            opts.config,
            (before, key, value) =>
              recordFromShell(opts.config, before, [{ key, value }], (said) => ui.say(`  ${said}`)),
            opts.config === defaultConfigPath() ? accountActs : undefined,
          ),
        )
      } catch (err) {
        if (err instanceof ScreenCancelled) return
        io.err(err instanceof Error ? err.message : String(err))
        setExit(Exit.error)
      }
    })
}
