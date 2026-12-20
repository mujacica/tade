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
Source: getsentry/junior@f6836eb:packages/junior-linear/skills/linear/references/api-surface.md; vendor names also checked in packages/junior-linear/src/links/issues.ts and src/write-tools.ts
-->

# API surface

Use this reference for any Linear operation. Linear's hosted MCP server provides authenticated remote access to issues, projects, comments and related objects. Tade's catalogue deliberately ships no fixed tool list because the list cannot be read without signing in; the connected server's offered tools are authoritative.

## Vendor names as Tade names them

These vendor names appear in the Junior source this skill was rewritten from. They are examples of the mapping, not a promise that every connected server offers every tool.

| Linear's name | Tade's brokered name | Use |
| --- | --- | --- |
| `get_issue` | `mcp_linear_get_issue` | Fetch one issue by ID. |
| `RetrieveEntities` | `mcp_linear_retrieveentities` | Fetch selected fields for entities such as an issue. |
| `save_issue` | `mcp_linear_save_issue` | Create or update an issue using the offered schema. |
| `save_comment` | `mcp_linear_save_comment` | Create or update a comment using the offered schema. |
| `CreateIssue` | `mcp_linear_createissue` | Create an issue where this tool is offered. |
| `UpdateIssue` | `mcp_linear_updateissue` | Update an issue where this tool is offered. |
| `PostComment` | `mcp_linear_postcomment` | Post a comment where this tool is offered. |

Tade lowercases a vendor name and replaces runs of other characters with `_`; it does not split camel case. That is why `CreateIssue` becomes `mcp_linear_createissue`: camel case is not split. Where two generations of tools appear above, choose the one actually offered; never call both for one change.

## Linear issue model constraints

- Every issue belongs to exactly one team.
- A new issue requires a title and a status; other properties are optional.
- Workflow states are team-specific. The common default order is `Backlog > Todo > In Progress > Done > Canceled`, but teams can customize names and ordering.
- Priority is optional and limited to `low`, `medium`, `high` or `urgent`.
- Labels can be workspace-scoped or team-scoped.
- Estimates are optional and team-configured.

## Operation patterns

| Intent | Minimum tool pattern |
| --- | --- |
| Inspect an issue | Resolve by key, URL or search with an offered read tool, then fetch current state before answering. |
| Create an issue | Confirm the team first, then create through an offered `mcp_linear_*` write tool with grounded content and only schema-justified fields. |
| Update fields | Fetch current state first, then mutate with only the requested fields. |
| Add a comment | Resolve the exact issue first, then add a concise comment with durable links and next steps. |
| Move state or assign | Read the current issue and team workflow first when ambiguity could cause the wrong mutation. |
| Check for duplicates | Search with an offered read tool before opening a new issue when the request relates to ongoing work. |

## Content expectations

- Translate conversation wording into stable product or engineering language.
- Preserve material links already present, such as Sentry, GitHub, documentation, reproduction or dashboard URLs.
- Keep provenance concise. Mention the conversation's origin only when it helps future readers understand why the issue exists.
- Treat team, status, labels, estimate, cycle and project as structured properties, not prose-only body content, when the fields and values are known.
- Prefer partial updates over full rewrites.
- Label assumptions clearly when important details remain uncertain.
