// The pictures and files that go with a message: picked, pasted or dropped,
// made small enough to send, and kept beside the words until they go.
//
// A large photo is drawn smaller here before it is sent: a phone on a slow
// connection has half a minute for each. Anything else goes as it is, or is
// refused by name with the reason, never left out in silence.

/** The most that go with one message, and the most one may weigh (`src/asking.ts`). */
export const FILES_MOST = 10
export const BYTES_MOST = 10 * 1024 * 1024
/** A picture heavier than this, or longer on one side, is drawn smaller first. */
export const HEAVY = 1_200_000
export const LONG_SIDE = 2_000

/** The kinds a page draws (`PICTURE_TYPES`). Anything else is a file with a name. */
const DRAWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
export const isPicture = (type) => DRAWN.has(type)

/** Why one may not go, in words, or an empty string. */
export function refusedFor(file, held) {
  const name = file.name === '' ? 'That file' : file.name
  if (held >= FILES_MOST) return `${name} was not added: ${FILES_MOST} go with one message.`
  if (file.size === 0) return `${name} was not added: it is empty, or a folder.`
  if (file.size > BYTES_MOST && !isPicture(file.type))
    return `${name} was not added: it is over ${BYTES_MOST / 1024 / 1024} MB.`
  return ''
}

/** The size to draw a picture at, so its longer side is no longer than it may be. */
export function drawnAt(width, height, most = LONG_SIDE) {
  const by = Math.min(1, most / Math.max(width, height, 1))
  return {
    width: Math.max(1, Math.round(width * by)),
    height: Math.max(1, Math.round(height * by)),
  }
}

/** Whether a picture is drawn again before it goes: a gif may move, so it never is. */
export function shrinks(type, size, width, height) {
  if (type === 'image/gif') return false
  return size > HEAVY || Math.max(width, height) > LONG_SIDE
}

/** The name one drawn again has: the same, with the ending of what it is now. */
export const renamed = (name) => `${name.replace(/\.[a-z0-9]+$/i, '') || 'picture'}.jpg`

/** A name for a pasted picture, which a browser calls `image.png` every time. */
export const namedFor = (file, n) =>
  file.name === '' || file.name === 'image.png'
    ? `pasted-${n}.${(file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg')}`
    : file.name

/** The bytes as base64, off a `data:` address. */
export const dataOf = (address) => address.slice(address.indexOf(',') + 1)

/** A file off this device as what a message carries: `{ name, data, picture, shown, id }`. */
export async function readFile(file, n = 1) {
  const name = namedFor(file, n)
  const address = await addressOf(file)
  if (!isPicture(file.type))
    return { name, data: dataOf(address), picture: false, shown: null, id: null }
  const drawn = await drawnSmaller(file, address)
  if (dataOf(drawn ?? address).length * 0.75 > BYTES_MOST)
    throw new Error(`${name} is over ${BYTES_MOST / 1024 / 1024} MB`)
  return {
    name: drawn === null ? name : renamed(name),
    data: dataOf(drawn ?? address),
    picture: true,
    shown: drawn ?? address,
    id: null,
  }
}

function addressOf(file) {
  return new Promise((yes, no) => {
    const reader = new FileReader()
    reader.onload = () => yes(String(reader.result))
    reader.onerror = () => no(new Error(`${file.name} could not be read`))
    reader.readAsDataURL(file)
  })
}

/** A picture drawn smaller as an address, or null where it is small enough or cannot be drawn. */
async function drawnSmaller(file, address) {
  const picture = new Image()
  picture.src = address
  try {
    await picture.decode()
  } catch (err) {
    // Not one this browser can draw: it goes as it is, and the machine says no if it must.
    if (err?.name !== 'EncodingError') throw err
    return null
  }
  const { naturalWidth: width, naturalHeight: height } = picture
  if (!shrinks(file.type, file.size, width, height)) return null
  const size = drawnAt(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const brush = canvas.getContext('2d')
  if (brush === null) return null
  // A see-through picture has no see-through in a jpeg: white, as paper is.
  brush.fillStyle = '#fff'
  brush.fillRect(0, 0, size.width, size.height)
  brush.drawImage(picture, 0, 0, size.width, size.height)
  const smaller = canvas.toDataURL('image/jpeg', 0.85)
  return dataOf(smaller).length < dataOf(address).length ? smaller : null
}
