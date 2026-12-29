import { describe, expect, it } from 'vitest'
import {
  ATTACHMENT_PIECE,
  AttachmentSaid,
  attachmentOf,
  attachmentWanted,
  noAttachment,
  THUMB_BYTES,
} from '../src/attachments.ts'
import { MAX_FRAME, ServerFrame } from '../src/frames.ts'
import { READ_MOST } from '../src/place.ts'

// What went with a message, read by a device (`attachments.ts`): an id and a size, never a path,
// and a piece of the whole picture that fits one read's answer in one frame.

describe('an attachment read', () => {
  it('asks a conversation’s file of here, and an agent’s picture of its task by its record', () => {
    expect(attachmentWanted('here', 'id=1760000000000-0-1&size=thumb')).toEqual({
      id: '1760000000000-0-1',
      size: 'thumb',
      from: 0,
      record: null,
    })
    expect(attachmentWanted('app/fix', 'id=12-1&size=whole&from=40960&record=r-1')).toEqual({
      id: '12-1',
      size: 'whole',
      from: 40_960,
      record: 'r-1',
    })
  })

  it('refuses anything else: a path, a size it has not, a piece of a small one, a record out of place', () => {
    for (const [task, query] of [
      ['here', 'id=../../etc/passwd'],
      ['here', 'id=1-0-0&size=huge'],
      ['here', 'id=1-0-0&size=thumb&from=10'],
      ['here', 'id=1-0-0&record=r'],
      ['here', 'id=1-0'],
      ['app/fix', 'id=1-0-0&record=r'],
      ['app/fix', 'id=1-0'],
      ['app/fix', 'id=1-0&record=../x'],
      ['here', 'id=1-0-0&id=1-0-1'],
      ['here', 'id=1-0-0&path=/etc/passwd'],
    ])
      expect(attachmentWanted(task as string, query as string), query).toBeNull()
  })

  it('answers a whole picture in pieces that each fit one read in one frame, and says how big it is', () => {
    const bytes = new Uint8Array(ATTACHMENT_PIECE * 2 + 7).map((_, at) => at % 251)
    const one = { type: 'image/png', bytes }
    const pieces = [0, ATTACHMENT_PIECE, ATTACHMENT_PIECE * 2].map((from) =>
      attachmentOf({ id: '1-0-0', size: 'whole', from }, one),
    )
    for (const piece of pieces) {
      const body = JSON.stringify(AttachmentSaid.parse(piece))
      expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(READ_MOST)
      const frame = { t: 'readed', id: 'r1', body, refused: null }
      expect(JSON.stringify(ServerFrame.parse(frame)).length).toBeLessThanOrEqual(MAX_FRAME)
      expect(piece.bytes).toBe(bytes.length)
    }
    const back = Buffer.concat(pieces.map((piece) => Buffer.from(piece.data, 'base64')))
    expect(back.equals(Buffer.from(bytes))).toBe(true)
    // A small one is one piece: it is never more than THUMB_BYTES.
    expect(THUMB_BYTES).toBeLessThanOrEqual(ATTACHMENT_PIECE)
  })

  it('says why there is none, with nothing in it', () => {
    expect(noAttachment({ id: '1-0-0', size: 'thumb', from: 0 }, 'gone')).toMatchObject({
      type: null,
      bytes: 0,
      data: '',
      why: 'gone',
    })
  })
})
