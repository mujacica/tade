// Notion's internal connection, as the config keeps it: a key of the notion
// extension (`extensions.notion.<key>`), beside the verification token its
// webhook deliveries are checked with (`HOOK_SECRETS.notion`). The extension
// declares it and the server's Setup page writes it, through this one table,
// so the two can never name a different key (design §5.5, §10.2 step 10).
//
// **The environment always wins** (`findSecret`): the variable first, then the
// config.

/** Where the internal connection's token is kept, and the variable that wins over it. */
export const NOTION_CONNECTION = {
  extension: 'notion',
  key: 'token',
  env: ['NOTION_TOKEN'],
  means:
    'the token of the Notion internal connection (Notion › Settings › Connections › Develop or manage integrations): it reads exactly the pages and databases you share with it, and writes a page only when you ask to save one',
} as const
