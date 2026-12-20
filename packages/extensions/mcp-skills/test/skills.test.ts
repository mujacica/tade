import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { catalogued, toolName } from '@tade/mcp-core'
import { describe, expect, it } from 'vitest'
import { MCP_SKILLS, mcpSkillPaths } from '../src/index.ts'

// The borrowed know-how is held to the two things that make it safe to offer:
// its licence and source travel with every file, and every brokered tool it
// names is one Tade can actually name for that server. Nothing here dials a
// server; the vendor lists are the ones read when the skills were rewritten.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKILLS = join(ROOT, 'skills')

function markdownUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((one) =>
    one.isDirectory()
      ? markdownUnder(join(dir, one.name))
      : one.name.endsWith('.md')
        ? [join(dir, one.name)]
        : [],
  )
}

const SOURCE: Record<string, string> = {
  cloudflare: 'packages/junior-cloudflare/skills/cloudflare/',
  sentry: 'packages/junior-sentry/skills/sentry/',
  linear: 'packages/junior-linear/skills/linear/',
}

// Cloudflare's API MCP README names these four. Linear's names are the ones in
// Junior's own plugin at the pinned commit; its hosted server remains the
// authority on which of them a connection offers.
const VENDOR_TOOLS: Record<string, readonly string[]> = {
  cloudflare: ['docs', 'search', 'execute', 'whoami'],
  linear: [
    'get_issue',
    'RetrieveEntities',
    'save_issue',
    'save_comment',
    'CreateIssue',
    'UpdateIssue',
    'PostComment',
  ],
}

function expectedTools(folder: string): Set<string> {
  const server = folder === 'cloudflare' ? 'cloudflare-api' : folder
  const cataloguedTools = catalogued(server)?.tools
  const vendor = cataloguedTools ?? VENDOR_TOOLS[folder]
  if (!vendor) throw new Error(`no vendor tool list for ${folder}`)
  return new Set(vendor.map((name) => toolName(server, name)))
}

function mentionedTools(folder: string): string[] {
  const text = markdownUnder(join(SKILLS, folder))
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')
  return [...text.matchAll(/mcp_[a-z0-9_]+/g)]
    .map((match) => match[0])
    .filter((name) => !name.endsWith('_'))
}

describe('the brokered MCP skills', () => {
  it('lists exactly the three skill folders it ships', () => {
    expect(readdirSync(SKILLS).sort()).toEqual(['cloudflare', 'linear', 'sentry'])
    expect(MCP_SKILLS.map((one) => one.folder)).toEqual(['cloudflare', 'sentry', 'linear'])
  })

  it('keeps the Apache header, the changed line and the Junior source on every file', () => {
    for (const skill of MCP_SKILLS) {
      const files = markdownUnder(join(SKILLS, skill.folder))
      expect(files.length).toBeGreaterThan(1)
      for (const path of files) {
        const text = readFileSync(path, 'utf8')
        expect(text, path).toContain('Licensed under the Apache License, Version 2.0')
        expect(text, path).toContain('Changed for Tade.')
        expect(text, path).toContain(`Source: getsentry/junior@f6836eb:${SOURCE[skill.folder]}`)
        if (path.endsWith('SKILL.md')) {
          expect(text, path).toMatch(/^---\nname: .+\ndescription: .+\n---\n/)
        }
      }
    }
  })

  it('names only tools Tade can call for each server', () => {
    for (const skill of MCP_SKILLS) {
      const expected = expectedTools(skill.folder)
      const mentioned = mentionedTools(skill.folder)
      expect(mentioned.length, skill.folder).toBeGreaterThan(0)
      for (const name of mentioned) expect(expected, `${skill.folder}: ${name}`).toContain(name)
    }
  })

  it('carries none of Junior’s runtime vocabulary into Tade’s recipes', () => {
    const juniorOnly =
      /\bGuardian\b|\bSandbox\b|\bSlack\b|\bthread\b|\/vercel\/|sentry (?:issue|org|project|team|log|trace|alert|api|schema)\b|cloudflare\.(?:account|zone|worker)\.|linear\.(?:team|project)\b/
    for (const skill of MCP_SKILLS) {
      for (const path of markdownUnder(join(SKILLS, skill.folder))) {
        expect(readFileSync(path, 'utf8'), path).not.toMatch(juniorOnly)
      }
    }
  })

  it('offers a skill only while its own server is ready on that harness', () => {
    const listed = MCP_SKILLS.map((one) => ({
      name: one.extension,
      source: 'mcp' as const,
      state: 'ready' as const,
    }))
    expect(mcpSkillPaths(listed, 'durable')).toEqual(
      MCP_SKILLS.map((one) => join(SKILLS, one.folder)),
    )
    expect(mcpSkillPaths(listed, 'another-harness')).toEqual([])

    const off = listed.map((one) =>
      one.name === 'mcp-sentry' ? { ...one, state: 'off' as const } : one,
    )
    expect(mcpSkillPaths(off, 'durable').map((path) => path.split('/').at(-1))).toEqual([
      'cloudflare',
      'linear',
    ])

    const impostor = listed.map((one) => ({ ...one, source: 'built-in' as const }))
    expect(mcpSkillPaths(impostor, 'durable')).toEqual([])
  })

  it('points only at folders that exist', () => {
    for (const path of mcpSkillPaths(
      MCP_SKILLS.map((one) => ({
        name: one.extension,
        source: 'mcp' as const,
        state: 'ready' as const,
      })),
      'durable',
    )) {
      expect(existsSync(join(path, 'SKILL.md')), path).toBe(true)
    }
  })
})
