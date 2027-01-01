import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installLine } from '../src/install-line.ts'

describe('an extension install line', () => {
  it('keeps Unix quoting and stops with && on Mac and Linux', () => {
    const steps = [
      {
        command: '/opt/Tade Home/node',
        args: ["/tmp/it's/install.mjs", '/tmp/Tade Home/tools', '1'],
      },
      { command: '/opt/Tade Home/tool', args: ['--flag', 'two words'] },
    ]
    const expected = String.raw`'/opt/Tade Home/node' '/tmp/it'\''s/install.mjs' '/tmp/Tade Home/tools' 1 && '/opt/Tade Home/tool' --flag 'two words'`
    expect(installLine(steps, 'darwin')).toBe(expected)
    expect(installLine(steps, 'linux')).toBe(expected)
  })

  it('handles an empty install and a program with no arguments', () => {
    expect(installLine([], 'win32')).toBe('')
    expect(installLine([{ command: 'echo' }], 'linux')).toBe('echo')
    expect(installLine([{ command: 'npm' }], 'win32')).toBe(
      "& 'npm'; if ($LASTEXITCODE -ne 0) { Write-Error -ErrorAction Continue 'install step failed' }",
    )
  })

  it('quotes a PowerShell path and nests later steps under the last exit code', () => {
    const line = installLine(
      [
        {
          command: String.raw`C:\Tade Home's\node.exe`,
          args: [String.raw`C:\Tade Home's\install.mjs`, 'two words'],
        },
        { command: String.raw`C:\Tade Home's\tool.cmd`, args: ['install'] },
      ],
      'win32',
    )
    expect(line).toBe(
      String.raw`& 'C:\Tade Home''s\node.exe' 'C:\Tade Home''s\install.mjs' 'two words'; if ($LASTEXITCODE -eq 0) { & 'C:\Tade Home''s\tool.cmd' 'install' }; if ($LASTEXITCODE -ne 0) { Write-Error -ErrorAction Continue 'install step failed' }`,
    )
    expect(line).not.toContain('&&')
  })

  it.runIf(process.platform === 'win32')(
    'lets Windows PowerShell 5.1 and pwsh stop a real line at its failing first step',
    () => {
      const folder = mkdtempSync(join(tmpdir(), "tade install ' "))
      try {
        const first = join(folder, 'first step.cjs')
        const second = join(folder, 'second step.cjs')
        const marker = join(folder, 'marker file.txt')
        writeFileSync(first, 'process.exit(7)\n')
        writeFileSync(second, 'require("node:fs").writeFileSync(process.argv[2], "ran")\n')
        const line = installLine(
          [
            { command: process.execPath, args: [first] },
            { command: process.execPath, args: [second, marker] },
          ],
          'win32',
        )
        const shells = [
          join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          ),
          'pwsh.exe',
        ]
        const run = (shell: string) =>
          spawnSync(
            shell,
            [
              '-NoLogo',
              '-NoProfile',
              '-Command',
              `${line}; if ($?) { exit 0 } else { exit $LASTEXITCODE }`,
            ],
            { encoding: 'utf8' },
          )
        for (const shell of shells) {
          const ran = run(shell)
          expect(ran.error, shell).toBeUndefined()
          expect(ran.status, `${shell}: ${ran.stdout}\n${ran.stderr}`).toBe(7)
          expect(existsSync(marker), `${shell} ran the second step`).toBe(false)
        }

        // A successful line must still let the watched terminal print its ok marker.
        writeFileSync(first, 'process.exit(0)\n')
        for (const shell of shells) {
          const ran = run(shell)
          expect(ran.error, shell).toBeUndefined()
          expect(ran.status, `${shell}: ${ran.stdout}\n${ran.stderr}`).toBe(0)
          expect(existsSync(marker), `${shell} did not run the second step`).toBe(true)
          rmSync(marker)
        }
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    },
  )
})
