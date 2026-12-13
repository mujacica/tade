// Confluence Cloud, as the config keeps it: three keys of the confluence
// extension (`extensions.confluence.<key>`) — the site, the Atlassian account
// it reads as, and that account's API token. The extension declares them and
// anything that writes them (the server's Setup page) reads this one table, so
// the two can never name a different key (design §5.5, phase 7).
//
// **The environment always wins**: the variable first, then the config — for
// the token by `findSecret`, and for the site and the account by the extension,
// which reads them the same way.

/** Where Confluence's site, account and API token are kept, and the variables that win over them. */
export const CONFLUENCE_CONNECTION = {
  extension: 'confluence',
  site: {
    key: 'site',
    env: ['CONFLUENCE_SITE'],
    means:
      'the Confluence Cloud site to read, as its address (https://acme.atlassian.net) or its name (acme)',
  },
  email: {
    key: 'email',
    env: ['CONFLUENCE_EMAIL'],
    means:
      'the email of the Atlassian account Tade reads Confluence as: it reads exactly the pages that account may read',
  },
  token: {
    key: 'token',
    env: ['CONFLUENCE_API_TOKEN'],
    means:
      'an API token of that account (id.atlassian.com › Security › API tokens): it reads the pages the account may read, and writes a page only when you ask to save one',
  },
} as const
