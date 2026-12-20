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
Source: getsentry/junior@f6836eb:packages/junior-sentry/skills/sentry/references/deep-link-patterns.md
-->

# Sentry deep-link patterns

`{org}` is the organization slug and `{project_id}` the numeric project ID. All links are HTTPS. Prefer a link returned by the server over constructing one when they differ.

## Issues

```
https://{org}.sentry.io/issues/?query=user.email:{email}
https://{org}.sentry.io/issues/{issue_id}/
```

## Replays

```
https://{org}.sentry.io/replays/?query=user.email:{email}
https://{org}.sentry.io/replays/{replay_id}/
```

## Explore

The Explore path is `explore/traces/`. There is no `explore/spans/` route.

```
https://{org}.sentry.io/explore/traces/?mode=samples&project={project_id}&statsPeriod={stats_period}
https://{org}.sentry.io/explore/logs/?project={project_id}&statsPeriod={stats_period}
```

## Performance

```
https://{org}.sentry.io/performance/trace/{trace_id}/
```

Use `performance/trace/` for a single trace-by-ID link. Use `explore/traces/` for search and filtered views.
