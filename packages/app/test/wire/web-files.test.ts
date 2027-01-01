import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { orchestratorAttachments } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { chatLines, saidFile } from '../../src/away.ts'
import { PLAIN } from '../../src/skin.ts'
import { deviceSaid, emptyTranscript, youSaid } from '../../src/transcript.ts'
import { transcriptLines } from '../../src/transcript-view.ts'
import {
  KEPT_BYTES,
  keptFiles,
  keptForThread,
  pictureSaid,
  safeName,
  threadFileSaid,
} from '../../src/wire/web-files.ts'

// What a paired device hands Tade: kept where a pasted picture is, by its own
// content, and a picture said earlier found again only through the conversation.

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

describe('a file a device hands over', () => {
  it('is kept under the home, for the person alone, and found by its id', async () => {
    const home = tmp('tade-kept-')
    const files = keptFiles(home)
    const id = await files.keep('shot.png', PNG)
    expect(id).toMatch(/^[0-9a-f]{24}$/)
    const path = await files.path(id)
    expect(path).toBe(join(orchestratorAttachments(home), `${id}-shot.png`))
    expect(readFileSync(path ?? '')).toEqual(PNG)
    expect(statSync(path ?? '').mode & 0o777).toBe(0o600)
    expect(statSync(orchestratorAttachments(home)).mode & 0o777).toBe(0o700)
    expect(readdirSync(orchestratorAttachments(home))).toHaveLength(1)
  })

  it('is the same file when it is sent again, kept a week from then, and another under another name', async () => {
    const home = tmp('tade-kept-')
    const files = keptFiles(home)
    const id = await files.keep('shot.png', PNG)
    const path = (await files.path(id)) ?? ''
    utimesSync(path, new Date(0), new Date(Date.now() - 6 * 24 * 60 * 60 * 1000))
    expect(await files.keep('shot.png', PNG)).toBe(id)
    expect(Date.now() - statSync(path).mtimeMs).toBeLessThan(60_000)
    expect(await files.keep('other.png', PNG)).not.toBe(id)
    expect(readdirSync(orchestratorAttachments(home))).toHaveLength(2)
  })

  it('goes after a week, as a pasted picture does', async () => {
    const home = tmp('tade-kept-')
    const id = await keptFiles(home).keep('old.txt', Buffer.from('old'))
    const later = keptFiles(home, () => Date.now() + 8 * 24 * 60 * 60 * 1000)
    await later.keep('new.txt', Buffer.from('new'))
    expect(await later.path(id)).toBeNull()
  })

  it('has a name of its own that is never a folder, an option or a control character', () => {
    expect(safeName('../../etc/passwd')).toBe('etc-passwd')
    expect(safeName('--rm -rf.txt')).toBe('rm -rf.txt')
    expect(safeName('a\u001b[31m/b\n.png')).toBe('a-b .png')
    expect(safeName('  ')).toBe('file')
    expect(safeName('Übersicht 3.png')).toBe('Übersicht 3.png')
    expect(safeName(`${'x'.repeat(300)}.png`)).toMatch(/^x+\.png$/)
  })

  it('finds nothing for an id that is not one, or before there is a folder', async () => {
    const files = keptFiles(tmp('tade-kept-'))
    expect(await files.path('../../x')).toBeNull()
    expect(await files.path('a'.repeat(24))).toBeNull()
  })

  it('is refused once there is no more room, with nothing written', async () => {
    const home = tmp('tade-kept-')
    const folder = orchestratorAttachments(home)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'big.bin'), '')
    truncateSync(join(folder, 'big.bin'), KEPT_BYTES)
    await expect(keptFiles(home).keep('a.txt', Buffer.from('a'))).rejects.toThrow('no more room')
    expect(readdirSync(folder)).toEqual(['big.bin'])
  })

  it.skipIf(process.getuid?.() === 0)('says so where its folder cannot be read', async () => {
    const home = tmp('tade-kept-')
    const id = await keptFiles(home).keep('a.txt', Buffer.from('a'))
    const folder = orchestratorAttachments(home)
    chmodSync(folder, 0o000)
    await expect(keptFiles(home).path(id)).rejects.toThrow('EACCES')
    chmodSync(folder, 0o700)
  })
})

describe('a message a device sent with files', () => {
  const at = Date.parse('2026-12-01T10:00:00.000Z')
  const id = 'b'.repeat(24)
  const said = (home: string) =>
    deviceSaid(emptyTranscript(), 'what is this?', at, 'phone', {
      key: 'k'.repeat(16),
      images: [`${home}/${id}-shot.png`, `${home}/${id}-notes.txt`],
    })

  it('says its key and each file by name and id, and never a path', () => {
    const [line] = chatLines(said('/home/me/.tade/orchestrator/attachments'))
    expect(line).toMatchObject({
      key: 'k'.repeat(16),
      files: [
        { id: `${at}-0-0`, name: 'shot.png', picture: true },
        { id: `${at}-0-1`, name: 'notes.txt', picture: false },
      ],
    })
    expect(JSON.stringify(line)).not.toContain('/home/me')
    expect(chatLines(deviceSaid(emptyTranscript(), 'hi', at, 'phone'))[0]).not.toHaveProperty('key')
  })

  it('is drawn in the window with each file by its own name', () => {
    const drawn = transcriptLines(said('/x'), 60, PLAIN, { hover: null, pressed: null }, at).map(
      (one) => one.text,
    )
    expect(drawn.join('\n')).toContain('▣ shot.png')
    expect(drawn.join('\n')).not.toContain(id)
  })

  it('has its picture found again through the conversation, and nothing else', async () => {
    const home = tmp('tade-said-')
    writeFileSync(join(home, `${id}-shot.png`), PNG)
    writeFileSync(join(home, `${id}-notes.txt`), 'words')
    const talk = said(home)
    expect(await pictureSaid(talk, `${at}-0-0`)).toEqual({ type: 'image/png', bytes: PNG })
    for (const other of [`${at}-0-1`, `${at}-0-9`, `${at}-1-0`, '1-0-0', '../x', '']) {
      expect(await pictureSaid(talk, other)).toBeNull()
    }
    expect(saidFile(youSaid(emptyTranscript(), 'a', at, []), `${at}-0-0`)).toBeNull()
    const gone = said(join(home, 'gone'))
    expect(existsSync(join(home, 'gone'))).toBe(false)
    expect(await pictureSaid(gone, `${at}-0-0`)).toBeNull()
    // A folder where a file was is no picture, and what could not be read is said.
    mkdirSync(join(home, 'dir', `${id}-shot.png`), { recursive: true })
    expect(await pictureSaid(said(join(home, 'dir')), `${at}-0-0`)).toBeNull()
    await expect(pictureSaid(said(join(home, `${id}-notes.txt`)), `${at}-0-0`)).rejects.toThrow()
  })
})

describe('a file said with words in a thread', () => {
  it('is handed back by its id to be saved, only where a thread names it', async () => {
    const home = tmp('tade-thread-file-')
    const kept = keptFiles(home)
    const id = await kept.keep('build.log', Buffer.from('it failed'))
    expect(await threadFileSaid(kept, id, () => true)).toEqual({
      name: 'build.log',
      bytes: Buffer.from('it failed'),
    })
    expect(await threadFileSaid(kept, id, () => false)).toBeNull()
    expect(await threadFileSaid(kept, 'f'.repeat(24), () => true)).toBeNull()
    expect(await threadFileSaid(kept, '../x', () => true)).toBeNull()
  })

  it('says which could not be read rather than leaving it out', async () => {
    const home = tmp('tade-thread-file-')
    await expect(keptForThread(home, [join(home, 'gone.txt')])).rejects.toThrow(
      'gone.txt could not be read',
    )
  })
})
