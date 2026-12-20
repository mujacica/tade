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
Source: getsentry/junior@f6836eb:packages/junior-linear/skills/linear/references/common-use-cases.md
-->

# Common use cases

Use these patterns to shape concrete Linear requests. Task context is evidence for drafting, never approval for a write.

## 1. Create a bug from an incident conversation

- Summarize the broken behavior and impact. Include expected behavior only if stated.
- Resolve the right team before creating because Linear issues cannot be created without one.
- If the conversation does not name a destination, use clear task context before asking a follow-up.
- Preserve relevant Sentry, GitHub, replay, trace or dashboard links.
- Use a durable title that describes the engineering problem rather than the conversation.

## 2. Create a follow-up task from a debugging conversation

- Convert the conversation into a scoped task when the work is cleanup, hardening, documentation or instrumentation rather than a production bug.
- Keep the body focused on evidence, background and scope. Do not generate a next step or desired outcome.
- Set project, cycle or assignee only when the destination is already clear.

## 3. Search for an existing issue before opening a new one

- Search by issue key when present.
- Otherwise search by the core problem statement, feature name or affected subsystem using an offered read tool.
- Reuse the existing issue when the work is clearly the same and add context there instead of creating a duplicate.

## 4. Add a comment with new evidence

- Attach fresh context such as a reproduction step, stack-trace summary, rollout note or supporting URL.
- Avoid repeating the whole conversation when a short comment plus links is enough.

## 5. Move work through the workflow

- Resolve the current issue first.
- Read the team's actual workflow states first if the requested move uses category language like `started`, `done` or `canceled` rather than an exact state name.
- Update state only after confirming the target issue and intended transition through Tade's approval flow.
- Mention the reason for the transition when it is not obvious from issue history.

## 6. Reassign work or change ownership

- Resolve the issue and confirm the target assignee when names are ambiguous.
- Keep the mutation small. Do not rewrite unrelated fields.
- Preserve current project, labels and workflow state unless asked to change them too.

## 7. Tighten an existing issue description

- Fetch the current issue before editing.
- Preserve accepted context, then add missing impact or reproduction details. Preserve a stated expected outcome only when explicitly asked.
- Avoid overwriting structured content unless a rewrite was explicitly requested.

## 8. Create a ticket with provenance but not conversation noise

- Mention that the work originated from a discussion only when that context helps future readers.
- Mention who raised the issue when clear, for example “Reported by Jane from the support team”.
- Strip channel references, slash commands and conversational filler unless explicitly wanted.

## 9. Set priority, labels or estimate from context

- Use only Linear's standard priority levels: `low`, `medium`, `high`, `urgent`.
- Reuse existing labels when the intended label is clear; do not invent lookalikes casually.
- Set an estimate only when the value is explicit or already established in the team context, since estimate scales are team-configured.

## 10. Mark work as a duplicate

- Search for the canonical destination issue first.
- If an offered tool supports duplicate relationships directly, use that instead of only posting a comment.
- If the workflow exposes a dedicated duplicate status, prefer it; otherwise expect duplicate handling to land in the team's canceled category.

## 11. When a default team or project would help

- Treat both as optional. Explicit input wins whenever a request names a different team or project.
- Do not invent a Tade setting for these defaults. Use the current task's context or ask; a default must never turn into permission to write.
