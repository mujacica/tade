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
Source: getsentry/junior@f6836eb:packages/junior-cloudflare/skills/cloudflare/references/workflows.md
-->

# Cloudflare workflows

Every operation below starts with `mcp_cloudflare_api_search`; the current specification, not this file, chooses the API path and parameters. Use `mcp_cloudflare_api_execute` only for the discovered operation.

## Investigate Worker errors after a deploy

1. List recent deployments to identify the live version:
   - Search for Workers script deployments, then execute the current list operation.
2. Check Worker analytics for an error-rate change after the deploy:
   - Search for Workers analytics queries and filter by script name and a window covering the deploy.
3. Check Worker tail or live logs if the script is still erroring:
   - Search for Workers tail or live logs and start a diagnostic tail session if available.
4. Cross-reference Sentry when errors are instrumented there; use Tade's Sentry tools for event details rather than pasting credentials or raw payloads between services.

**Report:** current deployment version, error rate before and after deploy, sample error messages with secrets redacted, and a relevant Cloudflare dashboard link.

## Find the latest failed Workers Build

1. List recent builds for the account:
   - Search for Workers Builds list operations and filter for failed or recent builds.
2. Get the failing build's details:
   - Search for the build detail operation using the build ID.
3. Fetch the build logs:
   - Search for build log retrieval and execute it only for the relevant build.

**Report:** build ID, trigger (branch or commit), failure timestamp, relevant error lines and dashboard link.

## Query logs for a ray ID or error

1. Tail logs for the Worker in question:
   - Search for Workers tail or live logs and start a diagnostic tail session if available.
2. For Logpush stored logs, check job health first:
   - Search for account-level or zone-level Logpush jobs.
   - Look for `last_complete` and `last_error` to confirm delivery health.
3. If the person has a ray ID (the `CF-Ray` header value), use it to search stored logs in the configured destination (R2, S3, Splunk and others). That destination is outside Cloudflare's API surface; say when Tade cannot reach it.

## Check Logpush delivery health

1. List jobs:
   - Search for account-level or zone-level Logpush jobs.
2. For each job, check:
   - `enabled`: whether the job is active.
   - `last_complete`: last successful delivery timestamp.
   - `last_error`: last error timestamp and message.
   - `error_message`: most recent error detail.
3. Flag jobs where `last_error` is more recent than `last_complete`.

**Report:** a table of job names, destinations, enabled status, last complete and last error.

## Check DNS record and proxy status

1. Resolve the zone ID from the domain name:
   - Search for zone lookup by name and execute it with the requested domain.
2. List DNS records, optionally filtered by name or type:
   - Search for DNS record list and filter operations and constrain by record name or type.
3. For each relevant record, note:
   - `name`, `type`, `content`, `ttl` and `proxied` (orange or grey cloud).
   - `priority` for MX records.
   - Full content for TXT records such as SPF and DMARC, flagging anything that looks like a secret.

**Caution:** report what exists before suggesting changes. Read `safety-and-permissions.md` before any DNS change.

## Check load-balancer pool health

1. List pools:
   - Search for load-balancer pool list operations.
2. Get health for a specific pool:
   - Search for pool health operations.
3. Check origins within the pool for the `healthy` flag and failure counts.
4. Check associated monitors for their health-check configuration:
   - Search for load-balancer monitor detail operations.

**Report:** pool name, total origins, healthy origin count, failing origins and their IPs, monitor type and expected response.

## Prepare a Worker rollback

**This is a write operation. Follow `safety-and-permissions.md` and Tade's approval flow.**

1. List deployments to find the rollback target:
   - Search for Workers script deployments and list recent versions or deployments.
2. Identify the last known good deployment by version tag, timestamp or the person's input.
3. Compare compatibility date, bindings, routes and environment metadata between current and target.
4. Show the proposed rollback: current version → target version, timestamp difference and binding or configuration changes.
5. **Wait for explicit approval.**
6. Deploy the target version:
   - Search for the current Worker deployment operation and execute it with the target version pinned.
7. Monitor error rate and tail logs after rollback.

## Audit recent configuration changes

1. Fetch the account audit log:
   - Search for account audit logs and fetch a bounded recent page.
2. Filter by actor, action type or resource type relevant to the incident window.
3. For zone-level changes, also check zone-specific audit entries.

**Report:** timestamp, actor (user or API key), action, resource type and name, and a change summary.

## Inspect Zero Trust tunnel health

1. List tunnels:
   - Search for Access or Zero Trust tunnel list operations.
2. Get tunnel details and connection status:
   - Search for tunnel detail and tunnel connection operations.
3. Check the `status` field: `healthy`, `degraded`, `inactive` or `down`.
4. Note the number of active connections and their originating connectors.

**Report:** tunnel name, status, connector count, connected edge locations and dashboard link.
