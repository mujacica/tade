import type { Button } from '@tade/integrations-core'
import { actionId } from './events.ts'

// What Tade says, as Slack draws it. Tade writes Markdown; Slack's `mrkdwn`
// is its own dialect (https://docs.slack.dev/messaging/formatting-message-text),
// so the few things that differ are turned into Slack's and everything else is
// left as written. `&`, `<` and `>` are escaped first, as Slack asks, so
// nobody's words become a mention or a link Tade did not make.

/** The most a section block's text may be; a longer message goes without its buttons' section. */
export const SECTION_MOST = 3_000

/** Markdown as Slack's mrkdwn. */
export function slackText(markdown: string): string {
  return markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_all, label: string, url: string) => `<${url}|${label}>`,
    )
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
}

/** A message's blocks: its words, then its buttons. None where it has no buttons. */
export function blocksOf(
  text: string,
  buttons: readonly Button[] | undefined,
): unknown[] | undefined {
  if (!buttons || buttons.length === 0) return undefined
  const words = text.length > SECTION_MOST ? `${text.slice(0, SECTION_MOST - 1)}…` : text
  return [
    { type: 'section', text: { type: 'mrkdwn', text: words } },
    {
      type: 'actions',
      elements: buttons.slice(0, 25).map((button, place) => ({
        type: 'button',
        text: { type: 'plain_text', text: button.label.slice(0, 75), emoji: true },
        action_id: actionId(button.action, place),
        value: button.value.slice(0, 2_000),
        ...(button.url ? { url: button.url } : {}),
        ...(button.style ? { style: button.style } : {}),
      })),
    },
  ]
}
