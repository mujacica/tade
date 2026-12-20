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
Source: getsentry/junior@f6836eb:packages/junior-linear/skills/linear/references/issue-writing.md
-->

# Issue writing

Load when creating a Linear issue or substantially rewriting one. Cross-type rules — title length, generalization and compression — live in `SKILL.md`; this file covers classification, title phrasing and Linear-specific fields.

## Classify the work item

| Type | Use when |
| --- | --- |
| `bug` | Broken behavior, regressions, failures, incidents or user-visible defects |
| `feature` | Net-new capability, product expansion or workflow improvement |
| `task` | Cleanup, instrumentation, documentation, maintenance, follow-up or operational work |

Default to `task` when the request does not clearly describe a defect or net-new capability. Structure matches complexity: simple issues need a few bullets; complex bugs may warrant headed sections.

## Title phrasing

- Bug: short description of the broken behavior — for example, “Webhook delivery drops events over 256KB”.
- Task: short imperative command — for example, “Add rate-limit headers to ingest endpoint”.
- Feature: short imperative describing the capability — for example, “Support SAML SSO for enterprise orgs”.

## Linear-specific fields

- Every new issue must belong to a single team. Resolve that before creating it.
- If the request maps to a known team template and the offered tools expose template-based creation, prefer the template so default properties are applied consistently.
- Do not invent a custom status name. Read the team's actual workflow states first when a non-default status is needed.
- Priority stays within `low`, `medium`, `high`, `urgent`.
- Estimates are team-configured. Set one only when the value is explicit or the team's scale is unambiguous.
- Labels may be workspace- or team-scoped. Reuse an existing matching label instead of introducing near-duplicates.
- If a tool exposes structured link attachments, attach important URLs there and keep the prose body focused on interpretation.

## Duplicate handling

- Search silently before creating when the request appears related to existing work.
- Prefer updating or commenting on a clear duplicate rather than creating a new issue.
- If the person explicitly wants separate tracking, state the relationship in the new issue.
