import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { taskOfDeskPath, taskOnDesk } from '../src/desk-tasks.ts'
import { Server } from '../src/server.ts'

// A task's own page on the desk: the address a boxed commit's `Tade-Session:`
// names (design §8.3), and the task read back out of it as the desk is asked.

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close()
})

describe('a task’s page on the desk', () => {
  it('is the origin’s /desk/tasks/<project>/<task>, each part of the id encoded', () => {
    expect(taskOnDesk('https://next.tade.example', 'api/fix-refunds')).toBe(
      'https://next.tade.example/desk/tasks/api/fix-refunds',
    )
    expect(taskOnDesk('https://next.tade.example/', 'api/fix refunds/again')).toBe(
      'https://next.tade.example/desk/tasks/api/fix%20refunds/again',
    )
  })

  it('reads its task back out of the address a browser asks for', () => {
    for (const task of ['api/fix-refunds', 'api/fix refunds/again', 'tade/ä#?%'])
      expect(taskOfDeskPath(new URL(taskOnDesk('https://next.tade.example', task)).pathname)).toBe(
        task,
      )
  })

  it('reads no task out of an address that names none', () => {
    for (const path of [
      '/desk/tasks/',
      '/desk/tasks/api',
      '/desk/tasks/api/',
      '/desk/tasks/api//x',
      '/desk/tasks/../x',
      '/desk/tasks/api/a%2Fb',
      '/desk/tasks/api/%E0%A4%A',
      '/desk/tasks/api/%E0%A4',
      '/desk/desk.js',
    ])
      expect(taskOfDeskPath(path), path).toBeNull()
  })

  it('is read out of its address by the desk’s own page as the server reads it, and opens that task’s agent', () => {
    const page = readFileSync(new URL('../src/desk/desk.js', import.meta.url), 'utf8')
    const source = page.slice(
      page.indexOf('function taskOfPage('),
      page.indexOf('async function deskPage('),
    )
    const taskOfPage = new Function(`${source}; return taskOfPage`)() as (path: string) => unknown
    for (const path of [
      new URL(taskOnDesk('https://next.tade.example', 'api/fix refunds/again')).pathname,
      new URL(taskOnDesk('https://next.tade.example', 'tade/ä#?%')).pathname,
      '/desk/tasks/api',
      '/desk/tasks/api/a%2Fb',
      '/desk/tasks/api/%E0%A4',
      '/',
    ])
      expect(taskOfPage(path), path).toBe(taskOfDeskPath(path))
    expect(page).toContain("void deskPage('talk', taskOfPage(page))")
    expect(page).toContain("async function deskPage(start = 'talk', task = null, returned = null)")
  })

  it('is served as the desk’s page at that address, and nothing else under it is', async () => {
    const server = await Server.open({
      home: tmp('tade-server-desk-tasks-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    const page = await fetch(taskOnDesk(url, 'api/fix refunds/again'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self'/)
    expect(await page.text()).toContain('<script type="module" src="/desk/desk.js">')
    for (const none of ['/desk/tasks/', '/desk/tasks/api', '/desk/tasks/%E0%A4%A/x'])
      expect((await fetch(`${url}${none}`)).status, none).toBe(404)
  })
})
