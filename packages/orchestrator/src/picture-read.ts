// A picture as `tade_file_read` answers it: made by Tade (`readForIt`), carried over the socket,
// and put in the tool's answer as a picture the model sees. Nothing here is imported, because
// both sides of the socket read it and one of them is the orchestrator's own process.

export interface PictureRead {
  picture: { mimeType: string; data: string }
}

/** A tool's answer as the model is given it: words, or a picture it is shown. */
export type Shown =
  { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string }

export function isPicture(answer: unknown): answer is PictureRead {
  const picture = (answer as Partial<PictureRead> | null | undefined)?.picture
  return typeof picture?.data === 'string' && typeof picture.mimeType === 'string'
}

/** What a tool answered, as the parts of it a model is given. */
export function shownAs(answer: unknown): Shown[] {
  if (isPicture(answer)) return [{ type: 'image', ...answer.picture }]
  return [
    {
      type: 'text',
      text: typeof answer === 'string' ? answer : (JSON.stringify(answer, null, 2) ?? ''),
    },
  ]
}
