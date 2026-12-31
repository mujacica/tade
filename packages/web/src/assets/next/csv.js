// A table written as CSV, read as rows of plain text. A cell may hold the mark between cells, a quote
// or a line's end where it is quoted, and one may run over the end of a piece (`readerOf`), so it is
// read as it comes. Nothing in a cell is ever worked out. Pure (`test/desk-previews.test.ts`).

/** What stands between two cells: a comma, or a semicolon where the first line has more of them. */
const markOf = (text) => {
  const line = text.split('\n', 1)[0]
  return line.split(';').length > line.split(',').length ? ';' : ','
}

/** Rows as they come: `feed(text)` gives those that ended, `end()` what was left. */
export function csvReader() {
  let mark = ''
  let row = []
  let cell = ''
  let quoted = false
  /** A quote inside quotes: the end of them, or the first of two. */
  let maybe = false
  const cells = () => {
    row.push(cell)
    cell = ''
  }
  const ended = () => {
    cells()
    const is = row
    row = []
    return is.length === 1 && is[0].trim() === '' ? null : is
  }
  return {
    feed(text) {
      if (mark === '') mark = markOf(text)
      const out = []
      for (const one of text) {
        if (quoted && !maybe) {
          if (one === '"') maybe = true
          else cell += one
          continue
        }
        if (maybe) {
          maybe = false
          if (one === '"') {
            cell += '"'
            continue
          }
          quoted = false
        }
        if (one === '"' && cell === '') quoted = true
        else if (one === mark) cells()
        else if (one === '\n') {
          const is = ended()
          if (is !== null) out.push(is)
        } else if (one !== '\r') cell += one
      }
      return out
    },
    end() {
      if (cell === '' && row.length === 0) return []
      quoted = maybe = false
      const is = ended()
      return is === null ? [] : [is]
    },
  }
}

/** Every row of one text. */
export function csvRows(text) {
  const reader = csvReader()
  return [...reader.feed(text), ...reader.end()]
}
