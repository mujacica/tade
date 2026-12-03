import { mintOwner } from '../src/owner.ts'
import { type Answer, ask, type Running } from './harness.ts'

/** A read by another machine's own link, at this machine's own door. */
export const AT = {
  async owner(one: Running, path: string): Promise<Answer> {
    const port = Number(one.host.split(':')[1])
    const owner = await mintOwner(one.home, { port, label: 'mac', from: '' }, Date.now())
    return ask(one, path, { headers: { host: owner.host, cookie: `tade_away=${owner.cookie}` } })
  },
}
