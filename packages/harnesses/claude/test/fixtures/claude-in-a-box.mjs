#!/usr/bin/env node
// Claude Code's shape, not Claude Code: run in its place by the line its
// adapter writes, in a box's lane. Kept in this package, not a temporary
// folder, because a box is shown this harness's package read-only at the same
// path (its hook runs from it) and nothing of this machine's that it was not
// shown — so a gVisor box finds it too.
//
// It does what supervision rests on: reads the settings it was launched with,
// takes its key from their `apiKeyHelper` (or its subscription's token from
// its environment), runs their hooks with each event on standard input, makes
// one Messages call to its base URL, writes what it spent to its transcript —
// then echoes back what is typed. Never a real model: the base URL is the
// box's relay, which reaches a fake provider in the test that starts it.
import { execSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const after = (flag) => args[args.indexOf(flag) + 1]
const settings = JSON.parse(readFileSync(after('--settings'), 'utf8'))
const session = after('--session-id') ?? after('--resume')
const prompt = args.at(-1)
const dir = `${process.env.CLAUDE_CONFIG_DIR}/projects/-box`
mkdirSync(dir, { recursive: true })
const transcript = `${dir}/${session}.jsonl`
const hook = (name, more) => {
  for (const one of settings.hooks[name] ?? [])
    for (const h of one.hooks)
      spawnSync('sh', ['-c', h.command], {
        input: JSON.stringify({
          hook_event_name: name,
          session_id: session,
          transcript_path: transcript,
          cwd: process.cwd(),
          ...more,
        }),
      })
}
hook('SessionStart', { source: 'startup', model: 'claude-sonnet-5-5' })
hook('UserPromptSubmit', { prompt })
const auth = settings.apiKeyHelper
  ? { 'x-api-key': execSync(settings.apiKeyHelper, { encoding: 'utf8' }) }
  : { authorization: `Bearer ${process.env.CLAUDE_CODE_OAUTH_TOKEN}` }
const res = await fetch(`${process.env.ANTHROPIC_BASE_URL}/v1/messages`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...auth },
  body: JSON.stringify({
    model: 'claude-sonnet-5-5',
    max_tokens: 8,
    messages: [{ role: 'user', content: prompt }],
  }),
}).catch((e) => {
  console.log(`failed: ${e.message}`)
  process.exit(1)
})
const text = await res.text()
const said = text.includes('ok from the fake') ? 'ok from the fake' : text.slice(0, 200)
const reply = JSON.parse(text)
if (reply.usage)
  appendFileSync(
    transcript,
    `${JSON.stringify({ type: 'assistant', message: { id: reply.id, model: reply.model, usage: reply.usage } })}\n`,
  )
console.log(`answer: ${said}`)
hook('Stop', { last_assistant_message: said })
process.stdin.setEncoding('utf8')
process.stdin.on('data', (typed) => {
  for (const line of typed.split(/\r|\n/)) if (line) console.log(`got:${line}`)
})
