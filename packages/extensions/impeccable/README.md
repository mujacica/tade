# Impeccable

Runs [Impeccable](https://github.com/pbakaus/impeccable)'s free detector (Apache-2.0) on web pages and styles. Its rules are fixed: no model, no key, nothing sent. The engine is one pinned program, `~/.tade/done-gate/bin/impeccable`, checked against its digest before every run. **Install Impeccable** on its page in Extensions puts it there.

An agent that changes a page is told once to run `impeccable_check` before it finishes. The done-gate and the document check run the same look on finished work. It advises; only the done-gate holds a task.

## Calling it from another extension

Depend on `@tade/extension-impeccable` and hand `detect` your context, a folder, and paths from that folder:

```ts
import { detect } from '@tade/extension-impeccable'

const looked = await detect(ctx, folder, ['deck.html'], { house: held.style })
if (!looked.ran) unread.push(`Impeccable did not look: ${looked.why}`)
else for (const tell of looked.tells) say(tell.rule, tell.file, tell.line)
```

- It never throws for an engine that is missing or an extension that is turned off: `ran` is `false` and `why` says it. Put that in your record and carry on.
- `house` is the style the work is meant to be in (`houseStyleOf` in `@tade/core`). Its fonts and colours are never a finding.
- `looked.left` names the files it did not read, and why.
- `folder` is the wall: nothing outside it is read, links included. Use the folder the page's own stylesheets are in.

**Slides** are a web page: hand over the page. A PDF or PowerPoint made from it is judged by that page.

**A film** is judged by the scene pages it is made from. Look at them before the render, and keep them in `<film>.scenes/` beside `<film>.mp4`, which the document check reads when the film is handed over. With only the film there, its record says Impeccable did not look.

**Markdown** is not read: Tade's own template draws it, so there is no design in it for the writer to change.

## What a project has decided

A rule is left out with the project's own `.impeccable/config.json` (`ignoreRules`, `ignoreFiles`, `ignoreValues`) or an `impeccable-disable` comment, and the colours and fonts its `DESIGN.md` declares are not reported. Nothing else in those files is used.
