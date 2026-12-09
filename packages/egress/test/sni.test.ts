import { type AddressInfo, createServer } from 'node:net'
import { connect as tls } from 'node:tls'
import { describe, expect, it } from 'vitest'
import { helloAllowed, readHello } from '../src/sni.ts'

/** The first bytes Node's own TLS client sends, asking for `servername`. */
async function helloFrom(servername: string | undefined): Promise<Buffer> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.once('data', (chunk: Buffer) => {
        resolve(chunk)
        socket.destroy()
        server.close()
      })
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      const client = tls({ host: '127.0.0.1', port, servername, rejectUnauthorized: false })
      client.on('error', () => client.destroy())
    })
  })
}

describe('the server name in a ClientHello', () => {
  it('is read from a real client’s hello, in lower case and without a trailing dot', async () => {
    const hello = await helloFrom('API.Anthropic.com')
    expect(readHello(hello)).toEqual({ kind: 'hello', sni: 'api.anthropic.com' })
    expect(helloAllowed('api.anthropic.com', readHello(hello))).toEqual({ ok: true })
  })

  it('refuses a tunnel whose hello asks for another name than the one it was opened for (fronting)', async () => {
    const hello = await helloFrom('evil.example.net')
    expect(helloAllowed('cdn.example.net', readHello(hello))).toEqual({
      ok: false,
      why: 'the tunnel is for cdn.example.net but TLS asks for evil.example.net',
    })
  })

  it('refuses a hello that names no server', async () => {
    const hello = await helloFrom('')
    expect(readHello(hello)).toEqual({ kind: 'hello', sni: null })
    expect(helloAllowed('api.anthropic.com', readHello(hello))).toMatchObject({
      ok: false,
      why: /names no server/,
    })
  })

  it('waits for the rest of a hello, and refuses one that never comes', async () => {
    const hello = await helloFrom('api.anthropic.com')
    expect(readHello(hello.subarray(0, 3))).toEqual({ kind: 'more' })
    expect(readHello(hello.subarray(0, 40))).toEqual({ kind: 'more' })
    expect(helloAllowed('api.anthropic.com', { kind: 'more' })).toMatchObject({
      ok: false,
      why: /never finished/,
    })
  })

  it('refuses what is not TLS, and a hello whose fields run past it', async () => {
    expect(readHello(Buffer.from('GET / HTTP/1.1\r\n\r\n'))).toMatchObject({ kind: 'not tls' })
    expect(readHello(Buffer.from([0x16, 0x02, 0x01, 0, 4, 1, 0, 0, 0]))).toMatchObject({
      kind: 'not tls',
      why: /not TLS/,
    })
    expect(readHello(Buffer.from([0x16, 0x03, 0x01, 0, 4, 2, 0, 0, 0]))).toMatchObject({
      why: /not a ClientHello/,
    })
    expect(readHello(Buffer.from([0x16, 0x03, 0x01, 0, 4, 1, 0, 0, 9]))).toMatchObject({
      why: /split across records/,
    })
    const hello = Buffer.from(await helloFrom('api.anthropic.com'))
    // Cut the hello's own length short so its extensions run past it.
    const cut = Buffer.from(hello)
    const length = (cut[6]! << 16) | (cut[7]! << 8) | cut[8]!
    cut.writeUIntBE(length - 40, 6, 3)
    expect(readHello(cut)).toMatchObject({ kind: 'not tls' })
    expect(helloAllowed('x', readHello(cut))).toMatchObject({ ok: false, why: /^not TLS/ })
  })
})
