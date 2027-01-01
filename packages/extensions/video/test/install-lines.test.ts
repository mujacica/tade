import { describe, expect, it } from 'vitest'
import { filmToolsInstall } from '../src/machine.ts'

describe('the video install lines', () => {
  it('keeps the film-tools line quoted on Mac and Linux', () => {
    const expected = "'/opt/Tade Home/node' '/opt/Tade Home/install.mjs' '/opt/Tade Home/tools' 1"
    expect(
      filmToolsInstall(
        '/opt/Tade Home/node',
        '/opt/Tade Home/install.mjs',
        '/opt/Tade Home/tools',
        'darwin',
      ),
    ).toBe(expected)
    expect(
      filmToolsInstall(
        '/opt/Tade Home/node',
        '/opt/Tade Home/install.mjs',
        '/opt/Tade Home/tools',
        'linux',
      ),
    ).toBe(expected)
  })

  it('builds the film-tools line for PowerShell with a quoted folder', () => {
    const line = filmToolsInstall(
      String.raw`C:\Tade Home\node.exe`,
      String.raw`C:\Tade Home's\install.mjs`,
      String.raw`C:\Tade Home\tools`,
      'win32',
    )
    expect(line).toBe(
      String.raw`& 'C:\Tade Home\node.exe' 'C:\Tade Home''s\install.mjs' 'C:\Tade Home\tools' '1'; if ($LASTEXITCODE -ne 0) { Write-Error -ErrorAction Continue 'install step failed' }`,
    )
    expect(line).not.toContain('&&')
  })
})
