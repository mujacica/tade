import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { storePath } from '../src/record.ts'
import { aQuestion, aTurn, aWrite, stored } from './stored.ts'

const runDir = tmp('tdur-')

// On a PATH with no `claude`, in a home of its own: the suite asks nothing of a real Claude Code,
// and must not read anybody's sign-in or conversations.
testHarness('durable', {
  make: () =>
    new DurableAdapter({
      runDir,
      home: tmp('tade-durable-home-'),
      env: { PATH: tmp('tade-durable-empty-path-') },
    }),
  cwd: () => tmp('tade-durable-cwd-'),
  // Its work is read out of its Pi Durable store, so the store is what is written: a real
  // Harness on the faux provider, one turn now and one more when the suite asks.
  // Each Harness is closed once its turn is stored, as a host lets go of a store, so nothing is
  // left running when the suite does not ask for more.
  worked: async (task, cwd) => {
    const store = storePath(runDir, task)
    const first = await stored(store, cwd, [
      ...aTurn('first', 'It said first.'),
      ...aQuestion('q1', 'Going with A.'),
    ])
    await first.turn('check first')
    await first.asked('ask me', 'A')
    await first.close()
    return {
      async grow() {
        const second = await stored(store, cwd, aTurn('second', 'It said second.'))
        await second.turn('check second')
        await second.close()
      },
    }
  },
  // Which files it wrote is read out of the same store: a turn of pi's own `write` that worked.
  wroteIn: async (task, cwd, file) => {
    const one = await stored(storePath(runDir, task), cwd, aWrite('w1', file))
    await one.turn(`write ${file}`)
    await one.close()
  },
})
