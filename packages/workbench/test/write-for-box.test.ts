import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { producesPath, taskDir, taskDocumentsDir } from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { producedDetail, taskFilePath } from '../src/tasks.ts'
import { WRITE_FOR_BOX, WRITE_MOST, writeForBox } from '../src/write-for-box.ts'

// An agent in a box writing the document its task produces into Tade's home
// through Tade — the one path its prompt names, and nothing else — against a
// real home on disk. That it is lent to a boxed agent is in `bring-back.test.ts`.

const TASK = 'shop/audit'

describe('a boxed agent writing its task’s document', () => {
  let home: string
  let target: string
  const write = (input: Record<string, unknown>, task = TASK) => writeForBox(home, { task, input })
  /** A task file naming what it produces, as `createTask` would write one. */
  const task = (id: string, produces?: string): void => {
    const path = taskFilePath(home, id)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      [
        `project: ${id.split('/')[0]}`,
        'intent_spoken: audit the refunds',
        'created: 2026-12-12T09:00:00.000Z',
        ...(produces ? [`produces: ${produces}`] : []),
        '',
      ].join('\n'),
    )
  }

  beforeEach(() => {
    home = tmp('tade-write-for-box-')
    task(TASK, 'notes/AUDIT.md')
    target = producesPath(home, TASK, 'notes/AUDIT.md')
  })

  it('writes that one file, where the handover looks for it, and appends to it', async () => {
    expect(await write({ path: target, content: '# Audit\n' })).toContain(`Wrote ${target}`)
    expect(readFileSync(target, 'utf8')).toBe('# Audit\n')
    expect(await write({ path: target, content: 'Found two.\n', append: true })).toContain(
      'it is 19 bytes now',
    )
    expect(readFileSync(target, 'utf8')).toBe('# Audit\nFound two.\n')
    // Replacing is the whole of it, and leaves nothing half-written beside it.
    await write({ path: target, content: '# Audit, again\n' })
    expect(readFileSync(target, 'utf8')).toBe('# Audit, again\n')
    expect(readdirSync(dirname(target))).toEqual(['AUDIT.md'])
    expect(await producedDetail(home, TASK)).toEqual({ produces: target, bytes: 15 })
    // Through the door every boxed agent's call comes in at.
    expect(
      await answerAgentTool(
        { home, log: { append: async () => undefined } },
        {
          run: 'r1',
          task: TASK,
          cwd: '/box',
          tool: WRITE_FOR_BOX,
          input: { path: target, content: 'done\n' },
          callId: 'c1',
        },
      ),
    ).toContain(`Wrote ${target}`)
  })

  it('refuses every other path, another task’s document and a link included', async () => {
    const refused = /writes only your task's document/
    await expect(write({ path: join(home, 'config.yaml'), content: 'x' })).rejects.toThrow(refused)
    await expect(
      write({ path: join(taskDir(home, TASK), 'context.md'), content: 'x' }),
    ).rejects.toThrow(refused)
    await expect(
      write({ path: join(taskDocumentsDir(home, TASK), 'OTHER.md'), content: 'x' }),
    ).rejects.toThrow(refused)
    await expect(write({ path: 'notes/AUDIT.md', content: 'x' })).rejects.toThrow(refused)
    await expect(write({ content: 'x' })).rejects.toThrow(refused)
    // `..` is resolved before it is compared.
    await expect(
      write({ path: `${dirname(target)}/../../../../config.yaml`, content: 'x' }),
    ).rejects.toThrow(refused)
    // Another task's document is not this one's, even named by its own path.
    task('shop/other', 'notes/AUDIT.md')
    await expect(
      write({ path: producesPath(home, 'shop/other', 'notes/AUDIT.md'), content: 'x' }),
    ).rejects.toThrow(refused)
    // A link where the document goes is not written through.
    const config = join(home, 'config.yaml')
    writeFileSync(config, 'secrets: here\n')
    mkdirSync(dirname(target), { recursive: true })
    symlinkSync(config, target)
    await expect(write({ path: target, content: 'x' })).rejects.toThrow(/not a plain file/)
    await expect(write({ path: target, content: 'x', append: true })).rejects.toThrow(
      /not a plain file/,
    )
    expect(readFileSync(config, 'utf8')).toBe('secrets: here\n')
  })

  it('refuses a task that produces nothing, no content, and a document past the cap', async () => {
    task('shop/plain')
    await expect(
      write({ path: producesPath(home, 'shop/plain', 'AUDIT.md'), content: 'x' }, 'shop/plain'),
    ).rejects.toThrow(/names no document/)
    await expect(write({ path: target })).rejects.toThrow(/pass content/)
    await expect(write({ path: target, content: 'x'.repeat(WRITE_MOST + 1) })).rejects.toThrow(
      /at most/,
    )
    await write({ path: target, content: 'x'.repeat(WRITE_MOST - 1) })
    await expect(write({ path: target, content: 'xx', append: true })).rejects.toThrow(/at most/)
    expect(readFileSync(target, 'utf8').length).toBe(WRITE_MOST - 1)
  })
})
