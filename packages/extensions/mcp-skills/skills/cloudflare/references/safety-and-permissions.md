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
Source: getsentry/junior@f6836eb:packages/junior-cloudflare/skills/cloudflare/references/safety-and-permissions.md
-->

# Safety and permissions

Tade's approval tiers decide whether a call may run. This reference says what to show before asking; it never grants approval itself.

## Write operations requiring explicit confirmation

Never execute the following without fetching current state, showing a before/after summary, and receiving explicit approval through Tade:

| Category | Requires confirmation |
| --- | --- |
| Workers | Deploy a new version, rollback, route create/update/delete, script delete, environment variable or secret change |
| DNS | Record create, update or delete of any type — A, AAAA, CNAME, MX, TXT, SRV |
| Load balancers | Pool or monitor create/update/delete, failover |
| WAF / firewall | Rule create, update, disable or delete; ruleset deploy |
| Access / Zero Trust | App policy change, tunnel create/delete, connector restart |
| Logpush | Job enable/disable, destination change, job delete |
| Storage | R2 bucket delete, KV namespace delete, D1 database drop; no destructive operations by default |
| Account | API token create/delete, member add/remove |

## Pre-write checklist

1. **Identify the resource exactly.** Confirm account ID, zone ID, resource name and resource ID.
2. **Fetch current state.** Use a read call discovered with `mcp_cloudflare_api_search` to show what exists now.
3. **State the intended change.** Name the Cloudflare operation, method and exact fields that will change.
4. **Summarize impact.** What breaks if this fails? Is there a rollback path?
5. **Ask for approval.** Do not proceed until the person explicitly confirms through Tade's approval flow.
6. **Execute and verify.** After the write, confirm the new state with a follow-up read.

## Rollback runbook

1. Search for Workers script deployments and list recent deployments.
2. Identify the target: the last known good version by timestamp or the person's input.
3. Diff compatibility date, bindings metadata, routes and cron triggers between current and target.
4. Confirm the rollback target, including version tag, deploy timestamp and configuration differences.
5. Search for the current deployment operation, then execute it with the target version pinned only after approval.
6. Verify with tail logs and analytics for error-rate stabilization.

## DNS change safety

- Fetch the existing record by name and type before modifying it.
- Show the full current record: name, type, content, TTL, proxied status and priority for MX.
- Warn on apex (`@`) records: TTL and CNAME flattening can affect zone behavior.
- Warn on DMARC (`_dmarc`), SPF (TXT on root) and DKIM records; changes can break email delivery.
- Confirm the zone ID matches the intended domain; zone names can be ambiguous in multi-zone accounts.
- Do not delete records by ID without showing the full record content first.

## Least-privilege token permissions

Suggest least-privilege tokens. Do not request or use an all-powerful token by default.

| Task | Minimum token permissions |
| --- | --- |
| Read-only monitoring, logs and analytics | Account Resources: Read, Zone: Read, Workers Scripts: Read, Logs: Read, Analytics: Read |
| Worker deploy / rollback | Workers Scripts: Edit; add Workers Routes: Edit if routes change |
| DNS management | DNS: Edit, Zone: Read |
| Load-balancer management | Load Balancers: Edit, Zone: Read |
| Logpush job management | Logs: Edit |
| Zero Trust / Access | Access: Edit, Zero Trust: Edit |
| R2 / KV / D1 read-only | The corresponding Read scopes only |

When the connection lacks a required permission, stop and explain which permission is needed rather than attempting a workaround.

## Sensitive data redaction

- Do not print Worker script source code.
- Do not print environment values, secrets or binding credentials.
- Do not print full authorization headers, cookies or tokens from log samples.
- For log bodies and HTTP payloads, print only a short representative sample of 1–3 lines and summarize the pattern.
- DNS record values are public and may be printed, but flag a TXT record that appears to contain a secret.
