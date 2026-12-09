#!/usr/bin/env node
// Claude Code's shape, not Claude Code: a whole agent's worth of it, run in its
// place by the line its adapter writes, in a box's lane. Kept in this package,
// not a temporary folder, because a box is shown this harness's package
// read-only at the same path and nothing of this machine's it was not shown.
//
// It does what a real one does that Tade rests on, and says each as a line:
// where it works and on which branch; whether it was told Tade's agent prompt
// (`--append-system-prompt-file`); its hooks run on every event with the event
// on standard input; its tools listed and called through Tade's tool server
// (`--mcp-config`, which it starts as Claude Code does); a question put up in
// its lane (`AskUserQuestion`) answered by a key; a commit on its branch; and
// coming back on `--resume` to the conversation it wrote. Never a model: the
// words typed into it are its commands.
//
//   call <tool> <json>  — one of Tade's tools, through the tool server
//   begin <tool> <json> — the same, not waited for, so it can be given up
//   cancel              — the call begun given up, as Escape gives one up
//   skill <name>        — a skill it was given (`--plugin-dir`), read, and written to
//   ask                 — a question in its lane, answered by a key
//   commit              — a file written and committed on its branch
//   exit                — its turn ended, and it ends itself

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const after = (flag) => args[args.indexOf(flag) + 1]
const settings = JSON.parse(readFileSync(after('--settings'), 'utf8'))
const resumed = args.includes('--resume')
const session = resumed ? after('--resume') : after('--session-id')
const told = args.includes('--append-system-prompt-file')
  ? readFileSync(after('--append-system-prompt-file'), 'utf8')
  : ''
// Every file after `--mcp-config` until the next flag.
const mcpFiles = []
for (let at = args.indexOf('--mcp-config') + 1; at > 0 && at < args.length; at++) {
  if (args[at].startsWith('--')) break
  mcpFiles.push(args[at])
}
// Its opening is the one word no flag takes, last, at a first launch only (`LaunchSpec.opening`).
const VALUED = new Set([
  '--settings',
  '--permission-mode',
  '--model',
  '--effort',
  '--append-system-prompt-file',
  '--plugin-dir',
  '--session-id',
  '--resume',
  '--name',
])
let opening = null
for (let at = 0; at < args.length; at++) {
  if (args[at] === '--mcp-config') {
    while (at + 1 < args.length && !args[at + 1].startsWith('--')) at++
  } else if (VALUED.has(args[at])) at++
  else if (!args[at].startsWith('--')) opening = args[at]
}

const dir = `${process.env.CLAUDE_CONFIG_DIR}/projects/-box`
mkdirSync(dir, { recursive: true })
const transcript = `${dir}/${session}.jsonl`
const record = (line) => appendFileSync(transcript, `${JSON.stringify(line)}\n`)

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

const say = (line) => process.stdout.write(`${line}\r\n`)
const git = (...words) => execFileSync('git', words, { encoding: 'utf8' }).trim()

// --- Tade's tool server, started as Claude Code starts one ---
const servers = mcpFiles.flatMap((file) =>
  Object.values(JSON.parse(readFileSync(file, 'utf8')).mcpServers ?? {}),
)
const tade = servers[0]
const child = spawn(tade.command, tade.args ?? [], {
  env: { ...process.env, ...(tade.env ?? {}) },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const waiting = new Map()
let buffered = ''
child.stdout.setEncoding('utf8')
child.stdout.on('data', (text) => {
  buffered += text
  for (let at = buffered.indexOf('\n'); at >= 0; at = buffered.indexOf('\n')) {
    const line = buffered.slice(0, at)
    buffered = buffered.slice(at + 1)
    let message
    try {
      message = JSON.parse(line)
    } catch {
      continue
    }
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  }
})
let ids = 0
const request = (method, params) => {
  const id = ++ids
  const answer = new Promise((resolve) => waiting.set(id, resolve))
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  return { id, answer }
}
const rpc = (method, params) => request(method, params).answer
const callSaid = (tool, answer) => {
  const result = answer.result ?? {}
  const text = (result.content ?? []).map((one) => one.text).join('')
  say(`called:${tool}:${result.isError ? 'failed' : 'ok'}:${text.replace(/\s+/g, ' ')}`)
}
// The skills it was given, as Claude Code reads a plugin's: `<plugin>/skills/<name>/SKILL.md`.
const plugin = args.includes('--plugin-dir') ? after('--plugin-dir') : null
const skills =
  plugin && existsSync(join(plugin, 'skills')) ? readdirSync(join(plugin, 'skills')) : []
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
const listed = await rpc('tools/list', {})
const tools = (listed.result?.tools ?? []).map((one) => one.name)

// --- its first words ---
hook('SessionStart', { source: resumed ? 'resume' : 'startup', model: 'claude-sonnet-5-5' })
// Written at once: what a launch after this one resumes (Tade's launcher looks for it).
if (!existsSync(transcript)) record({ type: 'system', subtype: 'init', session_id: session })
say(`cwd:${process.cwd()}`)
say(`branch:${git('rev-parse', '--abbrev-ref', 'HEAD')}`)
say(`resumed:${resumed ? 'yes' : 'no'}`)
say(`told-task:${/Your task is [a-z0-9._-]+\/[a-z0-9._-]+/.test(told) ? 'yes' : 'no'}`)
say(`told-here:${told.includes(`of your own, ${process.cwd()}`) ? 'yes' : 'no'}`)
say(`tools:${tools.join(',')}`)
say(`skills:${skills.join(',')}`)

// --- what it is told, as keys ---
let asking = null
let begun = null
let line = ''
const turn = async (words) => {
  hook('UserPromptSubmit', { prompt: words })
  say(`got:${words}`)
  const [verb, ...rest] = words.split(' ')
  if (verb === 'call') {
    const [tool, ...input] = rest
    const answer = await rpc('tools/call', {
      name: tool,
      arguments: JSON.parse(input.join(' ') || '{}'),
    })
    callSaid(tool, answer)
  } else if (verb === 'begin') {
    const [tool, ...input] = rest
    const sent = request('tools/call', {
      name: tool,
      arguments: JSON.parse(input.join(' ') || '{}'),
    })
    begun = { id: sent.id, tool }
    void sent.answer.then((answer) => callSaid(tool, answer))
    say(`began:${tool}`)
  } else if (verb === 'cancel') {
    // Claude Code's own way of giving a call up: MCP's cancellation, by the request's id.
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: begun?.id, reason: 'Escape' } })}\n`,
    )
    say(`cancelled:${begun?.tool ?? 'nothing'}`)
    begun = null
  } else if (verb === 'skill') {
    const [name] = rest
    const file = join(plugin ?? '/nowhere', 'skills', name, 'SKILL.md')
    const body = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const told = body
      .split('\n')
      .find(
        (one) =>
          one.trim() !== '' && !one.startsWith('#') && !one.startsWith('---') && !one.includes(':'),
      )
    say(`skill:${name}:${told ?? 'none'}`)
    let writable = 'no'
    try {
      appendFileSync(file, 'changed in the box\n')
      writable = 'yes'
    } catch {}
    say(`skill-writable:${writable}`)
  } else if (verb === 'ask') {
    const input = {
      questions: [
        {
          question: 'Which colour should the button be?',
          header: 'Colour',
          multiSelect: false,
          options: [
            { label: 'red', description: 'warm' },
            { label: 'blue', description: 'cool' },
          ],
        },
      ],
    }
    asking = { id: 'toolu_ask_1', input }
    hook('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: asking.id, tool_input: input })
    // It is drawn now, which is what a key needs.
    hook('Notification', {
      notification_type: 'permission_prompt',
      message: 'Claude needs your answer',
    })
    say('asked:Which colour should the button be?')
    return
  } else if (verb === 'commit') {
    writeFileSync(join(process.cwd(), 'from-the-box.txt'), 'made in a box\n')
    git('add', 'from-the-box.txt')
    git('commit', '--quiet', '-m', 'From the box')
    say(`committed:${git('rev-parse', 'HEAD')}`)
  } else if (verb === 'exit') {
    hook('Stop', { last_assistant_message: 'bye' })
    say('bye')
    child.kill()
    process.exit(0)
  }
  hook('Stop', { last_assistant_message: 'done' })
}

const answered = (key) => {
  const { id, input } = asking
  asking = null
  const picked = input.questions[0].options[Number(key) - 1]?.label ?? 'nothing'
  say(`chose:${picked}`)
  hook('PostToolUse', {
    tool_name: 'AskUserQuestion',
    tool_use_id: id,
    tool_input: input,
    tool_response: { answers: { [input.questions[0].question]: picked } },
  })
  hook('Stop', { last_assistant_message: `going with ${picked}` })
}

if (process.stdin.isTTY) process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
// Its opening is its first turn, as the words it was launched with.
let busy = opening ? turn(opening) : Promise.resolve()
process.stdin.on('data', (typed) => {
  // A paste arrives inside its markers, and Enter after it.
  const keys = typed.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '')
  for (const key of keys) {
    if (key === '\x03') process.exit(130)
    if (asking && /[1-9]/.test(key)) {
      answered(key)
      continue
    }
    if (key === '\r' || key === '\n') {
      const words = line.trim()
      line = ''
      if (words) busy = busy.then(() => turn(words))
    } else line += key
  }
})
