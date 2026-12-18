// A vendor's binary, as the node's tests stand one in (`vendor.ts`): it speaks the supervision
// channel a harness does — the run's socket, one signal a line — makes one Messages call to its
// base URL with its route's credential (a key, or a subscription's token as a bearer), says what it
// spent, and echoes back what is typed. A line typed as `turn: …` is a turn of its own.
import { connect } from 'node:net'

const run = process.env.TADE_RUN_ID
const channel = connect(process.env.TADE_RUN_SOCKET)
await new Promise((resolve, reject) => {
  channel.once('connect', resolve)
  channel.once('error', reject)
})
const say = (signal) => channel.write(`${JSON.stringify({ run, at: Date.now(), ...signal })}\n`)

say({ type: 'started', sessionId: null, model: 'claude-sonnet-5-5' })
console.log(`sandbox: ${process.env.IS_SANDBOX}`)

async function turn(prompt) {
  say({ type: 'turn_started' })
  const auth = process.env.CLAUDE_CODE_OAUTH_TOKEN
    ? { authorization: `Bearer ${process.env.CLAUDE_CODE_OAUTH_TOKEN}` }
    : { 'x-api-key': process.env.ANTHROPIC_API_KEY ?? '' }
  try {
    const res = await fetch(`${process.env.ANTHROPIC_BASE_URL}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...auth },
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        max_tokens: 8,
        // A binary's own turn offers its tools, as a title or a summary asked on the side does not.
        tools: [{ name: 'bash', input_schema: { type: 'object' } }],
        messages: [{ role: 'user', content: prompt }],
      }),
    })
    const reply = await res.json()
    const said = reply.content?.[0]?.text ?? JSON.stringify(reply).slice(0, 200)
    console.log(`answer: ${said}`)
    if (reply.usage) {
      const input = reply.usage.input_tokens ?? 0
      const output = reply.usage.output_tokens ?? 0
      say({ type: 'usage', model: reply.model, input, output, tokens: input + output })
    }
    say({ type: 'turn_done', status: 'ok' })
  } catch (cause) {
    console.log(`failed: ${cause.message}`)
    say({ type: 'turn_done', status: 'error', reason: cause.message })
  }
}

await turn(process.argv.at(-1) ?? '')
process.stdin.setEncoding('utf8')
process.stdin.on('data', async (typed) => {
  for (const line of typed.split(/\r|\n/)) {
    if (!line) continue
    console.log(`got:${line}`)
    if (line.startsWith('turn: ')) await turn(line.slice(6))
  }
})
