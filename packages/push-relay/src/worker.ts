import { type Env, makeRelay } from './relay.ts'

// What Cloudflare runs (`wrangler.jsonc`): the relay, and the one object it remembers in.

export { Gate } from './gate.ts'

const relay = makeRelay()

export default { fetch: (request: Request, env: Env): Promise<Response> => relay(request, env) }
