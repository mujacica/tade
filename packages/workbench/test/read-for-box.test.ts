import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { documentsDir, taskDir } from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { READ_FOR_BOX, READ_MOST, readForBox } from '../src/read-for-box.ts'

// What an agent in a box reads of Tade's home through Tade — its task's folder
// and its project's documents, which its box cannot see — against a real home
// on disk. That it is lent to a boxed agent, and its prompt says so, is in
// `bring-back.test.ts`.

const TASK = 'shop/phase-2'

describe('a boxed agent reading what its prompt names of Tade’s home', () => {
  let home: string
  let context: string
  let design: string
  const read = (input: Record<string, unknown>, task = TASK) => readForBox(home, { task, input })

  beforeEach(() => {
    home = tmp('tade-read-for-box-')
    mkdirSync(taskDir(home, TASK), { recursive: true })
    context = join(taskDir(home, TASK), 'context.md')
    writeFileSync(context, 'The design is in the documents.\n')
    const designs = join(documentsDir(home, 'shop'), 'redesign')
    mkdirSync(designs, { recursive: true })
    design = join(designs, 'redesign.md')
    writeFileSync(design, '# Redesign\n\nPhase 2 moves the knowledge.\n')
  })

  it('reads its context, a document another task wrote, and lists the documents folder', async () => {
    expect(await read({ path: context })).toBe('The design is in the documents.\n')
    expect(await read({ path: design })).toBe('# Redesign\n\nPhase 2 moves the knowledge.\n')
    expect(await read({ path: documentsDir(home, 'shop') })).toBe('redesign/')
    // Through the door every boxed agent's call comes in at.
    expect(
      await answerAgentTool(
        { home, log: { append: async () => undefined } },
        {
          run: 'r1',
          task: TASK,
          cwd: '/box',
          tool: READ_FOR_BOX,
          input: { path: design },
          callId: 'c1',
        },
      ),
    ).toContain('Phase 2')
  })

  it('reads nothing outside those two folders, a link out of one included', async () => {
    const config = join(home, 'config.yaml')
    writeFileSync(config, 'secrets: here\n')
    await expect(read({ path: config })).rejects.toThrow(/is not your task's folder/)
    // Another task's own folder is not this one's.
    mkdirSync(taskDir(home, 'shop/other'), { recursive: true })
    const theirs = join(taskDir(home, 'shop/other'), 'context.md')
    writeFileSync(theirs, 'theirs\n')
    await expect(read({ path: theirs })).rejects.toThrow(/is not your task's folder/)
    // Nor another project's documents.
    mkdirSync(documentsDir(home, 'bank'), { recursive: true })
    await expect(read({ path: documentsDir(home, 'bank') })).rejects.toThrow(/is not your task/)
    // A link inside the documents to something outside them is read where it goes.
    symlinkSync(config, join(documentsDir(home, 'shop'), 'sneaky.md'))
    await expect(read({ path: join(documentsDir(home, 'shop'), 'sneaky.md') })).rejects.toThrow(
      /is not your task's folder/,
    )
    // And `..` is resolved before it is compared.
    await expect(
      read({ path: `${documentsDir(home, 'shop')}/../../../config.yaml` }),
    ).rejects.toThrow(/is not your task's folder/)
  })

  it('says what was wrong with what it was asked', async () => {
    await expect(read({})).rejects.toThrow(/pass path/)
    await expect(read({ path: 'context.md' })).rejects.toThrow(/absolute path/)
    await expect(read({ path: join(documentsDir(home, 'shop'), 'gone.md') })).rejects.toThrow(
      /nothing is at/,
    )
    await expect(read({ path: context, offset: 9 })).rejects.toThrow(/has 2 lines/)
  })

  it('hands a long file over in pieces, each saying where the next starts', async () => {
    const line = 'x'.repeat(999)
    const long = Array.from({ length: 60 }, (_, at) => `${at + 1} ${line}`).join('\n')
    writeFileSync(design, long)
    const first = await read({ path: design })
    expect(first.length).toBeLessThan(READ_MOST + 200)
    const next = Number(/call again with offset (\d+)/.exec(first)?.[1])
    expect(next).toBeGreaterThan(1)
    expect(first).toContain(`[lines 1–${next - 1} of 60:`)
    const rest = await read({ path: design, offset: next })
    expect(rest.startsWith(`${next} x`)).toBe(true)
    expect(rest.endsWith(`60 ${line}`)).toBe(true)
  })
})
