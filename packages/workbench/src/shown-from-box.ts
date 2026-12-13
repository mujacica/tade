import type { BoxedAgents } from './boxed.ts'

// What an agent in a box shows people (design §14.3 #9, §14.2, phase 7): a
// port of its box served as a preview, and what its browser test recorded
// kept for its review. Both are lent only to a boxed agent whose server
// offers them (`BoxedAgents.preview`, `keep`), and answered here, where the
// server is, as `tade_read` is (`read-for-box.ts`).
//
// Neither starts anything: the dev server and the test are the agent's own,
// run in its box with its own tools. Tade does the one part a box cannot —
// putting what it made somewhere a person can see it, behind the desk's
// sign-in, for whoever may read the task.

/** A port of the box served as a preview. */
export const PREVIEW_FROM_BOX = 'tade_preview'

/** Files a test made in the box kept for the review. */
export const RECORD_FROM_BOX = 'tade_record'

export const PREVIEW_FROM_BOX_TOOL = {
  name: PREVIEW_FROM_BOX,
  label: 'Tade: preview a port',
  description:
    'Serve a port your dev server listens on in your box as a preview people can open in their browser, behind the desk’s sign-in: whoever may read this task. Start the dev server yourself first, listening on 127.0.0.1 or localhost; one preview per port, and asking again for the same port gives the same address. Put the address in your review so it can be looked at. close: true takes it down.',
  parameters: {
    type: 'object',
    properties: {
      port: {
        type: 'number',
        description: 'The port, from 1024 to 65535, as your dev server listens on it.',
      },
      label: { type: 'string', description: 'What it is, in a few words: "the checkout page".' },
      close: { type: 'boolean', description: 'Take the preview of this port down instead.' },
    },
    required: ['port'],
    additionalProperties: false,
  },
} as const

export const RECORD_FROM_BOX_TOOL = {
  name: RECORD_FROM_BOX,
  label: 'Tade: keep a recording',
  description:
    'Keep what a browser test you ran in your box recorded — its video (.webm, .mp4), screenshots (.png, .jpg, .gif) and Playwright trace (.zip) — with this task, for the people reviewing it: your box is destroyed with everything in it, and a video does not belong in the branch. Run the test yourself first with recording on (Playwright: use { video: "on", trace: "on" }). Paths are relative to your checkout. The answer is the address to link in your review.',
  parameters: {
    type: 'object',
    properties: {
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: 'The files, relative to your checkout: test-results/checkout/video.webm',
      },
      label: { type: 'string', description: 'What the test shows, in a few words.' },
    },
    required: ['paths'],
    additionalProperties: false,
  },
} as const

/** One boxed agent's call, as its node hands it on. */
export interface ShownCall {
  task: string
  input: Record<string, unknown>
}

/** A preview asked for, or taken down, and what its agent is told. */
export async function previewFromBox(
  boxed: Pick<BoxedAgents, 'preview' | 'unpreview'>,
  call: ShownCall,
): Promise<string> {
  const port = call.input.port
  if (typeof port !== 'number' || !Number.isInteger(port))
    throw new Error('pass port: the number your dev server listens on')
  if (call.input.close === true) {
    if (!boxed.unpreview) throw new Error('previews are not taken down here')
    return (await boxed.unpreview(call.task, port))
      ? `The preview of port ${port} is taken down.`
      : `There was no preview of port ${port} open.`
  }
  if (!boxed.preview) throw new Error('this Tade serves no previews of a box')
  const label = typeof call.input.label === 'string' ? call.input.label : undefined
  const made = await boxed.preview(call.task, port, label)
  return `Port ${port} is previewed at ${made.url} — behind the desk's sign-in, for whoever may read this task, while your box runs. It serves what your dev server answers, so keep it running. Put the address in your review.`
}

/** Files a test made in the box kept with the task, and what its agent is told. */
export async function recordFromBox(
  boxed: Pick<BoxedAgents, 'keep'>,
  call: ShownCall,
): Promise<string> {
  const paths = call.input.paths
  if (!Array.isArray(paths) || !paths.every((one) => typeof one === 'string'))
    throw new Error('pass paths: the files, relative to your checkout')
  if (!boxed.keep) throw new Error('this Tade keeps no recordings from a box')
  const label = typeof call.input.label === 'string' ? call.input.label : undefined
  const kept = await boxed.keep(call.task, paths, label)
  return `Kept ${kept.files.length} file${kept.files.length === 1 ? '' : 's'} (${kept.files.join(', ')}). They play at ${kept.at}, behind the desk's sign-in. Link that address in your review: it is where the recording is, not in the branch.`
}
