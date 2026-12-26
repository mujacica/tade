import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { commandIn } from '../src/assets/next/asking.js'

// A command is copied as it was written, but may wrap at its separators. These
// are DOM tests, not browser layout tests: the stand-in records where each
// `<wbr>` went and whether drawing the same command again replaced its nodes.

const was = Reflect.get(globalThis, 'document')
let doc: StillDocument

beforeEach(() => {
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', {
    value: doc,
    configurable: true,
    writable: true,
  })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: was,
    configurable: true,
    writable: true,
  })
})

const TERRAFORM =
  'terraform apply -target=module.certificates.google_certificate_manager_certificate.default'

function drawn(text: string): StillElement {
  const node = doc.createElement('div')
  commandIn(node, text)
  return node
}

function textPieces(node: StillElement): string[] {
  return node.childNodes.filter((child) => child.nodeType === 3).map((child) => child.textContent)
}

describe('commandIn', () => {
  it('breaks the terraform command only at separators and keeps its flag whole', () => {
    const node = drawn(TERRAFORM)
    expect(node.textContent).toBe(TERRAFORM)
    expect(node.querySelectorAll('.flag').map((one) => one.textContent)).toEqual(['-target'])
    expect(textPieces(node)).toEqual([
      'terraform apply ',
      '=',
      'module.',
      'certificates.',
      'google_',
      'certificate_',
      'manager_',
      'certificate.',
      'default',
    ])
    for (const mark of node.querySelectorAll('wbr')) {
      const at = node.childNodes.indexOf(mark)
      expect(node.childNodes[at - 1]?.textContent).toMatch(/[/._=,:]$/)
      expect(node.childNodes[at + 1]?.textContent).toMatch(/^[^\s/._=,:]/)
    }
  })

  it('leaves the same text untouched when drawn again', () => {
    const node = drawn(TERRAFORM)
    const before = [...node.childNodes]
    expect(commandIn(node, TERRAFORM)).toBe(node)
    expect(node.childNodes).toHaveLength(before.length)
    for (const [at, child] of before.entries()) expect(node.childNodes[at]).toBe(child)
  })

  it('breaks a path after every slash', () => {
    const node = drawn('/usr/local/bin/x')
    expect(node.textContent).toBe('/usr/local/bin/x')
    expect(textPieces(node)).toEqual(['/', 'usr/', 'local/', 'bin/', 'x'])
    expect(node.querySelectorAll('wbr')).toHaveLength(4)
  })
})
