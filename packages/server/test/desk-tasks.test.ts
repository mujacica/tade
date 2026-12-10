import { describe, expect, it } from 'vitest'
import { taskOfDeskPath, taskOnDesk } from '../src/desk-tasks.ts'

// A task's own page on the desk: the address a boxed commit's `Tade-Session:`
// names (design §8.3), and the task read back out of it as the desk is asked.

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
})
