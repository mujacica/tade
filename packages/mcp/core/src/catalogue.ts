import { prefixFor, toolName } from './naming.ts'
import type { AuthKind, ServerScope } from './port.ts'

// The servers Tade knows about, listed and off.
//
// It ships in code, the way `BUILTIN_EXTENSIONS` does, and not as files
// written into everybody's home: a catalogue in the home cannot be corrected
// by an upgrade, and a stale entry pointing at a moved package is worse than
// no entry at all. What a person writes in `mcp.servers.<name>` and what is
// here are merged by name — the catalogue fills in what they did not write —
// and a name they wrote a `command` for is theirs from then on.
//
// What earns a place: it is widely used; what Tade starts is a program a
// person installs rather than code fetched at every start; it needs at most a
// token; what it does fits in one line; and it does not duplicate something
// Tade already does better through a port of its own.
//
// Deliberately not here, each for a reason worth saying out loud:
//
//   filesystem — agents already have better file tools, and it hands a third
//     party a writable handle Tade's gate can see the call to but not the
//     effect of.
//   fetch — it turns any URL into text a model reads, which is the widest
//     prompt-injection surface there is, on a machine that also has your
//     keys. A person may declare it; Tade will not suggest it.
//   git — Tade *is* what knows about git here, through `--porcelain=v2` and
//     the `Forge` port, and a second opinion about what is committed is
//     exactly the drift `commit_seen` exists to stop.
//   anything whose only sign-in is a browser flow — listed with the sentence
//     about tokens, rather than shipped as an entry that cannot work.
//   That last reason went away when `auth: 'oauth'` landed: a server whose
//     only sign-in is a browser flow is now an entry like any other, off
//     until a person turns it on and signs in.

/** One server Tade knows about: everything but whether somebody wants it. */
export interface CatalogueEntry {
  name: string
  title: string
  /** What it is, in a line. */
  description: string
  /** What somebody is doing when they reach for it, as the Extensions page says it. */
  workflow: readonly string[]
  transport: string
  command?: string
  args?: readonly string[]
  url?: string
  env?: Readonly<Record<string, string>>
  header?: Readonly<Record<string, string>>
  auth?: AuthKind
  authName?: string
  /**
   * The word before the credential in the `Authorization` header, when the
   * vendor names its own scheme rather than `Bearer` (`Sentry-Bearer`).
   */
  authScheme?: string
  /** The environment variables its credential has always been read from, in order. */
  variables?: readonly string[]
  scope?: ServerScope
  /** The line a person runs to get the program. Shown, and run in a lane they watch. */
  install?: string
  /** What is true about it that nobody would guess, said on its page. */
  note?: string
  /**
   * The tools it may call, by the names the vendor publishes them under.
   * Absent means every tool it offers. Where a person wrote `tools` of their
   * own, theirs wins and this is not read; where they wrote none, the
   * catalogue fills the allow-list in (`declare.ts`).
   */
  tools?: readonly string[]
  /**
   * Which of its tools only read, by the same names. **Shown, and only
   * shown** to everybody who calls a tool: no approval is skipped because a
   * tool is on this list, and loosening a tier on it is a decision for the
   * person, not for the catalogue.
   *
   * One reader enforces it, and only ever to narrow: the `mcp.poll` watch,
   * which calls a server on a clock with nobody watching, may call nothing
   * that is not on it (`pollProblem`).
   */
  reads?: readonly string[]
}

/**
 * The catalogue.
 *
 * Every address here is the one its vendor published when the entry was
 * written, and nothing in the suite can check that it still answers — the
 * tests are offline, on purpose. What proves an entry is a person turning it
 * on and Tade dialling it, which is why nothing here is on.
 */
export const CATALOGUE: readonly CatalogueEntry[] = [
  {
    name: 'github',
    title: 'GitHub',
    description: 'Issues, pull requests and code search on GitHub.',
    workflow: [
      'Ask about an issue or a pull request by number and get what it actually says.',
      'Search code across the repositories a token can see, without cloning them.',
      "Tade's own review path is the Forge port; this is for what that deliberately does not do.",
    ],
    transport: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    auth: 'bearer',
    variables: ['GITHUB_MCP_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'],
    // The tools as the vendor publishes them: github/github-mcp-server's README
    // (https://github.com/github/github-mcp-server, "Tools" and the remote server's
    // additional tools), each tool's read-only mark being its source's own
    // ReadOnlyHint annotation. Read 2026-12-20; a tool the vendor adds later
    // shows as dropped on the page rather than offered.
    tools: [
      'actions_get',
      'actions_list',
      'actions_run_trigger',
      'add_comment_to_pending_review',
      'add_issue_comment',
      'add_issue_comment_reaction',
      'add_issue_reaction',
      'add_pull_request_review_comment',
      'add_pull_request_review_comment_reaction',
      'add_reply_to_pull_request_comment',
      'add_sub_issue',
      'assign_copilot_to_issue',
      'assign_copilot_to_issue_with_intent',
      'create_branch',
      'create_gist',
      'create_issue',
      'create_or_update_file',
      'create_pull_request',
      'create_pull_request_review',
      'create_pull_request_with_copilot',
      'create_repository',
      'create_repository_ruleset',
      'custom_properties_read',
      'custom_properties_write',
      'delete_file',
      'delete_pending_pull_request_review',
      'delete_repository',
      'discussion_comment_write',
      'dismiss_notification',
      'enable_pull_request_auto_merge',
      'find_duplicate',
      'fork_repository',
      'get_code_quality_finding',
      'get_code_scanning_alert',
      'get_commit',
      'get_copilot_space',
      'get_dependabot_alert',
      'get_discussion',
      'get_discussion_comments',
      'get_file_blame',
      'get_file_contents',
      'get_gist',
      'get_global_security_advisory',
      'get_job_logs',
      'get_label',
      'get_latest_release',
      'get_me',
      'get_notification_details',
      'get_release_by_tag',
      'get_repository_tree',
      'get_secret_scanning_alert',
      'get_tag',
      'get_team_members',
      'get_teams',
      'github_support_docs_search',
      'issue_dependency_read',
      'issue_dependency_write',
      'issue_read',
      'issue_write',
      'label_write',
      'list_branches',
      'list_code_quality_findings',
      'list_code_scanning_alerts',
      'list_commits',
      'list_copilot_spaces',
      'list_dependabot_alerts',
      'list_discussion_categories',
      'list_discussions',
      'list_gists',
      'list_global_security_advisories',
      'list_issue_fields',
      'list_issue_types',
      'list_issues',
      'list_label',
      'list_notifications',
      'list_org_repository_security_advisories',
      'list_pull_requests',
      'list_releases',
      'list_repository_collaborators',
      'list_repository_security_advisories',
      'list_secret_scanning_alerts',
      'list_starred_repositories',
      'list_tags',
      'manage_notification_subscription',
      'manage_repository_notification_subscription',
      'mark_all_notifications_read',
      'merge_pull_request',
      'projects_get',
      'projects_list',
      'projects_write',
      'pull_request_read',
      'pull_request_review_write',
      'push_files',
      'remove_issue_comment_reaction',
      'remove_issue_reaction',
      'remove_pull_request_review_comment_reaction',
      'remove_sub_issue',
      'repository_ruleset_read',
      'reprioritize_sub_issue',
      'request_copilot_review',
      'request_pull_request_reviewers',
      'resolve_review_thread',
      'search_code',
      'search_commits',
      'search_issues',
      'search_orgs',
      'search_pull_requests',
      'search_repositories',
      'search_users',
      'set_issue_fields',
      'star_repository',
      'sub_issue_write',
      'submit_pending_pull_request_review',
      'ui_get',
      'unresolve_review_thread',
      'unstar_repository',
      'update_code_scanning_alert',
      'update_dependabot_alert',
      'update_gist',
      'update_issue_assignees',
      'update_issue_comment',
      'update_issue_labels',
      'update_issue_state',
      'update_issue_status',
      'update_issue_type',
      'update_pull_request',
      'update_pull_request_branch',
      'update_pull_request_draft_state',
      'update_secret_scanning_alert',
    ],
    reads: [
      'actions_get',
      'actions_list',
      'custom_properties_read',
      'find_duplicate',
      'get_code_quality_finding',
      'get_code_scanning_alert',
      'get_commit',
      'get_copilot_space',
      'get_dependabot_alert',
      'get_discussion',
      'get_discussion_comments',
      'get_file_blame',
      'get_file_contents',
      'get_gist',
      'get_global_security_advisory',
      'get_job_logs',
      'get_label',
      'get_latest_release',
      'get_me',
      'get_notification_details',
      'get_release_by_tag',
      'get_repository_tree',
      'get_secret_scanning_alert',
      'get_tag',
      'get_team_members',
      'get_teams',
      'github_support_docs_search',
      'issue_dependency_read',
      'issue_read',
      'list_branches',
      'list_code_quality_findings',
      'list_code_scanning_alerts',
      'list_commits',
      'list_copilot_spaces',
      'list_dependabot_alerts',
      'list_discussion_categories',
      'list_discussions',
      'list_gists',
      'list_global_security_advisories',
      'list_issue_fields',
      'list_issue_types',
      'list_issues',
      'list_label',
      'list_notifications',
      'list_org_repository_security_advisories',
      'list_pull_requests',
      'list_releases',
      'list_repository_collaborators',
      'list_repository_security_advisories',
      'list_secret_scanning_alerts',
      'list_starred_repositories',
      'list_tags',
      'projects_get',
      'projects_list',
      'pull_request_read',
      'repository_ruleset_read',
      'search_code',
      'search_commits',
      'search_issues',
      'search_orgs',
      'search_pull_requests',
      'search_repositories',
      'search_users',
      'ui_get',
    ],
    note: 'Reviews, checks and merges are the Forge port’s, not this server’s.',
  },
  {
    name: 'sentry',
    title: 'Sentry (MCP)',
    description: 'Errors, traces and releases in Sentry, as its own server answers them.',
    workflow: [
      'Ask about an issue, a trace or a release in your own words.',
      'Reach the parts of Sentry the Sentry extension does not cover.',
    ],
    transport: 'http',
    url: 'https://mcp.sentry.dev/mcp',
    // Sign-in is the vendor's OAuth flow in the browser, which is what
    // https://mcp.sentry.dev and getsentry/sentry-mcp's README document for
    // the hosted server (https://github.com/getsentry/sentry-mcp, "Remote with
    // an Explicit Sentry Token"). `Bearer` is reserved there for MCP OAuth
    // access tokens, so the old plain-bearer entry with SENTRY_MCP_TOKEN /
    // SENTRY_AUTH_TOKEN was a credential the server would not take. The
    // vendor's other way in is a Sentry user auth token as an
    // `Authorization: Sentry-Bearer …` header — declare that yourself with
    // `auth: bearer` and `auth_scheme: Sentry-Bearer`.
    auth: 'oauth',
    // The tools as the vendor publishes them: getsentry/sentry-mcp's tool
    // catalog (https://github.com/getsentry/sentry-mcp, packages/mcp-core/src/tools),
    // each tool's read-only mark being its own readOnlyHint annotation (the
    // search_* tools share one). Read 2026-12-20; the hosted server at
    // https://mcp.sentry.dev/mcp gates them by skill, so this list is the
    // whole set it can offer.
    tools: [
      'add_issue_note',
      'add_team_to_project',
      'analyze_issue_with_seer',
      'approve_snapshot',
      'create_alert_rule',
      'create_dashboard',
      'create_dsn',
      'create_explore_saved_query',
      'create_metric_monitor',
      'create_monitor',
      'create_project',
      'create_team',
      'create_uptime_monitor',
      'delete_alert_rule',
      'delete_dashboard',
      'delete_metric_monitor',
      'delete_monitor_environment',
      'delete_uptime_monitor',
      'execute_sentry_tool',
      'find_alert_rules',
      'find_dashboards',
      'find_dropped_events',
      'find_dsns',
      'find_inbox_items',
      'find_metric_monitors',
      'find_monitors',
      'find_organizations',
      'find_project_members',
      'find_projects',
      'find_related_issues',
      'find_releases',
      'find_teams',
      'find_uptime_monitors',
      'get_agent_conversation_details',
      'get_alert_options',
      'get_alert_rule',
      'get_dashboard_details',
      'get_doc',
      'get_event_attachment',
      'get_event_stacktrace',
      'get_explore_saved_query',
      'get_issue_activity',
      'get_issue_breadcrumbs',
      'get_issue_details',
      'get_issue_tag_values',
      'get_issue_user_reports',
      'get_latest_base_snapshot',
      'get_metric_monitor_details',
      'get_monitor_details',
      'get_profile',
      'get_profile_details',
      'get_release_details',
      'get_replay_details',
      'get_sentry_mcp_info',
      'get_sentry_resource',
      'get_snapshot',
      'get_snapshot_image',
      'get_span_details',
      'get_trace_details',
      'get_uptime_monitor_details',
      'link_issue',
      'onboarding_status_update',
      'remove_team_from_project',
      'render_issue_chart',
      'render_sentry_chart',
      'search_agent_conversations',
      'search_agent_names',
      'search_attributes',
      'search_docs',
      'search_errors',
      'search_events',
      'search_issue_events',
      'search_issues',
      'search_logs',
      'search_metrics',
      'search_profiles',
      'search_replays',
      'search_sentry_tools',
      'search_traces',
      'submit_feedback_to_sentry_team',
      'unlink_issue',
      'update_alert_rule',
      'update_attribute',
      'update_dashboard',
      'update_dsn',
      'update_explore_saved_query',
      'update_issue',
      'update_metric_monitor',
      'update_project',
      'update_uptime_monitor',
      'whoami',
    ],
    reads: [
      'find_alert_rules',
      'find_dashboards',
      'find_dropped_events',
      'find_dsns',
      'find_inbox_items',
      'find_metric_monitors',
      'find_monitors',
      'find_organizations',
      'find_project_members',
      'find_projects',
      'find_related_issues',
      'find_releases',
      'find_teams',
      'find_uptime_monitors',
      'get_agent_conversation_details',
      'get_alert_options',
      'get_alert_rule',
      'get_dashboard_details',
      'get_doc',
      'get_event_attachment',
      'get_event_stacktrace',
      'get_explore_saved_query',
      'get_issue_activity',
      'get_issue_breadcrumbs',
      'get_issue_details',
      'get_issue_tag_values',
      'get_issue_user_reports',
      'get_latest_base_snapshot',
      'get_metric_monitor_details',
      'get_monitor_details',
      'get_profile',
      'get_profile_details',
      'get_release_details',
      'get_replay_details',
      'get_sentry_mcp_info',
      'get_sentry_resource',
      'get_snapshot',
      'get_snapshot_image',
      'get_span_details',
      'get_trace_details',
      'get_uptime_monitor_details',
      'render_issue_chart',
      'render_sentry_chart',
      'search_agent_conversations',
      'search_agent_names',
      'search_attributes',
      'search_docs',
      'search_errors',
      'search_events',
      'search_issue_events',
      'search_issues',
      'search_logs',
      'search_metrics',
      'search_profiles',
      'search_replays',
      'search_sentry_tools',
      'search_traces',
      'whoami',
    ],
    note: 'Not the Sentry extension: that one is `sentry`, this is `mcp-sentry`.',
  },
  {
    name: 'context7',
    title: 'Context7',
    description: "A library's current documentation, looked up by name and version.",
    workflow: [
      'Ask what a library’s API is now, rather than what a model remembers it being.',
      'Hand an agent the documentation for the version the project actually pins.',
    ],
    transport: 'http',
    url: 'https://mcp.context7.com/mcp',
    auth: 'bearer',
    variables: ['CONTEXT7_API_KEY'],
  },
  {
    name: 'notion',
    title: 'Notion',
    description: 'Pages and databases in Notion.',
    workflow: [
      'Read the page a decision was written on, without leaving what you are doing.',
      'Look something up in a database your team keeps.',
    ],
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    auth: 'bearer',
    variables: ['NOTION_TOKEN', 'NOTION_API_KEY'],
    // The tools as the vendor publishes them: Notion's MCP guides
    // (https://developers.notion.com/guides/mcp/mcp-supported-tools and the
    // seven category pages beside it). Read 2026-12-20; read-only is judged
    // from the vendor's own description of what each tool does.
    tools: [
      'notion-calendar-cancel-events',
      'notion-calendar-create-events',
      'notion-calendar-list-calendar-resources',
      'notion-calendar-list-calendars',
      'notion-calendar-list-contacts',
      'notion-calendar-list-coworkers-events',
      'notion-calendar-list-events',
      'notion-calendar-update-events',
      'notion-connector-search',
      'notion-convert-page-to-skill',
      'notion-create-attachment',
      'notion-create-comment',
      'notion-create-database',
      'notion-create-file-upload',
      'notion-create-folder',
      'notion-create-pages',
      'notion-create-suggested-edit',
      'notion-create-view',
      'notion-delete-comment',
      'notion-delete-databases',
      'notion-delete-pages',
      'notion-download-attachment',
      'notion-download-skill',
      'notion-duplicate-page',
      'notion-fetch',
      'notion-get-async-task',
      'notion-get-comments',
      'notion-get-enabled-skills',
      'notion-get-file-content',
      'notion-get-file-download-urls',
      'notion-get-groups',
      'notion-get-self',
      'notion-get-session-status',
      'notion-get-suggested-edit',
      'notion-get-teams',
      'notion-get-tool-access',
      'notion-get-users',
      'notion-get-version-changes',
      'notion-list-page-backlinks',
      'notion-list-pages',
      'notion-list-session-events',
      'notion-memory-search',
      'notion-move-pages',
      'notion-query-data-sources',
      'notion-query-meeting-notes',
      'notion-query-sessions',
      'notion-read-session-event',
      'notion-resolve-suggested-edit',
      'notion-restore-pages',
      'notion-restore-version',
      'notion-search',
      'notion-search-agents',
      'notion-search-sessions',
      'notion-send-message-to-session',
      'notion-set-comment-reaction',
      'notion-set-discussion-resolved',
      'notion-spawn-session',
      'notion-stop-session',
      'notion-update-comment',
      'notion-update-data-source',
      'notion-update-enabled-skills',
      'notion-update-folder',
      'notion-update-page',
      'notion-update-view',
      'notion-upload-skill',
      'notion-view-version',
      'notion-wait-session',
    ],
    reads: [
      'notion-calendar-list-calendar-resources',
      'notion-calendar-list-calendars',
      'notion-calendar-list-contacts',
      'notion-calendar-list-coworkers-events',
      'notion-calendar-list-events',
      'notion-connector-search',
      'notion-download-attachment',
      'notion-download-skill',
      'notion-fetch',
      'notion-get-async-task',
      'notion-get-comments',
      'notion-get-enabled-skills',
      'notion-get-file-content',
      'notion-get-file-download-urls',
      'notion-get-groups',
      'notion-get-self',
      'notion-get-session-status',
      'notion-get-suggested-edit',
      'notion-get-teams',
      'notion-get-tool-access',
      'notion-get-users',
      'notion-get-version-changes',
      'notion-list-page-backlinks',
      'notion-list-pages',
      'notion-list-session-events',
      'notion-memory-search',
      'notion-query-data-sources',
      'notion-query-meeting-notes',
      'notion-query-sessions',
      'notion-read-session-event',
      'notion-search',
      'notion-search-agents',
      'notion-search-sessions',
      'notion-view-version',
      'notion-wait-session',
    ],
  },
  {
    name: 'grafana',
    title: 'Grafana',
    description: 'Dashboards, queries and alerts in Grafana.',
    workflow: [
      'Ask what a dashboard is showing right now, without opening it.',
      'Run a query against the data behind a panel while working on what it measures.',
    ],
    transport: 'http',
    url: 'https://your-grafana/api/plugins/grafana-mcp-app/resources/mcp',
    auth: 'bearer',
    variables: ['GRAFANA_API_KEY', 'GRAFANA_TOKEN'],
    note: 'The URL here is a shape to fill in with your own Grafana.',
  },
  {
    name: 'cloudflare',
    title: 'Cloudflare',
    description: 'Workers, DNS records and logs on Cloudflare.',
    workflow: [
      'Ask what a worker is doing, or what its logs said, while changing it.',
      'Read a zone’s DNS without leaving what you are doing.',
    ],
    transport: 'http',
    // The /sse address answers 410 Gone: the vendor moved the server to
    // /mcp (streamable HTTP), which wants the OAuth browser flow. See the
    // workers-observability README
    // (https://github.com/cloudflare/mcp-server-cloudflare,
    // apps/workers-observability), which says the retired /sse URL returns
    // 410 pointing at /mcp.
    url: 'https://observability.mcp.cloudflare.com/mcp',
    auth: 'oauth',
    // The tools as the vendor publishes them: the workers-observability
    // server's README (https://github.com/cloudflare/mcp-server-cloudflare,
    // apps/workers-observability, "Available Tools"), re-read 2026-12-20
    // against the /mcp server the entry now points at: the same three, and
    // all three only query or discover, so all three read. The README also
    // marks this server deprecated in favour of the Cloudflare API MCP
    // server at https://mcp.cloudflare.com/mcp, which covers the whole API.
    tools: ['observability_keys', 'observability_values', 'query_worker_observability'],
    reads: ['observability_keys', 'observability_values', 'query_worker_observability'],
    note: 'Cloudflare runs a server per product; this is the observability one, which the vendor marks deprecated in favour of its API MCP server.',
  },
  {
    name: 'cloudflare-api',
    title: 'Cloudflare API',
    description: 'The whole Cloudflare API: workers, DNS, zones, accounts and logs.',
    workflow: [
      'Ask what a worker, a zone or an account is doing, without opening the dashboard.',
      'Change a DNS record or a worker setting while working on the thing that uses it.',
    ],
    transport: 'http',
    url: 'https://mcp.cloudflare.com/mcp',
    auth: 'oauth',
    // The vendor's own server, at the address its discovery document names:
    // https://mcp.cloudflare.com/.well-known/oauth-authorization-server
    // (read 2026-12-20: authorization code with PKCE, dynamic client
    // registration at /register, and refresh tokens). No tool list is written
    // here because none can be read without signing in; every tool it offers
    // is offered, and `tools` narrows them.
    note: 'Sign-in is Cloudflare’s OAuth flow in the browser. This is the server the observability entry’s vendor page points at.',
  },
  {
    name: 'linear',
    title: 'Linear',
    description: 'Issues, projects and cycles in Linear.',
    workflow: [
      'Ask about an issue by its identifier and get what it actually says.',
      'Look up what a team is working on while working on the code behind it.',
    ],
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    auth: 'oauth',
    // https://mcp.linear.app/.well-known/oauth-authorization-server (read
    // 2026-12-20: authorization code with PKCE, dynamic client registration
    // at /register, refresh tokens). No tool list is written here because
    // none can be read without signing in.
    note: 'Sign-in is Linear’s OAuth flow in the browser.',
  },
  {
    name: 'amplitude',
    title: 'Amplitude',
    description: 'Product analytics: events, funnels and charts in Amplitude.',
    workflow: [
      'Ask what an event or a funnel actually showed, rather than what a dashboard remembers.',
      'Check a metric against the data behind it while changing the code that emits it.',
    ],
    transport: 'http',
    url: 'https://mcp.amplitude.com/mcp',
    auth: 'oauth',
    // https://mcp.amplitude.com/.well-known/oauth-authorization-server (read
    // 2026-12-20: authorization code with PKCE, dynamic client registration
    // at /register, refresh tokens; the vendor's docs are at
    // https://docs.amplitude.com/mcp). No tool list is written here because
    // none can be read without signing in.
    note: 'Sign-in is Amplitude’s OAuth flow in the browser.',
  },
  {
    name: 'figma',
    title: 'Figma',
    description: 'Files, frames and designs in Figma.',
    workflow: [
      'Ask what a design actually says before building the thing it describes.',
      'Read a frame or a component while working on the code that implements it.',
    ],
    transport: 'http',
    url: 'https://mcp.figma.com/mcp',
    auth: 'oauth',
    // https://mcp.figma.com/.well-known/oauth-authorization-server (read
    // 2026-12-20: authorization code with PKCE and refresh tokens; the
    // authorization server is api.figma.com, registration is at
    // https://api.figma.com/v1/oauth/mcp/register, and it names a client
    // secret among its token endpoint auth methods, so the registration this
    // Tade keeps may hold one). No tool list is written here because none can
    // be read without signing in.
    note: 'Sign-in is Figma’s OAuth flow in the browser, against api.figma.com rather than the server’s own host.',
  },
  {
    name: 'slack',
    title: 'Slack',
    description: 'Read and post in the channels a token can see.',
    workflow: [
      'Read what was said in a channel about the thing you are working on.',
      'Post where a team is watching, once somebody decided to.',
    ],
    transport: 'http',
    url: 'https://slack.com/api/mcp',
    auth: 'bearer',
    variables: ['SLACK_MCP_TOKEN', 'SLACK_BOT_TOKEN'],
    note: 'Posting is outward-facing: narrow it with `tools`.',
  },
  {
    name: 'postgres',
    title: 'Postgres',
    description: "Read a database's schema and query it.",
    workflow: [
      'Ask what a table actually looks like before writing a migration against it.',
      'Run a read query against a development database while working on the code that writes it.',
    ],
    transport: 'stdio',
    command: 'mcp-server-postgres',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: `${project}` is the declaration's own placeholder, put in at spawn.
    args: ['${project}'],
    scope: 'project',
    auth: 'env',
    authName: 'DATABASE_URL',
    variables: ['DATABASE_URL'],
    install: 'npm install --global @modelcontextprotocol/server-postgres',
    note: 'Its credential is a connection string, kept where credentials are kept.',
  },
  {
    name: 'sqlite',
    title: 'SQLite',
    description: "Read a SQLite file's schema and query it.",
    workflow: [
      'Ask what is in the database a project ships with.',
      'Check a schema change against the file the tests run on.',
    ],
    transport: 'stdio',
    command: 'mcp-server-sqlite',
    scope: 'project',
    install: 'pipx install mcp-server-sqlite',
  },
  {
    name: 'playwright',
    title: 'Playwright',
    description: 'Drive a real browser.',
    workflow: [
      'Have an agent open the page it just changed and say what it sees.',
      'Reproduce something that only happens in a browser.',
    ],
    transport: 'stdio',
    command: 'mcp-server-playwright',
    install: 'npm install --global @playwright/mcp',
    note: 'Heavy: turning it on means a browser starts when an agent reaches for it.',
  },
]

/**
 * Why a watch on a clock may not call this tool, or null where it may: only a
 * tool the catalogue's entry for the server lists in `reads`, by the vendor's
 * name or the one Tade gives it. A server not in the catalogue, or whose entry
 * says nothing about which of its tools read, gets no poll at all.
 *
 * Strict on purpose, and for this one caller: a look runs with nobody
 * watching and no approval asked, so the only thing that makes it safe is
 * that what it calls cannot change anything.
 */
export function pollProblem(
  server: string,
  tool: string,
  catalogue: readonly CatalogueEntry[] = CATALOGUE,
): string | null {
  const entry = catalogued(server, catalogue)
  if (!entry)
    return `${server} is not in the catalogue, so nothing says which of its tools only read`
  const reads = entry.reads ?? []
  if (reads.length === 0) return `the catalogue does not say which of ${server}'s tools only read`
  const named = tool.startsWith(prefixFor(server)) ? tool : toolName(server, tool)
  if (reads.some((one) => toolName(server, one) === named)) return null
  return `${tool} is not one of the tools the catalogue says ${server} only reads with, and a watch may call no other`
}

/** One catalogue entry by name, or null. */
export function catalogued(
  name: string,
  catalogue: readonly CatalogueEntry[] = CATALOGUE,
): CatalogueEntry | null {
  return catalogue.find((one) => one.name === name) ?? null
}
