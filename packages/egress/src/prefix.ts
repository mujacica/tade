import { createHash } from 'node:crypto'
import type { UsageShape } from './usage.ts'

// What a call's cache can be keyed on: the model, the instructions and the
// tools, in the order and bytes they were sent (design §12.5, junior's
// request-prefix attributes). A prompt cache is a prefix of the request, so
// two calls of one task with the same prefix should read each other's cache,
// and a task whose prefix changes from one call to the next pays for the
// whole prompt again. The hash is written on the call's `usage` row and its
// span, so the fold that diagnoses the cache (`@tade/core`'s `cacheFrom`) and
// a Sentry alert can both see it change — never what the prefix said.
//
// The messages are left out on purpose: they grow every turn, and a prefix
// that included them would change on every call and say nothing.

/** The fields of each request shape that are its stable prefix, in the order a provider caches them. */
const PREFIX_FIELDS: Readonly<Record<UsageShape, readonly string[]>> = {
  // Anthropic caches tools, then system, then messages.
  anthropic: ['model', 'tools', 'system'],
  // Chat completions put the instructions in the first messages, as `system`
  // (or `developer`) ones: those, and the tools.
  'openai-chat': ['model', 'tools'],
  // Responses carry them as `instructions`.
  'openai-responses': ['model', 'tools', 'instructions'],
}

/** How many hex characters of the hash are kept: enough to tell prefixes apart, short on a span. */
export const PREFIX_HEX = 16

/**
 * The prefix hash of a request body, or null for one that is not a JSON
 * object (the upstream's to refuse) or that has nothing a cache could key on.
 */
export function prefixOf(shape: UsageShape, body: Buffer | string): string | null {
  let request: unknown
  try {
    request = JSON.parse(typeof body === 'string' ? body : body.toString('utf8'))
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause
    return null
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) return null
  const fields = request as Record<string, unknown>
  const parts: unknown[] = PREFIX_FIELDS[shape].map((key) => fields[key] ?? null)
  if (shape === 'openai-chat' && Array.isArray(fields.messages)) {
    const leading: unknown[] = []
    for (const message of fields.messages) {
      const role = (message as { role?: unknown } | null)?.role
      if (role !== 'system' && role !== 'developer') break
      leading.push(message)
    }
    parts.push(leading)
  }
  if (parts.slice(1).every((part) => part === null || (Array.isArray(part) && !part.length)))
    return null
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, PREFIX_HEX)
}
