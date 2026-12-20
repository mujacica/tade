<!--
Copyright 2026 Sentry

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

Changed for Tade.
Source: getsentry/junior@f6836eb:packages/junior-cloudflare/skills/cloudflare/references/troubleshooting-workarounds.md
-->

# Troubleshooting and workarounds

## Auth failures

**Symptom:** the brokered server returns 401 or an “unauthorized” error.

- Stop and tell the person that Tade's Cloudflare connection is not authorized.
- Cloudflare API MCP uses OAuth. If sign-in has not finished, use Tade's sign-in flow; do not invent a token or bypass the broker.
- Do not guess token scopes.

**Symptom:** API calls return 403 “Permission denied” or “Insufficient permissions”.

- The authorized account lacks the required permission for this resource.
- Say which operation failed and which Cloudflare permission scope is needed; see `safety-and-permissions.md`.
- Suggest a more scoped token at `https://dash.cloudflare.com/profile/api-tokens` only when the person chooses token sign-in instead of OAuth.

## Multiple accounts

**Symptom:** account discovery returns more than one account.

- Do not guess which account to use.
- Show the list with names and IDs and ask the person to specify.
- Use `mcp_cloudflare_api_whoami` to confirm which identity the current connection holds.

## Zone name ambiguity

**Symptom:** zone lookup by domain returns multiple zones, such as test and production.

- Show every matching zone with its ID and status.
- Ask the person to confirm the intended zone.
- Some accounts have zone aliases; the `status: active` zone is usually production, but that is not proof.

## MCP tool failures

**Symptom:** `mcp_cloudflare_api_execute` returns an unexpected error or empty result.

- Use `mcp_cloudflare_api_search` to confirm the operation shape before retrying.
- Check whether the operation requires `account_id` or `zone_id`; confusing them is common.
- Use `mcp_cloudflare_api_docs` to verify current product behavior if the specification seems stale.
- If the server itself returns 5xx, note it and retry once. If it persists, report the error.

**Symptom:** `mcp_cloudflare_api_search` returns no results for an expected operation.

- Try a broader term, such as `workers` instead of `workers/scripts/deployments`.
- The specification may use different names from Cloudflare's product docs; use `mcp_cloudflare_api_docs` to clarify terminology.

## Analytics delays

Cloudflare analytics pipelines typically have a 1–2 minute delay. For “right now” questions, note this delay and use tail logs for live data instead of analytics queries.

## Log retention and plan limits

- Workers tail logs are live only; they do not provide historical log retrieval.
- Logpush provides historical logs but requires a configured destination bucket or external service. Without Logpush, tail is the only real-time option.
- Workers analytics retention varies by plan; enterprise customers may have longer retention.
- If a query returns fewer results than expected, check whether plan limits or retention windows are truncating the data.

## Rate limits

**Symptom:** the API returns 429 Too Many Requests.

- Wait a few seconds and retry once.
- If still throttled, report the rate limit and stop.
- Do not loop or retry aggressively; Cloudflare enforces per-second and per-minute limits.

## Operation changed or not found

**Symptom:** an expected Cloudflare operation returns 404.

- Use `mcp_cloudflare_api_search` against the current specification. Do not hand-guess a corrected path.
- Use `mcp_cloudflare_api_docs` to look up the product area's current API surface.
- Cloudflare changes API surfaces frequently; the specification returned by `search` is authoritative.

## Workers Builds versus Pages

Cloudflare has two CI systems:

- **Workers Builds** — for Worker scripts deployed via `wrangler`.
- **Pages** — for static sites and Pages Functions.

If “builds” is ambiguous, ask whether the person is deploying a Worker or a Pages project.

## GraphQL Analytics API

Some deep analytics — request counts by colo, detailed error breakdown and Web Analytics — are available only through Cloudflare's GraphQL Analytics API at `https://api.cloudflare.com/client/v4/graphql`. Use `mcp_cloudflare_api_docs` to find the relevant datasets. GraphQL queries are POST requests with a JSON body containing the query string; discover the current shape with `mcp_cloudflare_api_search` before calling them.
