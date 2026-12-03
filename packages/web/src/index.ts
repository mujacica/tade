// `@tade/web` — the away view's data boundary.
//
// What this package is: **a contract, a pure projection, and the server that
// serves it.** The contract says what one paired device may read of Tade's
// state, in named fields over `@tade/core` types; the projection turns what the
// window already holds into that; the server is `node:http` behind pairing, a
// session and a guard.
//
// **Nothing here starts anything, and nothing here changes anything unless a
// person turned that on too.** `webServer(...).listen()` is called by whoever
// holds the home lock, and only where `surfaces.web.enabled` says so. Acting
// is a second setting and a second table: with `surfaces.web.acting` off there
// is no route and no `WebActing`, so a crafted call is the `404` of a path
// nobody built — `acting.ts` is the whole of what one may ever do, and it is a
// method per verb with no shape a path, a command or a setting could arrive
// in.
//
// **This is not the `ToolHost`.** That is a Unix socket in `@tade/orchestrator`
// for the window's own child agents, undiscoverable and dead with the window.
// Nothing routes the away view through it, nothing here can reach it, and
// `test/separation.test.ts` is where that stops being a sentence.
//
// What it must never do: **import `@tade/app` or `@tade/workbench`.** It
// declares what it needs to be handed (`reading.ts`, `input.ts`) and the window
// implements it. That is what keeps the projection testable without a window,
// and it is held by `test/protocol.test.ts` rather than by this sentence.
//
// It also may never reach `say()` or `remember()`, and it cannot: `said` has
// exactly one writer, `Keyboard.remember`, and `namedBy` reads those lines to
// authorise every `asked`-tier setting change on the machine. A page that could
// put words in somebody's mouth would inherit authority over all of them.
// `test/separation.test.ts` asserts no source file here reaches either.
//
// Three things to know before adding a field, and a fourth before adding a
// route (`routes.ts` has it: **no route in `ROUTES` mutates a project or a
// task, and the acting routes are a second table a setting turns on**):
//
// 1. **The projection is an allow-list and nothing is inherited.** `input.ts`
//    has the argument and is the file a new field is written into.
// 2. **Metadata and free text somebody wrote are different promises.**
//    `fields.ts` has both, mechanically.
// 3. **`(epoch, rev)` is the cursor, never `seq` and never a byte offset.**
//    `input.ts`'s `Lifetime` says why.
//
// The name is `web` because that is what it serves. It has nothing to do with
// the owner's `tade-web` site project, and neither one is the other's.

export * from './accounts.ts'
export * from './acted.ts'
export * from './acting.ts'
export * from './acts.ts'
export * from './agent.ts'
export * from './agent-menu.ts'
export * from './answer-there.ts'
export * from './answered.ts'
export * from './answering.ts'
export * from './asked.ts'
export * from './asking.ts'
export * from './assets.ts'
export * from './attached.ts'
export * from './away-there.ts'
export * from './carried.ts'
export * from './cleaning.ts'
export * from './command.ts'
export * from './configuring.ts'
export * from './connect-page.ts'
export * from './connect-tickets.ts'
export * from './connect-where.ts'
export * from './connected.ts'
export * from './conversation.ts'
export * from './copies.ts'
export * from './delta.ts'
export * from './desk.ts'
export * from './devices.ts'
export * from './disk.ts'
export * from './document.ts'
export * from './documents.ts'
export * from './documents-there.ts'
export { type DrawingDoor, drawingDoor } from './drawn.ts'
export * from './duties.ts'
export * from './earlier.ts'
export * from './endpoint.ts'
export * from './errors.ts'
export * from './evaluations.ts'
export * from './factory.ts'
export * from './fields.ts'
export * from './finding.ts'
export * from './guard.ts'
export * from './handed.ts'
export * from './headers.ts'
export * from './hooked.ts'
export * from './hooks.ts'
export * from './hub-words.ts'
export * from './input.ts'
export * from './inventory-told.ts'
export * from './listeners.ts'
export * from './machine.ts'
export * from './measure.ts'
export * from './noticed.ts'
export * from './opened.ts'
export * from './owned.ts'
export * from './owner.ts'
export * from './page.ts'
export * from './parts.ts'
export * from './peers.ts'
export * from './pending.ts'
export * from './plain.ts'
export * from './presence.ts'
export * from './pressed-there.ts'
export * from './projection-told.ts'
export * from './protocol.ts'
export * from './protocol-factory.ts'
export * from './proxy-protocol.ts'
export * from './push-out.ts'
export * from './push-scripted.ts'
export * from './pushed.ts'
export * from './pushes.ts'
export * from './pushing.ts'
export * from './qr.ts'
export * from './reach.ts'
export * from './reading.ts'
export * from './receipts.ts'
export * from './records.ts'
export * from './repositories.ts'
export * from './request.ts'
export * from './restarted.ts'
export * from './routes.ts'
export * from './said.ts'
export * from './screen.ts'
export * from './seen.ts'
export * from './sent-picture.ts'
export * from './server.ts'
export * from './serving.ts'
export * from './sessions.ts'
export * from './shared-acts.ts'
export * from './shared-conversation.ts'
export * from './shared-feeds.ts'
export * from './shared-notes.ts'
export * from './shell-follow.ts'
export * from './shells.ts'
export * from './side.ts'
export * from './signing-in.ts'
export * from './since.ts'
export * from './snapshot.ts'
export * from './stream.ts'
export * from './surface.ts'
export * from './taken.ts'
export * from './tickets.ts'
export * from './tool-read.ts'
export * from './trees.ts'
export * from './trees-there.ts'
export * from './verbs.ts'
export * from './verbs-machine.ts'
export * from './voice.ts'
export * from './watch-seen.ts'
export * from './windowed.ts'
export * from './work.ts'
export * from './work-find.ts'
export * from './work-follow.ts'
export * from './work-streams.ts'
export * from './work-there.ts'
