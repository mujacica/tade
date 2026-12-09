import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { CARRIED_FILES_MOST, carryPiece, mcpForBox } from '../src/carried.ts'

// What a host agent is given by path, read to be carried into a box: its
// files as text or base64, nothing hidden or installed beside it, bounded,
// and an MCP config without the env and headers a key would be in.

describe('carryPiece', () => {
  it('reads a folder’s files in order, following a link, as text or base64', async () => {
    const root = tmp('tade-carry-')
    const skill = join(root, 'pdf')
    mkdirSync(join(skill, 'ref'), { recursive: true })
    writeFileSync(join(skill, 'SKILL.md'), 'Read PDFs.\n')
    writeFileSync(join(skill, 'ref', 'logo.png'), Buffer.from([0x89, 0x50, 0xff, 0x00]))
    writeFileSync(join(root, 'shared.md'), 'shared\n')
    symlinkSync(join(root, 'shared.md'), join(skill, 'linked.md'))
    mkdirSync(join(skill, '.git'))
    writeFileSync(join(skill, '.git', 'config'), '[core]\n')
    expect(await carryPiece(skill)).toEqual({
      name: 'pdf',
      kind: 'folder',
      files: [
        { path: 'linked.md', text: 'shared\n' },
        { path: 'ref/logo.png', base64: Buffer.from([0x89, 0x50, 0xff, 0x00]).toString('base64') },
        { path: 'SKILL.md', text: 'Read PDFs.\n' },
      ],
    })
  })

  it('refuses, in words, what is too big, or has a name a box cannot be given', async () => {
    const root = tmp('tade-carry-')
    const big = join(root, 'big')
    mkdirSync(big)
    for (let at = 0; at <= CARRIED_FILES_MOST; at++) writeFileSync(join(big, `${at}.md`), 'x')
    await expect(carryPiece(big)).rejects.toThrow(/too big to carry into a box/)
    const odd = join(root, 'with space')
    mkdirSync(odd)
    await expect(carryPiece(odd)).rejects.toThrow(/its name is not one a box can be given/)
  })
})

describe('mcpForBox', () => {
  it('takes out every server’s env and headers, and names whose', () => {
    const { text, stripped } = mcpForBox(
      JSON.stringify({
        mcpServers: {
          remote: {
            type: 'http',
            url: 'https://mcp.example/',
            headers: { authorization: 'Bearer k' },
          },
          local: { command: 'srv' },
        },
      }),
      'mcp.json',
    )
    expect(stripped).toEqual(['remote'])
    expect(JSON.parse(text)).toEqual({
      mcpServers: {
        remote: { type: 'http', url: 'https://mcp.example/' },
        local: { command: 'srv' },
      },
    })
  })

  it('refuses what is not a config', () => {
    expect(() => mcpForBox('{', 'a.json')).toThrow(/a.json is not an MCP config/)
    expect(() => mcpForBox('{"servers":{}}', 'b.json')).toThrow(/has no mcpServers/)
  })
})
