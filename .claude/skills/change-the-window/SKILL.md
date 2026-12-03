---
name: change-the-window
description: Change what `tade app` shows, or which keys it claims — panes, the projects list, the orchestrator strip, the line you type on, panels, focus rules, scrolling and the wheel, selecting and copying text, a lane that draws its own screen, the drawing of the queue and a plan, and search. Use for any change to the window's behaviour or layout, and when something on screen scrolls, selects, clicks, folds, remembers or gives up room wrongly.
---

# Changing the window

`packages/app` is the window. It is deliberately split into small files, and the split is the point:

| File | Holds | Testable without |
|---|---|---|
| `model.ts` | What is shown, as data: panes, projects, focus, key meanings | a terminal |
| `turning.ts` | Whether anything on screen turns — the state's and the frame's — and when the spinner next does (`turning`, `turnedSince`, `untilTurns`) | a terminal |
| `layout.ts` | How the window is divided, and where you were in each project when you closed it (`Spot`, `whereYouWere`, `standingIn`, `worthKeeping`) | a terminal |
| `keys.ts` | Which keystrokes the window claims and what it calls them | a terminal |
| `split.ts` | A pane cut in two: which lane the second half draws, which half types | a terminal |
| `frame.ts` | `Frame`: the shape of what the window is handed to draw, and nothing else | — (types only) |
| `view.ts` | `draw(state, frame, last?) → { rows, hits }`, one row per line: the composition, and nothing else | a terminal |
| `browser.ts` | The one door a browser draws the window through — the view, the panels, the hit map, scrolling, layout, the model — and everything it reaches holds no Node (*The drawing runs in a browser*, below) | — |
| `view/last-frame.ts` | `LastFrame`: the five regions the last frame drew and what each read, so one whose inputs did not move is handed back rather than drawn (`same`, `drawnFor`, `checked`) | a terminal |
| `view/` | One file per region — `top`, `sidebar`, `main`, `queue`, `plan`, `schedule`, `actions`, `strip`, `foot` — over four shared ones: `text` (width, words, moments, numbers), `rows` (a tab, a section, a scrollbar, a mark's tone), `list` (a row an extension keeps, in two rows: the side and the ACTIONS page both draw one) and `lane`/`split`, which two regions each reach for | a terminal |
| `ui.ts` | `Row` (controls that know where they are clickable), `box`, `overlay` | a terminal |
| `hits.ts` | What is where on the screen, so a click can mean something (`scrollAt`, `extentOf`, `selectableText`) | a terminal |
| `pointer.ts` | What a press, a drag, a release and a notch mean at the cell they landed on | a terminal |
| `scroll.ts` | What a notch is worth (`Wheel`, the ramp), how far a region reaches (`reachOf`), and the lines a lane's screen is cut out of (`HeldLines`, `cutFrom`, `keeping`, how many to ask for: `asking`) | a terminal |
| `scrollbar.ts` | The bar down the right of anything that scrolls, and the one along the bottom of anything wider than its pane (`barAcross`) | a terminal |
| `selection.ts` | `Region`: what a drawing says it drew, so a selection is anchored in lines and not in rows (`cellsIn`, `spanText`) | a terminal |
| `input.ts` | What is selected in the line you type on and in the file you have open — one model for both (`spanOf`, `wordAt`, `clickedSpan`, `putCaret`, `cutSpan`, `rowStarts`) | a terminal |
| `skin.ts` | The 256-colour palette and every control's look, plain and painted | a terminal |
| `panels.ts` | The `Panel` union, `PanelInputs`, and the two dispatches — `panelKey` and `panelClick` — and nothing else | a terminal |
| `panels/` | One folder per panel, its state and its drawing side by side: `settings`, `extensions`, `file`, `diff` (the patch reader), `project`, `spend`, `menu`, `models`, `search`, `summary` (one row of a list, in full), `away` (what the away view is listening as, the code to scan, who is asking in, and every paired device — the recipe is `add-away-surface`), and `small` for the nine that are one question each. Over five shared ones: `comment` (the box a comment on a line is written in, which both diff panels open), `context` (`PanelContext`, `drawPanel`), `frame` (`panelSize`, `column`, `beside`, `bar`, `rowLook`, `searchRow`, `listRow`/`ITEM` — the shell every panel is drawn in, down to how tall a row of its list is), `cells` (`cap`, `pad`, `wrapTo`, the text every panel is built from) and `outcome` (`PanelOutcome`, what a press does) | a terminal |
| `evaluations.ts` | What the Evaluations panel shows (`/evals`): the tabs (`EVAL_TABS` — a grouping each, then the judge; the replay results are one more tab when they have something to draw) and the fold over a range, kept by `wire/evaluations.ts`, which reads the **whole** journal's lines with the journal's own reader on the beat while something looks | a terminal |
| `races.ts` | The races, folded: core's `racesIn` over status's last look, the ACTIONS look, what the judges last said and the journal's `race_won` — drawn by `panels/race/` (`/race`), kept by `wire/race-panel.ts`, which asks the ACTIONS look of every entrant **only while the panel is open**, and answered for the orchestrator by `wire/races.ts`, where a pick by it is held to a line of the person's | a terminal |
| `spend.ts` | What the Spend panel shows, from `usage` events, and which window a day is (`sinceOf`) | a terminal |
| `machines.ts` | Other machines' projects, read out of what each link holds — the one reader of a remote's projection (`machineOf`) and of its card (`missedOf`) — and standing in one (`goElsewhere`, `elsewhereOf`) | a terminal |
| `talk-tab.ts` | Another machine's orchestrator's tab: its id (`talkTab`, `talkingTo`), its conversation as entries (`talkTranscript`), where a message there stands (`talkSays`), its card as rows (`missedLines`) | a terminal |
| `queue-view.ts` | What the SMART QUEUE shows (`QueueView`, `shownBy`) and nothing about what is in it | a terminal |
| `queue.ts` | What the queue says in words, including what an empty list says (`queueEmptySays`) | a terminal |
| `plan-graph.ts` | A plan as boxes and lines: a column per step of the resolved tree (`drawPlan`, `treeStems`, `drawWhy`) | a terminal |
| `plans.ts` | The Plans screen's rules — a step's part, a plan's standing and group, what is happening in it now — the away page's (`runs-shape.js`), copied and held equal by `test/plans.test.ts`; `wire/plans.ts` folds the rows out of the away view's own `runsIn(runTasks(…))` | a terminal |
| `projects.ts` | Recent projects, folder listing, `git init` for Open project | a real disk and git |
| `files.ts` | The FILES tree: order, what is hidden, which folders are open | a disk (it takes a lister) |
| `search.ts` | Search: reading a query, fuzzy matching, grouping results, tab completion, and the one path somebody named outright | a disk or git |
| `meant.ts` | What happens when the letters were not enough: whether what was typed is a sentence, whether it was already answered, and the shortlist put to whoever reads one | a disk or git |
| `finder.ts` | What search looks through: `git ls-files` and `git grep`, and parsing both | — (a real repo) |
| `happening.ts` | What is happening about each thing search can go to (`happeningOn`, `happeningIn`) | a terminal |
| `highlight.ts` | Code coloured in 256 colours from highlight.js, line by line, by whichever highlighter was registered (`colourWith`: the heart registers `wire/highlighter.ts`'s lazy `require`, a page its own import) | a terminal |
| `viewer.ts` | A file to show (size cap, binary), Markdown laid out, finding in it and typing into it; reading and saving one are `wire/file-read.ts` | a terminal (not a disk) |
| `wire/viewed.ts` | The one file the window has open: read once, coloured once, laid out for the width it has, and the rows git's answer makes of it — `files.ts` owns what is on disk *here*, this owns what is open | a terminal |
| `editor.ts` | Which editor opens a file, with what arguments; what on screen is a link. The spawn is `wire/launch.ts` | a terminal |
| `diff.ts` | A unified diff as drawable lines | a terminal |
| `comments.ts` | A comment on a line of a diff, the hunk it carries, and what Tade and an agent are each told (`forTade`, `forAgent`) | a terminal |
| `router.ts` | Whether a keystroke is for the agent or for Tade | a terminal |
| `transcript.ts` | The conversation with the orchestrator as entries, folded from what it does | a terminal |
| `flash.ts` | What is said back where you are looking: an acknowledgement's flash (`acknowledge`, `flashing`), and whether the conversation has something unread (`unreadSince`) | a terminal |
| `pending.ts` | A press answered before what it asked for: an approval's card gone at once (`answering`), and kept gone through a look that began before the answer (`stillAnswered`) | a terminal |
| `transcript-view.ts` | That conversation laid out to a width: wrapped, formatted, spinning | a terminal |
| `images.ts` | Pictures: recognising a dropped path, reading the clipboard, reading bytes | a terminal |
| `links.ts` | A row of someone else's text with its links and file references clickable | a terminal |
| `live.ts` | Where the facts come from: status, lanes, approvals, the journal. `world` and `pending` are the last look kept **whole**, for the away view, which may not go and ask | a workbench (the fold is pure) |
| `away.ts` | Pure: a `Workspace` and the window's held folds in, the away view's collections out. The one place that decides what may leave the machine | — |
| `wire/paint.ts` | Writing the whole screen again over itself (⌘K), when that is worth the bytes — `Repaint`, which skips a terminal that reported losing focus and owes one the moment it comes back — and whether this terminal reports key releases | a terminal |
| `wire/` | One file per subject the window wires up — `agents`, `routes`, `lanes`, `keyboard`, `mouse`, `files`, `orchestrator`, `extensions`, `queue`, `schedules`, `search`, `settings`, `machine`, `updates` (the Updates page, the check on a clock, the strip's chip and the one way an update runs), `projects`, `spend`, `checks`, `voice`, `images`, `notes`, `window`, `web` (the away view's listener, its beat and its pairing panel) — each a small class over `context.ts`'s `Wiring` (the options, the state, `live`, the clock, the repaint), owning its own fields and taking what it needs of other subjects as named dependencies | a terminal, mostly |
| `wire/context.ts` | What a subject may reach (`Wiring`), and what it offers back (`Subject`: `facts`, `panel`, `inputs`, `actions`, `menus`, `submits`, `prompts`) | — |
| `wire/frame.ts` | `frameOf` — the frame, folded out of the subjects that own each piece of it; `panelInputsOf` beside it | — |
| `wire/actions.ts` | `Router`: a button's name, a menu's kind, a panel's answer and a slash command, each looked up in the table the subjects fill in | a terminal |
| `pace.ts` | How often the window looks, how soon after a lane prints it looks again (`printedWait`), how long a key's echo is owed (`ECHO_OWED_MS`), and how far apart frames go when the terminal is slow to take them (`paced`, `renderWait`) | — |
| `wire/looks.ts` | `Looks`: when the lanes are looked at, one look at a time — the beat, a look asked for soon, a lane printing looked at now, and a key's echo owed a look and a frame (`typed`, `printed`) | a terminal |
| `title.ts` | What the terminal window calls itself | — |
| `inbox.ts` | What Tade tells the orchestrator without being asked, and where you are when you ask (`whereYouAre`), and a line for every other machine (`machinesSaid`) | — |
| `settings.ts` | Reading and writing a setting from the window, through core's one writer | a real disk |
| `heart.ts` | The part that runs with no screen: the beat (`Live`) and, on it, the queue, schedules and watches, intake and the batched full checks; the orchestrator, the away view and its notifications; and the settings, projects and agents they act through — over the state every subject reads and writes. `App` is a face over it (`Face`); `tade serve` runs it alone (`Heart.alone`) | a terminal |
| `app.ts` | Wiring only: pi-tui, the voice surface, the workbench, and the list of subjects | — |
| `screen.ts` | The screen Tade asks you things on: setup, settings, any command that needs a form | a terminal (rendering is pure) |

**Work happens in the window.** A command that does something — start, stop or open an agent — takes
the rest of the line as what it is for (`/new fix the double charge`) and acts,
leaving you looking at the result. It must not throw the screen away for a form: that is a strange
thing for a window whose whole job is showing you what is running. Only the two commands that edit
configuration borrow the terminal: `App.onScreen` stops the window, runs a `runScreen` flow, and
starts it again — because two things drawing at once is the bug this design exists to avoid.
Anything that goes wrong in there is shown *on that screen* and waited on (`ui.pause`): a window that
redraws over the explanation is a window that ate it.

**The work runs in the heart, and the window is a face over it** (`heart.ts`). What has to go on
with nobody at a screen — the beat and what runs on it, the orchestrator told what happens, the away
view and the notifications it sends, and the doors those act through (a setting written, a project
opened, an agent stopped) — is made by `Heart`, never by `App`, which hands it a `Face`: a frame to
ask for, the links' answers, its own halves of a beat (`sawTasks` before the queue and the schedules
have the tasks, `beat` after), and the screen's half of each subject the heart makes — a page to
refresh, a sound to stop, a clipboard, a line to put words back on (`SettingsFace`, `AgentsFace`…).
Every member of `Face` has an answer with no screen (`screenless`), so `tade serve` runs the same
subjects over the same state, and what the window would have drawn in the conversation is written to
standard error (`saidSince`, `saidLine`): Tade's lines, the orchestrator's words once whole, a tool
once it answered, a device's words with its id — and what was only ever for an orchestrator that is
not running, which is told it once it is (`WHILE_STARTING`), because nobody there types the next
words that would carry it. `test/heart.test.ts` holds that nothing the heart imports takes a
terminal; a subject moved into it keeps its own file under `wire/` and is reached by the face through
the heart's field, and what of it needs the terminal moves to the face — a form on a borrowed
screen, and the conversation kept where you scrolled to, are `screens.ts`.

**A heart takes any number of faces** (`Heart.attach`, `App.attach`, `wire/face-screen.ts`). The one
it is made with is the machine's own window; any other comes and goes while it beats, at its own
size, sharing the subjects and their facts and holding only where it is looking. `faces.ts` splits
`AppState` into the two (`FACE_OWN`, `FACE_SHARED`), and `test/faces.test.ts` fails on a field in
neither — **a new field of the state is put in one, decided, never left out**. While a face is drawn
or answered (`AttachedFace.as`, synchronous only), `wire.state` is that face's view and `wire.put`
writes through it, so a subject never knows there is more than one. What a face can do on its
machine is **declared** by whoever makes it (`FaceCapabilities`, read as `wire.face`; R3): a door that
opens a link, an editor or the clipboard asks `cannot(wire.face, …)` and says the sentence where it
cannot. Anything a subject's `facts()` *does* — which lane is read, where the line's rows are for a
click — is done only for the face that `fronts`, or two faces at two sizes take turns undoing each
other. A second face's frame has a performance test (`test/wire/faces.probe.test.ts`).

**A phone is a face too, and its keys are the window's own** (`keymap.ts`, `wire/intents.ts`,
`wire/far-faces.ts`, `far.ts`, `far-face.ts`; §10 T3). A key the window claims is `keyOutcome`: a new
state for where the face looks, and an `Intent` for what the window does, carried out by `doIntent`
— from `Keyboard.onInput` and from a phone's act alike, so **a new claimed key goes in `keyOutcome`
and a new door in `IntentTargets`, never in the keyboard's switch**. The phone runs the keymap and the
panels itself and sends only intents; the machine folds each phone's face (`frameOf` under `as`) and
sends what moved (`farChange`) — never `now`, `clock`, `skin` or the machine's own line. What an act
starts goes on as that face after its awaits (`Heart.as` carries it in an `AsyncLocalStorage`), so
**frames are always asked for outside it** (`Heart.draw` exits it, the window's own frame is made in
`Heart.asOwn`): a frame made in a phone's turn would draw the phone's view on the machine's screen.

**The window opens before anything slow does.** The orchestrator is a model in another process; it is
started once `App.start` has drawn, by `packages/cli/src/orchestrating.ts` — `hold` hands its tools
to the window, `start` starts it and hands it back with `attachThinker` — which `tade serve` runs over
the heart the same way. Never make the first frame wait on something that talks to a network.

Put behaviour in `model.ts` and drawing in `view/`. If `app.ts` grows a rule, it is in the wrong
file and cannot be tested.

**A region's file is a leaf, and `view.ts` is the only thing that composes them.** A helper one
region uses lives in that region's file; one two regions reach for goes to `view/text.ts`,
`view/rows.ts`, `view/lane.ts` or `view/split.ts`, never left where the first of the two happened
to need it — that is how the drawing became one 4,185-line file, and it is what would put two
regions in a cycle now.

## Conventions

- **The geometry contract.** `draw` returns exactly `height` rows, each exactly `width` visible
  columns. A row that is off by one corrupts the whole screen, so every view test asserts it with
  `visibleWidth` at several window sizes, tiny ones included.
- **Measure with `widthOf` (`width.ts`) / `truncateToWidth`**, never `String.length`: lane screens
  carry ANSI, and `length` counts escape bytes as characters. `widthOf` is pi-tui's `visibleWidth`,
  reached without segmenting the glyphs Tade's own chrome is made of — the trade it makes, and the
  table it makes it from, are in `width.ts`. Call `visibleWidth` directly only outside the drawing.
- **Text Tade did not write is drawn through `printable`** (core), and nothing else: an agent's
  title, a ticket, a review, a model's answer, a file's name or its lines, a provider's error. Put
  it where the text stops being a key — at the fold where it is only ever drawn (`listsShown`,
  `shownName`, `markdownLines`, `highlight`'s `fileText`), at the draw site where it is also
  somebody's id (a note is found by its words, a hush by its reason) — and *before* it is cut or
  measured. Never in `Row.text`: it is handed painted text, and the resets a cut leaves. A lane's
  screen is the emulator's own drawing and is not scrubbed. `test/outside-text.test.ts` draws
  every such surface with escapes in it; a new one gets a case there. What it takes out is marked
  `␛` (`TAKEN_OUT`), never dropped in silence, and text somebody is about to say yes to — an
  approval's command — is read `'whole'`: every character kept, wrapped and never cut without
  saying how much (`view/approval.ts`). It is allowed only from a card: a row in Search and a
  toast's Show open the card (`openCard`), and the allow key answers only the request whose card the
  last frame drew with its button (`notSeen`, `Painted.offered`), and otherwise says why. A card too
  short for its command scrolls (`card`), and draws Allow only once every character has been on the
  screen: each row says which part it draws (`Hit.reads`), `Painted` keeps how far that has got
  without a gap (`readOn`), and a move goes no further than the rows beside the last drawn. A toast
  offers Allow only for what it shows whole. Deny is never refused.
- **Tail, don't clip.** A pi-tui stack allocates height and then cuts children off *at the bottom*,
  which would show the top of an agent's screen and hide its newest output. The window composes its
  own rows and keeps the last N itself. Do the same for anything that grows.
- **Claim as few keys as possible.** Whatever the window does not claim is typed straight into the
  focused agent, so its own keybindings keep working. **Never claim a printable character** — that
  is why push-to-talk is `ctrl+space` and not `space`: you have to be able to type a space.
- **A lane with the keyboard gets every key** — a terminal below, a split's half, the agent you
  are watching (`laneWithKeyboard`, the one reading of it). `keyAction` keeps three there:
  talking, the **leader** (`surfaces.window.keys.leader`, `ctrl+]`), after which one key means
  what it means anywhere else (`state.leading`) — escape is back to Tade's line, the leader again is
  the lane's — and **Search**, decided by what is running in the lane. An agent's (`agentHasKeyboard`:
  the agent on top, a chat, one on another machine) is always Search, however it draws. A shell's is
  `search-or-lane`: Search at its prompt and the program's own in a full-screen one — nano cuts a line
  with ctrl+k — asked of the driver as the key arrives (`WorkspaceDriver.fullScreen`, through
  `Outbox.ask`, which holds every key typed after it until it is answered, so nothing overtakes it).
  The leader then ctrl+k is the other one in each case. A list of what a lane may have is how ctrl+k
  once opened Search inside nano, so never add another key to the lane's side of that branch. The
  strip's search chip says `search` where ctrl+k is Search and the leader where the program keeps it
  (`searchIsTheLanes`, `view/top.ts`, from the last look's `LaneView.scrolling`). Not a lane: a
  panel, Tade's line, a pane with no lane, and an approval card in front, which is Tade's to answer.
- **A paste reaches a lane as its program asked for one** (`WorkspaceDriver.paste`, `pasteBytes`):
  wrapped in `ESC[200~`/`ESC[201~` only while it has DECSET 2004 on, read off its own output by the
  driver at the moment of the paste, and typed with line breaks as Enter otherwise. Handing the
  window's own bracketed paste on as bytes is what put `~text~` in nano. Never `write` a paste.
- **Key names are decided in `keys.ts`, meanings in `model.ts`.** `appKey(data, ctx)` turns bytes
  into a name; `keyAction(key, state)` decides what it means. Keeping them apart is what lets talk be
  hold-to-talk on one terminal and a toggle on another without the model knowing.
- **Hold-to-talk needs key releases**, which only some terminals report. Check
  `terminal.kittyProtocolActive` and degrade to a toggle; never assume releases arrive.
- **A key goes into a lane as a terminal with no kitty protocol sends it** (`forLane`). The window
  asks its terminal for releases; a lane's emulator offers the program in it nothing of the kind,
  so a release is dropped and ctrl, alt and escape go back to their legacy bytes — from kitty's
  `CSI u` and from xterm's modifyOtherKeys (`CSI 27;5;118~`), which pi-tui asks for where kitty
  is not spoken.
- **`addInputListener` runs before the focused component**, and returning `{ consume: true }` stops
  the keystroke there. Returning `undefined` lets it through to the agent — that is the default.
- **Nothing steals the screen while you are typing.** A pane may raise itself only for a `blocking`
  event, and only after `FOCUS_GUARD_MS` of no input. Route new auto-focus rules through
  `shouldRaise` rather than adding a second path.
- **Focus survives a refresh.** Status is polled constantly; `withTasks` keeps your place and only
  moves focus when the task is gone.
- **A project is a place you come back to, so where you were in it is remembered per project.**
  Clicking an agent, going to another project and coming back put you at the top of the list, which is
  somebody else's idea of where you were — the selection was one *window's* where it is one *project's*.
  So a `Spot` (`layout.ts`) is the agent in front and the tab below it, kept by project in `spots`. The
  agent goes to `window.json` with the rest of the view, because coming back to it tomorrow is the same
  courtesy as a second later; the tab does not, and `worthKeeping` is where that is decided — a terminal
  is a lane of the window's own, and under a driver whose lanes cannot outlive it (`detach: false`, which
  the default `pty` is) closing Tade ends it, so a tab written down is one nothing could ever go back to.
  Two doors and one rule: `whereYouWere` folds in the project you are standing in, since that spot is the
  focus and the tab themselves and is kept nowhere else — read wherever a project is left, its tab
  (`selectProject`), tabbing out of it (`focusBy`), the beat every state passes through (`withTasks`),
  which is what catches a jump that went through neither door, and the write on the way out of the
  window. `standingIn` is the other, and everything it cannot find falls back the way the window fell
  back before any of this, which is what stops a remembered place ever being worse than no memory: an
  agent that finished, was stopped or went with its task, and a plan or schedule that stays behind in the
  project it is of, all come back to the first agent, exactly as a project nobody has been in opens on
  it — only one with no agents at all comes back to the orchestrator. Arriving is `focusTask`, so coming
  back to an agent is the same act as clicking it. **The tab below had the same bug from the other side**,
  and it was the worse one: the panel went on showing the terminal of the project you came *from*, under a
  row of this project's tabs with none of them lit.
- **Rows and hits come from one pass.** `draw` returns both. A second function working out where
  things ended up is a second layout to keep in step, and the first symptom of it drifting is a
  button that does what the one above it says. `chips()` lays a row of tabs or buttons out and
  reports where each landed; positions are computed from the labels, so painting cannot move them.
- **Every clickable thing is something you could have typed.** A click resolves to a `Target` and
  ends up in the same `act()` / `focusTask` path as the keyboard. The mouse is a shortcut into the
  commands, never a second way of driving Tade.
- **Colour is decoration.** Every row must read correctly without it: `skinFor` returns the identity
  functions for `NO_COLOR`, a dumb terminal or a pipe, and tests render with the plain skin.
- **What an agent is doing is one rule: `markOf`.** Seven marks — working (a spinner), idle, needs
  you, failed, done, not running, parked — each its own shape from `glyph`, its colour from
  `MARK_TONES`. Draw an agent's state anywhere through those; a second mapping from state to colour
  is how every agent once wore the same dot. Whether an agent's turn is running comes from what it
  said (`turn_started`, `idle`), never from its lane, whose screen changes either way.
- **What the orchestrator is doing is one rule too: `onATurn` (`transcript.ts`)** — it was handed
  something and has not gone idle again, which is the whole of its turn: it runs headlessly in
  another process and has no lane to read, and a tool line left running is something *you* started
  (`ran`). The window's own title (`titleMark`), its tab at the foot (`bottomTabs`), the room the
  conversation is given (`conversing`), whether anything on screen turns (`turning`) and what escape
  means all read it, and the tab wears the agents' own turning mark (`markGlyph`) rather than a
  second vocabulary for working.
- **A look is a frame only when something in it moved** (`App.look`): a lane drew something new, the
  microphone's clock runs, or the spinner shows another frame than the one on screen
  (`turnedSince`, asked through `Window.turned` with the moment the last frame was drawn for). Never
  "anything is working" — that passed every look, thirty a second with a lane printing in front of
  you, to move a spinner that moves ten. `frame.probe.test.ts` holds both ends: a ceiling on frames,
  and a floor of a whole turn drawn one glyph a frame while nothing else changed.
- **The spinner has a clock of its own** (`Window.drew`): every frame winds one timer to the next
  `SPIN_MS` boundary while anything in it turns, and the boundary asks for news. Looks alone moved it
  at five frames a second, two or three glyphs a jump, whenever nothing printed in front. What turns
  is `turning` (`turning.ts`), and it reads the frame too — a check running on ACTIONS, INTAKE's
  going work — so a spinner you add outside the state is added there, or it stands still.
- **Work you start for someone is shown in the conversation.** An extension's action, the brief, a
  failure of the orchestrator: add it to `state.transcript` (`ran`, `said`, `suggest`, `problem` in
  `transcript.ts`), where there is room for the reason.
- **A press that worked flashes; anything that went wrong is said.** `flash(wire, …)` (`acknowledge`)
  is for *copied*, *approved*, *opened* — the press did what it said — and is drawn for `FLASH_MS` in
  the rule over the foot, which covers no control; the Window subject owes the frame that takes it
  away (`turned`). A refusal, a failure or anything somebody acts on is `notify(wire, …)` (`notice`)
  or `wire.note(err)`, into the conversation, because a flash is gone before the reason is read. The
  conversation's tab wears `•` in its turning mark's columns when a line lands while it is not in
  front (`unreadSince`, with the newest line a frame drew in front kept by the Window subject), and a
  line of Tade's own is said again once it has gone unsaid for `REPEAT_MS` (`tadeDid`).
- **A press is answered before what it asked for is** (`pending.ts`). `Router.run` holds the control
  down (`AppState.busy`, drawn as `pressed` by `Row`) while its action has not returned — so an action
  that waits on anything returns its promise, never `() => void this.x()`, or nothing is held. What Tade
  decides itself is done at once and never waited on a look for: an approval's card goes on the press
  (`answering`, kept gone by `stillAnswered` until a look no longer shows that request), a new tab is
  read off the registry (`Live.tabsNow`), a picker opens on what its harness said last and says it is
  asking. The flash goes *before* the refresh, never after it. Work another machine is asked to start
  says `starting` on its row from the press (`starting.ts`): its mark, lane and count stay that
  machine's last word, a refusal takes it back, and a machine that is not linked draws none.
- **Every exchange shows its reasoning** (`→ verb · task · "why"`). A wrong guess must be visible and
  correctable, never silently obeyed.
- **A surface is options and values; the explanation lives where somebody asks for it.** Every drawn
  surface — a settings group, a sidebar section, a panel, a footer — is a heading and then controls,
  and no paragraph. A control whose name says what it is gets no sentence under it; where the
  *consequence* is not guessable from the name, one short line, and only for the thing you are on. A
  caveat true under *every* row of a page is a mark or a clause (`~`, `over 3 runs`, `on this
  machine, not CI's matrix`), never a footnote read four hundred times. Cutting a line from the
  drawing does not cut it from the program: a setting's `means` is still what the search box matches
  on and what `tade config` prints, `runtimeSays` still says the whole of it in `tade spend`, a
  group's `about` is still searchable, and the panel that asks before an act is still where that
  act's cost is spelled out. So the test of a line is not whether it is true — they were all true —
  but whether *this* is the surface somebody would be reading it on.
- **Nothing the window runs waits on a child process.** It draws four times a second and answers keys
  in between, on one thread: a program it waits on stops both, and no key ends that wait. Saving a
  key used to be `execFileSync('security', …)`, read again on *every frame* while the page was open,
  so a keychain that wanted a word about it stopped the whole window and the only way out was killing
  Tade. Everything in the packages the window loads spawns asynchronously and every wait has a
  deadline — including the one nobody thinks of as a wait, an extension's `ready()`, which is somebody
  else's code awaited from the Settings page and which the host holds to one with `inTime`
  (`extensions/core/src/host.ts`). A standalone script the window never imports is its own process and
  may be simple.
- **A program the window waits for is started by `runProgram`** (`core/src/run.ts`): its own process
  group, an absolute path, a deadline that kills the group, never a throw. Terminal.app names its
  window after the newest process in the terminal's foreground group, and `execFile` silently drops
  `detached` — five files once said it did, and the title flickered `osascript`, `ps`, `gh`, `git`.
  `test/spawns.test.ts` keeps `execFile` and `exec` out of every `src`.
- **What the window polls is cheap and shared.** One `ps` for the whole process table, cached between
  askers; anything on a timer or drawn every frame has a performance test. If a change makes a frame
  slow, cache what it formats (as the transcript and the file viewer do) rather than raising the
  number the test holds.
- **A frame only ever answers; the look asks.** `Live`'s readers — `files`, `marksAt`, `changesAt`,
  `branchAt`, `actions` — answer from the last look and only *queue* one that is due; `lookAgain`,
  on the window's look, starts it (`onDue` asks for that look soon). They used to start it
  themselves, from the Files subject's facts, so one frame every two seconds forked three or four
  `git`s on the drawing thread — 9ms at the fold's 95th percentile, 25 at its worst, idle. A reader
  you add follows the same shape: `lookSoon` from the reader, `told` only when the answer changed.
  What a subject has on screen it hands to `Live.keepAsking`, which reads it again on every beat:
  an idle window draws no frames, and a reader read only in one goes stale behind it. A look at a
  checkout asks `CheckoutGate` first (`checkout-look.ts`) — git only where a stat signature moved.
  **And what status already looked at is not looked at again**: on a tree an agent works in, the
  marks and the files git does not track are status's (`GitSnapshot.xy`, read by `treesFrom`), and
  the window asks git only for the diff from the base. Its own `git status` is for a checkout no
  agent works in; `live.probe.test.ts` counts `gitLoad().commands.status` to hold it there.
- **Not looked is not empty.** `files` and `changesAt` answer `null` until they have looked, and the
  side draws `…` in the rows the section last took (`roomHeld`, kept by `wire/here.ts`), so NOTES
  does not jump on a switch. A first answer that is empty is still news (`told`): `…` was drawn.
- **A region whose inputs did not move is not drawn again** (`view/last-frame.ts`). `Painted` holds a
  `LastFrame`; each region is drawn through a proxy that records every field of `state` and `frame` it
  read, and next frame exactly those are compared — plain data member by member, anything else by
  identity — so a lane printing in front of you redraws the pane and keeps the rest, hits and regions
  included. Recorded, never listed: a hand-kept list of what each region reads is right until a path no
  screen exercises reads one more. Two rules follow, and both are yours to keep when you add a fact:
  **nothing handed to the frame is changed in place** (replace it — `holding` in `scroll.ts` is how the
  lanes' held lines are), and **nothing in it is made afresh every frame for nothing** — a closure, a
  `Map` — because identity is all a region can be kept over (`Window.clockOn` makes the clock once a
  day for that reason). The wire tests run with `checkLastFrame`, which draws every kept region again
  and throws where they differ. The frame's moment is rounded to the spinner (`drawnFor`) in every
  draw, kept or not, so the clock moves ten times a second and not with every look.
- **The terminal says how fast it can take a frame, and the window listens** (`pace.ts`,
  `TimedScreen` in `wire/paint.ts`). How long each frame's write took to be accepted moves a ratchet
  between pi-tui's own 16ms and the beat: up at once past half the interval, down a step after a run
  of easy frames. It only ever adds time, a held request is handed to pi-tui when the interval is up,
  and a frame asked for while a key is being answered is never held (`TimedTerminal.start` knows when
  that is) — not pi-tui's immediate render, which is only for a component with the focus, and the
  window gives none of them the focus. Nor is one asked for while a key typed into a lane is owed its
  echo (`oweEcho`, `ECHO_OWED_MS`), because a look draws that echo long after the key was answered.
  `pace` in `TADE_TIMING` says how far it went, and `held` how long a frame was kept back.
- **One read of the terminal is one turn, and what it sends is sent once.** pi-tui splits a stdin
  event into sequences and dispatches every one before anything else runs, and renders once after.
  What was per sequence was Tade's: a lane write a character (`wire.outbox`, joined per lane and sent
  at the end of the turn, a click or a notch to a lane queued in the same order) and the bindings laid
  out again every key (`boundBy` in `keys.ts`). Anything sent to a lane in answer to a key or the
  pointer goes through the outbox, or it can land before what was typed ahead of it.
- **An event is news, not necessarily a new picture** (`requestNews`, `NEWS_MS`): drawn with the next
  frame anything asks for, and on its own no oftener than the spinner turns. Only `blocking` news —
  somebody waiting — is asked for like a frame. A storm of four hundred was 115 frames; it is twenty.
- **A status beat is news only where it found something new** (`onTasks(tasks, moved)`): one that
  found what the last did keeps `revision` and draws nothing, and only a refresh somebody *asked*
  for (`refresh()`, not the timer's `refresh(false)`) is drawn whatever it found. Anything else on
  the beat draws only where it did something — the queue's advance drew every beat to show what it
  might have said — and `frame.probe.test.ts` holds an idle window to one frame in two beats.

## Scrolling, and what a notch is worth

- **Everything that scrolls scrolls the same way.** One move (`scrollBy` in `model.ts`) and one setter
  (`atOffset`, the other half of `model.ts`'s `offsetOf`): the wheel, a key and a drag on the bar each work out the
  offset they mean and land there, so none of them can disagree about where the end is. Seven surfaces
  with five ideas of the end is what "not smooth" was — three of them counted on past the last line
  there was, so a flick off the end bought a handful of notches that did nothing on the way back. A
  region that goes through those two answers all three the day it is added; one that keeps an index of
  its own answers one of them.
- **Nothing lays a region out again to answer a notch.** How far a region goes is read off its own bar:
  the `scrollbar` hit already carries `total` and `shown` because a drag needs them (`reachOf`).
  Counting a conversation instead cost two milliseconds a notch.
- **How much is in view is the rows the region drew, never the room it was given.** A pane is the one
  place the two differ — an approval card sits at the bottom of the agent's own screen and takes five
  rows off it, more for a longer command (`rowsRead` and `carded` in `view/lane.ts`, `cardRows` in
  `view/approval.ts`, read by the drawing *and* by the look). Sized
  from the pane instead, a screen with more lines in it than fit reported everything in view and
  answered the wheel with nothing at all, and only while the agent was waiting on you — which is what
  made it look intermittent.
- **What a notch is worth is a ramp, never a step** (`scroll.ts`). A terminal reports a notch and never
  says whether the hand is on a wheel or a trackpad, so the rate is read. A step put the line at
  `RUN_MS`, so an ordinary mouse wheel fell on the trackpad side of it and moved one row a detent while
  the same wheel turned slowly moved three: four notches of one even turn came out `3, 1, 1, 1`.
  Between `DRAG_MS` (a finger travelling) and `RUN_MS` (a detent on its own) it slides, and what
  rounding leaves over is carried to the next notch (`Wheel`), so a run of them is even and adds up to
  exactly what the hand asked for. A terminal grid moves by whole cells and that is the ceiling: even,
  in step and predictable, never sub-cell.
- **A flick that arrives in one read is one move** (`Mouse.turn`, settled by `settle`). Notches add up
  while they are one run — one region, one way round, shift alike — because a clamped move summed
  lands where the notches would have; a turn back starts a run of its own. Each notch is still worth
  what the ramp says as it arrives. Anything else — another pointer event, any key — settles the run
  first, since typing takes a lane back to its newest line and a notch answered after that undoes it.
- **The wheel is swallowed wherever it lands, scrollable or not.** Tade draws exactly one screen and
  never scrolls one, so a notch handed back is the terminal library moving a viewport of its own,
  which is the window sliding under you.
- **A notch sideways is sideways and nothing else.** pi-tui reads only 64 and 65 as the wheel, and
  took left (66) for the right button — a menu opened wherever a swipe crossed, since Ghostty puts
  one between every few notches of a swipe up or down. So `TimedTerminal` hands it over upright
  (`sidewaysNotch`) and says it was turned (`turnedSideways`, read like `answeringKey`): it slides
  what has a bar along its bottom, on a `Wheel` of its own, and is never handed back as up or down.
  And a movement of the hand goes one way (`AxisLock`): a notch the other way on its own is the
  swipe not being straight and answers nothing; `TURNED_AFTER` in a row turn it.

## Selecting text

- **A selection is bounded to the region it was started in.** The window is regions side by side, not
  one flow of text, so a selection that took whole rows between its two ends took whatever else was
  drawn on them: dragging over an agent came back with the sidebar's queue and its agents down the
  left of every line but the first and the last. Which columns those are is read off the map
  (`scrollAt`, then `extentOf` across), like everything else about where something ended up.
- **And it is anchored in the region's lines, never in the rows it was made on.** A region scrolls, so
  an offset into the rows on screen means nothing the moment those rows go — which is what "selecting
  over more than a page does not work" was: press, scroll, and the selection was made of cells that no
  longer pointed at anything. So the drawing declares what it drew (`Drawn.regions`, a `Region` in
  `selection.ts`: the region's own lines, which of them landed on its first row, and which rows those
  are), for the same reason it declares the hits. The ends are lines of that region, projected back
  onto whatever is drawn now (`cellsIn`), an end that has scrolled out of view taken at the edge it
  went past; and what is copied comes out of the lines rather than off the screen (`spanText`), so it
  is the whole span and not the part still visible.
- **Three regions have one** — the conversation, the agent's screen and the terminal. The
  conversation's lines are its own; a lane's are the scrollback the window is holding (`Frame.held`),
  which is honest about the limit: **as far back as Tade has read, and no further.** Everywhere else —
  the side, a panel, the ACTIONS page — a selection is still the rows it was made on, because none of
  those is a thing people drag over pages of.
- **A second press on words takes the word and a third the line, and lights it** (`wordAcross`,
  `Painted.takeWords`), as a terminal does: the first press still does what one press does — the
  conversation's opens the line — and a control, the line you type on and a file keep their own.
- **Only a drag, or Cmd+C on what is lit, touches the clipboard** (`litText`, `Keyboard.copied`;
  `wire/mouse.test.ts` holds it). Two presses a moment apart are also what clicking into the window
  twice is, and copying the word they took — "orchestrator", off the empty conversation's legend —
  threw away what had been copied somewhere else. A press let go in the cell it was pressed in is a
  click however far it wandered (`backWhereItStarted`), and movement inside that cell is no drag.
- **The far end of a *live* drag is deliberately not anchored.** It follows the pointer, so content
  moving under a hand that is holding still is what **extends** the selection — which is what makes the
  wheel during a drag, and the scroll at an edge (`drag-region`, on a timer like the file's), do what a
  terminal does. It is fixed where the drag is let go, so nothing slides afterwards.
- **A link is a control and text, and which it was is only knowable on the way up.** Everything else a
  click presses is something the window drew; a link or a file reference is a *reading* of somebody
  else's words (`selectableText`), so a press on one starts a selection like a press on the words
  around it, and only a press that never moved opens it — a line with a URL in it was otherwise a line
  no selection could be started at. `www.` counts as a link and is opened over https, which is also
  what stops the path pattern claiming it as a file nobody has; a bare `example.com` does not, because
  nothing tells it from `report.md`. Where it opens is the one seam that reaches the machine
  (`AppOptions.open`), so a test is handed an opener that records the command instead of running it.
- **The line you type on and the file you have open select out of one model, because two would drift.**
  A word is the same run of letters in a file as on the line, shift and an arrow reach the same way,
  and what a second press takes is not something anybody should have to learn twice — so `input.ts`
  answers for both (`spanOf`, `wordAt`, `clickedSpan`, `lineKey`, and its own `offsetOf`/`placeOf` into
  the text) and only who is pressed
  on behalf of differs. At pi's editor every change is made by **pressing the keys a person would
  press** (`putCaret`, `cutSpan`), never by reaching into the editor's state: slower, and right about
  everything reaching in would have to be taught — a grapheme of four code points, a paste collapsed to
  one marker, a line that wraps. The drawing is the editor's too; the selection is laid over the rows
  it drew, placed in the text by matching them (`rowStarts`), because a second description of how it
  wraps would be right until the day it was not.
- **The viewer's `Edited` is Tade's own, so the press it needs lives in it** (`cutSelection`, beside
  `back` and `joinUp`): a selection taken out is one operation, not one press per character, because
  the presses copy the file's lines and four thousand of them was six hundred milliseconds. A test
  holds it to what those presses say, case for case, so the two can never differ about what one press
  takes. Only the anchor is kept (`FilePanel.anchor`) — the other end is the caret the edit already
  holds, so the two can never disagree about where the selection reaches — and it is laid over what the
  viewer drew, in its cells (`onLine`, `laidOver`), never in a second reading of how the body slid.

## The lower pane: the orchestrator, terminals, and chats

Three kinds of thing share one row of tabs, and only the first has no lane: the orchestrator runs
headlessly in another process, a terminal is a shell, and a **chat** is an agent with no task
(`core/src/chat.ts`, `workbench/src/chats.ts`). Everything the pane already does — the lane the
keyboard is on, the capture and its scrollback, the bar, a selection dragged over it, find, the split
— works on whichever is in front, because all of it is keyed on the lane id in `state.bottom` and
nothing else. **Add a kind here by making it a tab, not by making a second pane.**

- **A chat's tab is in `state.terminals` like a terminal's, and what makes it a chat is its id.**
  `isChatLane` reads that; `terminalsOf` keeps it under every project because its `project` is `''`,
  which is a chat *having* no project rather than being filed under one. A second state field for a
  second kind of tab would be a second answer to "what is in front".
- **The `+` is a menu** (`bottom-new`, `bottomNewItems`), because one button cannot mean two things.
  **ctrl+t still opens a terminal without asking**, and the menu says so on that item — a key that
  used to do something must not become a key that asks. A menu is the only way to *choose* a
  harness, so the `new-chat` action and its `run:new-chat` row in the search box are the typed path
  to one in the default harness: a click here still has to be something you could have typed.
- **A chat's own `≡` offers less, and what it leaves out is the point** (`chatMenuItems`): nothing
  runs a command in it, nothing clears it, and nothing renames it, because its name is its harness
  and its number and the number is what the orchestrator steers it by. Its Close says *the
  conversation stays* — Tade never held the conversation, so closing is `stopAgent` and nothing else.
- **A chat needs no working mark on its tab, and the orchestrator does.** The orchestrator has no
  lane, so `onATurn` is the only way to see it is thinking; a chat's screen is right there under its
  tab. A mark would be a second vocabulary for what the pane already shows.
- **Nothing in the window decides where a chat stands or what it is told.** Both are `openChat`'s,
  which is the one door, so the orchestrator's tool and the `+` make the same decisions.
- **A closed chat comes back on its own number, from a list** (`Bring a chat back…` on the `+`, the
  `reopen-chat` action, the `chats` panel, `wire/chat-picker.ts`): the closed chats whose harness
  kept the conversation, then the other conversations a harness keeps in your home, each named by
  the first thing said in it. All of it is asked of each harness's adapter through the workbench
  (`chatSessions`) and brought back through the door `tade_chat_reopen` uses (`reopenClosedChat`),
  with its tab back where it was first opened (`LaneRecord.openedAt`, which `chatsFrom` orders by —
  never the last start, which for chats the window reopens at once is a race). What it ran in the
  background did not come back, and the window says so; a harness that could not be read is named
  in the panel rather than drawn as an empty list.
- **Another machine's orchestrator is a fourth kind, and has no lane either** (`talk-tab.ts`): a
  tab per remote beside this machine's own (`talk:<machine>`, which no lane id can be), drawing that
  machine's conversation in the strip where this one's goes, with the same line. `withTerminals`
  keeps the tab, a click is `showTalk`, and `talkingTo` is the one reading of which machine is in
  front. Below "Projects on other machines" is what it sends and how.

## Lanes that draw their own screen

A program on the alternate screen — Claude Code, an editor a shell was pointed at — keeps no
scrollback for anybody else to move, and draws its own controls where nothing in a capture says which
cell is one. Both facts are **declared by the driver, per lane**, never guessed from what was launched:
a shell with `vim` open in it is the same situation as an agent that draws its own conversation.

- **Whose the scrolling is, is `LaneScreen.scrolling`** — `window`, `lane`, `nobody`. `lane` means the
  program also asked for the mouse, so the notch goes to it (`wheel` on the driver, behind
  `capabilities.pointer`) and it scrolls its own conversation; `nobody` means it took the screen and
  wants no mouse, and then nothing moves, honestly. Before this, turning the wheel over one did nothing
  at all and drew a bar with no thumb. The bytes are the program's own encoding and never a guess
  (`wheelBytes`, `drivers/core/src/wheel.ts`): a report in the wrong one is not a scroll that misses,
  it is characters typed into it.
- **Such a lane gets a mark down its side rather than a bar.** A bar is drawn from three numbers — how
  much there is, how much is in view, where in it you are — and the window has none of them. Drawn as
  one anyway, `lines` is the height of the screen and the screen is what is in view, so it came out an
  empty track that looks exactly like a bar that is broken; with an approval card over the pane the two
  differed by five rows and a thumb appeared, saying something true about the capture and nothing about
  where the program is in its conversation. So `gutterBeside` (`view/rows.ts`) reads
  `LaneScreen.scrolling` and draws the column from it: the bar where the scrolling is the window's, a
  dashed rule the whole height (`skin.scrollElsewhere`) where it is the lane's — never a thumb, because
  a thumb is never the whole track — and the plain track where it is nobody's. Neither mark is ever
  given a hit, so neither lights and neither can be dragged, and `reachOf` finds nowhere to go, which
  is what keeps the keys honest too: a handle that moves nothing is worse than no handle.
- **Tade keeps the cells it drew and the lane gets the cells it drew.** The only way to press the close
  on Claude Code's files-changed panel is for the bytes to reach the program — but then Tade cannot
  also use those cells for click-to-focus, drag-to-select and its reading of the paths in the text, and
  a click that goes to the wrong one feels broken in both directions. What Tade drew is the header, the
  column down the side, the approval card, the divider, the tabs; what the lane drew is its screen,
  `place` and `link` included. So on such a lane Tade's own recognition of a path *steps aside* rather
  than winning the cell (`laneLines` in `view/main.ts` is handed `null` for its linkers, which is not
  `[]`): a path that lights up under the pointer and then hands the click to the program is a worse lie
  than not offering it. A pane that has not got the keyboard still answers a click the way it always
  has, by taking it — which is what makes sure one click always lands in Tade and nobody can be shut
  out of their own window.
- **Two declared facts and no guess.** It has to have taken the screen (`LaneScreen.scrolling`),
  because only then are the rows the window drew the rows the program thinks it has; and it has to have
  asked for the mouse (`LaneScreen.pointing` — `nobody`, `press`, `drag`), which is apart from
  `scrolling` because one lane answers the two differently. `drag` is what decides **how you select**:
  a program that asked about movement selects for itself and copies the way it copies, and one that
  asked only about presses keeps Tade's drag — which is why the level is a level and not a flag. A
  program that asked to be told about movement with no button held is `drag` too; the window never
  sends that, because the pointer crosses a pane far faster than the window draws and its own hover is
  made of those same moves.
- **`pointedIn` and `screenRows`** (`view/lane.ts`, beside `rowsRead`) are the one reading of all of
  it, because the rows a region draws are not the rows the program has: a lane is made the size of its
  pane and then read back in what is left, so under an approval card drawn row 0 is row five of the
  lane, and a press told otherwise lands five rows above what was pressed. Nothing is remembered about
  what the program did with it; what it draws in answer is read on the next look, as the wheel's is.
- **A lane's screen is read once and cut, not read again per notch.** A capture costs what it asks for,
  so reading `rows + scroll` lines back on every look cost a millisecond per two hundred lines
  scrolled, four times a second, for lines that had not changed since the agent printed them.
  Scrollback above the live screen cannot change — an agent appends, it never rewrites — so the lines
  are held with how deep the lane was when they were read (`HeldLines`) and the screen is cut out of
  them (`cutFrom`); only the bottom is asked for again. That is also what puts the text and the bar
  beside it on the same frame: the wheel cuts, where it used to move a number and leave the text until
  the next look. **A cut that reached is the whole answer** — what a notch changed is where the window
  is looking, not what the lane holds, so there is nothing to ask the driver at all (`reslice` says
  whether it reached; only false asks for a look). Asking anyway cost a screen read a notch in every
  lane in front of you: 81 ms of a 735 ms flick spent being told that nothing had changed.
- **Over the live rows a cut is drawn and still looked behind** (`Held.cut`, `wire/held.ts`): the
  rows a program may be rewriting are as new as the look that read them, which is as new as any
  frame, so the first screenful up is cut at once and `reslice` says false; waiting for the look
  instead was 19 ms a notch with the text behind the bar, against 2 now. **Never older than the last
  look**: where a look answered from above them while the lane printed, the rows wait for one. The
  count asked for is rounded (`asking`) and a pty capture is answered by any fresh frame that covers
  it, because each notch asking one line more was a frame made and waited for; and a notch through
  held lines tells the driver, once a look and only while the lane prints, that its bottom is still
  watched (`keepWatching`), so coming back down after a long read finds a frame ready.
- **Lines are only held where the scrolling is the window's** (`keeping`), because that is the only
  place the fact they rest on is true. A program on the alternate screen repaints every row in place
  and never gets any deeper, so the depth the held lines are keyed by never moves: every look found the
  lines it already had, and the pane froze on the first screen it ever read. That is what "the Claude
  pane does not scroll" was once the notch was reaching the program — it scrolled, and the window went
  on drawing a photograph of it. Nothing is lost by not holding them: such a lane has no scrollback to
  ask for, so a capture is one screen.

## Controls and panels

- **Colour means something, or it is grey.** The footer keeps only Extensions, Settings, Mute and
  the anti-sleep hold, grey unless something wants you (amber: an extension to set up; red: sound
  to cut off, or sleep being held off right now). What each one says and wears is one function
  (`labelled`, `view/foot.ts`) — a label and a colour decided in two places say two things — and
  the rule it applies is that **the colour is what pressing it does**. `go`, the green half of the
  pair, is the press the window would *like* next: mute's way back is one, and an anti-sleep hold
  is not, so it sits grey until it is held and red while it is. Starting an agent and opening a
  project have their `+` where agents and projects are; search's key sits by the talk key. Don't
  colour a button for identity. The strip's chips follow the same rule from the other side: one is
  drawn only while it has something to say, at its own width, and
  its colour is what pressing it does — `updatesChip` says one thing at a time, a run going first,
  then the reload a moved Tade is owed, then how many could move.
- **A voice says words, and only the front of them.** Everything the window speaks goes through
  `speakable` (`core/src/speech.ts`) first: a code fence waits for its other half and is then dropped, a
  path is said as its file, and no ear ever hears a backtick. An answer from the model is summarised
  (`spokenSummary`) — a few sentences of the finding, then "the rest is on screen", because it is, and
  reading a whole answer out is how people learn to stop listening. And **mute is now**: the sentence
  being said is cut off where it is (`Speaker.stop`) and what was queued behind it is dropped
  (`VoiceSurface.silence`), because the moment you press it is the moment you needed it. Neither is the
  window's own arithmetic — add to those rather than trimming a string before you hand it over.
- **Build rows with `Row`, never by concatenating strings.** `new Row(width, skin, pointer)` then
  `.text()`, `.button()`, `.tab()`, `.keys()`, `.field()`, `.check()`… and `.right(r => …)` for the
  group pinned to the right edge. Each control records its own hit while it draws, measured before
  colour, so the hit map is the same with any skin. A row that does not fit drops its right group,
  then its tail — never its width.
- **Every control has the same width painted and plain.** Add a look to `skin.ts` for both `COLOUR`
  and `PLAIN`; `test/hits.test.ts` compares the hits of the two.
- **A button names an action; it never types a command.** Add the action to the `actions()` table of
  the subject that answers it, never to a hub. If it needs more than a click, it opens a panel, and
  **a new panel is a folder in `panels/`**: `state.ts` for what it holds and what a key or a click
  does to it (tested in `test/panels.test.ts`), `view.ts` for how it is drawn, its arm in the `Panel`
  union and in `panelKey`/`panelClick`, its entry in `drawPanel`, its slice of `PanelContext`, a
  scenario, and an app test that opens it through the whole window. Then carry it out in that
  subject's `submits()` table, putting any failure back into the panel rather than behind it. A panel under about 250 lines all told joins `panels/small/` instead of
  taking a folder — and the dispatch stays a dispatch: what a key does to your panel is a function
  in your own file, never a branch written out in `panels.ts`.
- **Every panel is drawn in the same shell** (`panels/frame.ts`), and a panel that grows its own
  answer to any of these four questions is the bug this file exists to stop: nine panels grew nine
  answers to them, and only one of the nine was ever right. How big it is, is
  `panelSize` — the room there is, up to a `max` worth being wide, never over the strip at the foot,
  and a `needs` only where the body is fixed the whole time the panel is open (a menu); one whose
  body changes under you — a list being filtered, a form whose category switches — takes the window, or
  it moves between the click that chose a row and the click that presses it. Never a number somebody
  typed, which is what capped Settings at twenty-eight rows however tall the terminal was. How its body scrolls and
  where its bar goes, is `column` — the head above, the body with `bar` beside it, the two rows at
  the foot pinned under it — and the body keeps `scroll` in the panel's own state plus `following`
  wherever it has a selection to follow, because `atOffset` turns that off when the wheel or the bar
  moves it: the keyboard moving brings the body back to the row it is on, and scrolling yourself leaves
  the keyboard where it was. A page key or an arrow reading down it answers `scrolled(panel, by)` and
  never sums `scroll` itself — the window makes the move (`panelMoved`) against the bar it drew, and a
  body following its keyboard moves from where the bar says it was drawn (`Reach.at`), not from its
  `scroll`: eleven panels counted on past their last screen, and the patch reader paged from where it
  had been left rather than from what was on the screen. The two rows at the foot are what it last
  said, then the keys with its buttons. Two panels side by side is `beside`. How a row looks is
  `rowLook`: the marker says where the keyboard is, the lighter ground says what the mouse is over,
  and they are never the same thing —
  a menu drawing the pointed item as *chosen* made the keyboard appear to move when only the mouse had.
  How tall a row of its list is, is `listRow` — `ITEM` rows, all of
  them that row, all of them pressing it: a list of one-row items is a column of targets the height
  of a line of text, which is what three reworks of Settings left as the complaint. A search box is
  `searchRow`. Nothing cuts its own rows with `slice` to fit: `rows.slice(0, room)` is
  what took the setup page's own Save button off the bottom, and a cap with `+7 more` under it is what
  the Spend table said instead of scrolling — three times on one page.
- **Never offer a click where nothing is drawn.** The screens test fails on it — it found the task
  menu doing exactly that, and controls left clickable under a popup.
- **A list an extension keeps is narrowed to the project you are standing in** (`rowsHere`,
  `view/list.ts`), and narrowed *before* the section decides anything about itself, so a project
  with none of them has no heading either and the badge counts what is in it here. One poll serves
  every reader, which is the whole design of a list — so what comes back is every project's, and the
  side drew all of it everywhere. The match is the row's own answer about whose work it is, never a
  second list kept per project; a row that names no project is drawn wherever you are, because
  absent means nobody could say.
- **Items down the side are tabs** (`tabList`, `tabbed` in `view/rows.ts`), and **every one of them
  is two rows**: a name and what it *is* on top, what it *counts* under it (`view/list.ts` for the
  rows an extension keeps, drawn there because the ACTIONS page draws one too). One row made the two
  halves fight for the columns a name needs, and the name is the one that cannot be abbreviated
  without lying — `#418  …     draft ✗ checks` is what a review looked like in a side twenty-eight
  wide. So a row's name is guaranteed its columns and what is pinned at the right gives ground at its
  own *left* end, because the edge is where the eye lands and the last mark is the one worth keeping.
  An agent is two rows — its
  name, and what it is doing under it (`doing`) — and a note is two rows only where its words run
  on, broken where they would break with its buttons showing; a row of room between tabs, a margin
  and an end on each side (`skin.item`). One row read as a line and three rows of ground as a slab;
  two was chosen by looking at all three drawn. The one you are on has an accent for its left end and
  a ground; the one under the pointer a lighter ground; the rest nothing — in the same columns and
  the same rows, so lighting one moves nothing. A ground is a cell's background, never rows of
  half-block characters: a terminal draws a glyph inside the font's height, and with lines spaced out
  they leave dark hairlines. An item's name is `shortened` with `…` before whatever is at its end,
  and its buttons are quiet glyphs (`Row.icon`: `×`, `≡`) that appear under the pointer and light in
  turn — `×` in red — never pushed off the edge by a long name.
- **`×` on an agent closes it**: stopped and taken off the list (`closeAgent`). It asks first only
  when that would lose something — a worktree of its own with work not merged. Stopping without
  removing is in its menu. Closing every agent that has finished at once is the cleanup beside
  AGENTS (`close-done`), which always asks and names what it would close — a button that empties
  the list without a word is one nobody presses twice.
- **The row along the top is one ladder, both ends of it.** `view/top.ts` draws the wordmark, a tab
  per project and the `+` at the left, and what wants you, what is working, search and the talk key
  at the right — and `LADDER` is the single ordered list of how much of each is drawn, richest
  first, with both ends measured (a probe `Row` per end, the left memoised per detail level) before
  a step is taken. Two ladders would fit the two ends of one row against each other. Adding
  anything here means adding a field to `Fits` and a step to `LADDER`, never a width check of your
  own. Two ladders would fit the two ends of one row against each other, so both ends are steps of
  this one: the tabs from counts to marks to the one that matters most to nothing, the total from
  words to figures to nothing. The talk key is the one thing that may never be given up.
- **More projects than room is a rung of that ladder, and never a cut row.** Past the rungs that
  draw every project, `Fits.hide` lets a tab go in the `⋯` beside the `+` — a chip whose menu
  (`MenuSubject` `projects`, `projectsMenuItems`) is the projects with no tab, each carrying what
  its tab would have said. Which ones keep a tab is `tabsShown` (`view/top.ts`): the ones arranged
  first, plus the one you are in, which is never in the menu. **Not recency**, though it is the
  obvious other answer: where a tab sits is already somebody's to arrange (`moveProject`, Move left
  in a tab's own menu), and choosing the visible ones by where you have been would be a second,
  silent answer to the question the arrangement already answers. It is the **last** thing the row
  gives up — under the total at the right, under the tabs' counts and under their marks — because
  it is the only thing here that takes something off the screen rather than shortening it, and a
  row of plain names that fits still has every project one click away. The three hiding rungs are
  the three above them again in the same order, so the first thing putting a tab away buys back is
  the marks. The `⋯` says how many have no tab and carries the most urgent mark of all of them, so
  a project asking for a decision says so from inside the menu. **Where nothing fits at all the
  tabs are measured against the whole row**, because `Row.build` then drops the right-hand group
  whole: a tab put away for columns that are not going to be drawn is a tab given up for nothing,
  and that bug showed up as one tab and a `⋯2` on a 56-column screen that used to fit three.
  Nothing is cut from the program either way: `ctrl+shift+1–9` and Search reach every project
  whether it has a tab or not.
- **A project tab says what is happening in its project, and a figure that cannot be placed is not
  drawn.** Two projects and two plain names said nothing at all — which of them the spinner at the
  right belonged to, least of all — so each tab carries the marks the agent list carries
  (`projectStandings`, `view/top.ts`): what wants you, what failed, what is working, what is queued,
  what is sitting there, in that order, and `✓` where something finished and nothing is left, which is
  the whole of "is everything I asked for done in there?" answered without going there. It is a fold
  over the panes on every look and a tally nobody keeps — status is a query, and a count held anywhere
  would be wrong the moment an agent finished. The marks go *inside* the tab, which costs them their
  colour, because whose a mark is, is the entire point and a glyph outside the block belongs to the tab
  on its left as much as the one on its right; every mark has a shape of its own (`markGlyph`, beside
  `glyph`) for the same reason. The figures at the right stay everybody's — `next-waiting` goes to the
  agent that wants you wherever it is — so with more than one project open they say whose in a clause:
  the project where everything counted is in one, and how many otherwise, the way `over 3 runs` makes a
  figure readable. That clause is **not** a step of the ladder: a total is drawn with it or it is not
  drawn, and short of room what a narrow window gives up is the total, since the tabs are still counting
  an inch to the left.
- **A tab's `×` closes the project and stops nothing**, and that is the whole of the fix for a
  button that did nothing at all. It was refused while any agent was running in the project, which
  is every project anybody works in: four tabs, four live agents, four `×`s that looked broken, with
  the Close in each tab's own menu greyed out beside them. Closing is about what Tade *lists*
  (`closeProject`, `wire/projects.ts`), so the agents keep working in their lanes and the count is
  **said** — in the notice, in the tool's answer, and as the Close item's note — rather than refused
  on. The other tabs' buttons are the first thing `LADDER` gives up for room, and **the tab you are
  in keeps its own** (`Fits.manage: 'here'`) down to the last rung, the other tabs' names cut with
  `…` (`Fits.cut`) before it goes: giving every `×` up at once took the close away from anybody
  with five projects open in 180 columns, leaving a right-click nobody guesses. A row of whole
  names that fits is still worth more than it, and once tabs go in the `⋯` it comes back. A `×` is
  never drawn for a project in the `⋯` — the tab you are in never goes there — and both are held
  over every width in `top.test.ts`.
- **A section's heading holds a set of controls, and the main one is a button.** `Section.actions`
  (`view/rows.ts`, fitted in `view/sidebar.ts`), the button last: the small ones are chips (`Row.chip`, `skin.chip`) — the same
  block two columns narrower, so they read as the same set without reading as wide as the `+`.
  Short of columns a heading gives up its count first (the list under it is the count), then the
  small controls, the one nearest the button first (`headingFit`) — but where there is no button
  that reason is gone and the order flips, the count outlasting every control, because a folded
  section is its heading and nothing else. A destructive one is red only under the pointer, as
  `Row.icon` is. A control with nothing to act on is not drawn: the eye and the cleanup appear
  when an agent has finished, and the eye stays while it is hiding one. It is `actions`, a list,
  and it is worth checking you wrote the `s`: spread conditionally into the literal — the idiom
  everywhere here — a key `Section` does not have is not a type error, it is a control nobody
  ever sees, which is how the SMART QUEUE's `plan` and the whole plan view behind it went
  unreachable for as long as they existed. `test/dead-keys.test.ts` asks that question of every
  spread in the repository now; a golden screen only answers it for what is already drawn.
- **A section with nothing in it folds itself away; it never goes missing.** `Section.quiet` says
  the section has nothing to list, and `sectionOpen` reads it: quiet is shut unless you opened it,
  everything else is open unless you folded it. A folded heading still says something — its count,
  or its `note`, or the `brief` where a narrow side has no room for the note — because a heading
  that says only its own name is the section not being there, which is what the SMART QUEUE used
  to do. Folding and opening are a choice (`toggleSection`, remembered in `window.json` as `folded`
  and `opened`), and only what differs from what the section does on its own is written down.
- **Agents are dragged into order** (`dragAgent`, `dropAgent`, `inOrder`), by project, and the order
  is remembered in `window.json`. The window takes hold with `heldAgent`, reading every agent's row
  once when pressed: the list redraws in its new order as it is dragged, and measuring against that
  would move the place being aimed at. Tab and the agent numbers follow the same order.
- **A panel draws only from its `PanelContext`.** Anything it needs that the app state does not hold
  (settings, models, a diff) goes through `Frame.panel`, answered by the owning subject's `panel()`,
  and anything its keys or clicks need goes through `PanelInputs` from its `inputs()`. Menu items are
  the one exception: they belong to no subject, so `frameOf` and `panelInputsOf` fold them out of
  `menus()` themselves. **Add the fact to both, and add an app test that opens the panel through the
  whole window.** The screen tests build
  frames by hand, so they will pass while the real window hands the panel nothing — which is how the
  Spend panel, the task menu and Settings all once opened empty.
- **Something that opens out of a panel and may pass its edge is a popup**: return it from
  `drawPanel` in `popups`, placed relative to the panel. `draw` lays popups over the panel and makes
  whatever they cover unclickable.
- **Say "agent", not "task", on screen.** People think of the thing down the side as an agent
  doing some work; the code calls the worktree a task because that is what the domain model is.
  Labels, notices and menu items use the first word; identifiers keep the second.
- **Don't ask when a sensible default exists.** **+ New agent** makes `agent-N` and opens pi at once
  rather than opening a form — the agent's own prompt is where you say what it is for. A panel is
  for a question only you can answer.
- **A project existing is not somebody asking for an agent.** Adding one, and opening the window on
  one, start nothing: a project with no agents draws the empty screen (`view/empty.ts`), which is a
  place rather than a gap. Adding one used to make `agent-1` so there was somewhere to type, before
  that screen existed — and it was never used, because it stood for nobody's work. An agent comes
  from a task, from **+ New agent**, or from the orchestrator. The one thing opening *does* start is
  what was working when Tade closed (`reopenLost`), which was interrupted rather than taken away.
- **A panel keeps its height while you use it.** Panels are centred, so one that grows by a row
  moves under the pointer and the next click lands on the row below. Reserve the space for a
  warning, and give a list a fixed number of rows — Open project did both after a double-click
  went into the wrong folder.
- **Footer buttons outlive footer hints.** A row that does not fit drops its right-hand group, so
  put buttons there only after measuring: say keys and positions only where there is room. Measure
  before you add one — a fourth button moved every width at which the strip gives a figure up by
  its own 14 columns (`plan-strip.test.ts`), and under about 68 columns the figures go entirely.
  That is the intended order, not a regression: a figure here is one click away on the page it
  opens, and a control that is not drawn cannot be reached at all.
- **Don't import a library's types if they bring the DOM.** highlight.js's definitions pull in the
  browser's lib and change `ReadableStream` in unrelated packages; `highlight.ts` loads it with
  `createRequire` behind a small interface of its own.
- **A menu is a subject and its items.** `MenuSubject` says what was right-clicked (an agent, a
  file, a changed file, the branch); `*MenuItems` in `panels/menu/state.ts` list what can be done,
  with `off` saying why not; `App.fromMenu` carries each out. A row with a menu shows `≡` under the pointer as a
  `{ kind: 'menu', subject }` hit, and `subjectOf` maps a right-click to the same subject.
- **A dropdown opens at the control that opened it, never at a corner of the window.** A click
  hands its action the control's place (`Pressed`, the hit's row and first column), and the menu's
  anchor says `control`: `view.ts` hangs it under the control, or over it where there is no room
  under — the strip — clamped to the screen. The strip's thinking level once opened at
  `columns - 30`, over the conversation and over the strip itself (`test/dropdowns.test.ts`).
- **An agent's screen is read from the bottom.** pi draws from the top of its terminal and stops at
  its prompt, so `renderMain` drops trailing blank rows of an `agent` lane and pads above. Never do
  that to a shell: full-screen programs count rows.
- **Redraw on output, not on a timer.** `Lanes.watch` subscribes to every lane in front of you — both
  halves of a split, since either may be typed into — and a print is looked at **at once**, no
  oftener than the floor while it streams (`Looks.printed`, `printedWait`); the quarter-second tick
  is only the fallback. **A key into a lane asks for no look of its own** and draws no frame of its
  own unless it changed something Tade draws (`Lanes.toLane`): a look asked for by the key landed
  before the program answered, found nothing and held the echo a whole floor behind it, and the
  key's frame armed pi-tui's throttle just as the echo needed it. Its echo is *owed* instead — the
  first print after it is not held to the floor, its frame is not paced, and the first frame of it
  is drawn at the end of the turn rather than on pi-tui's timer (`Outbox` → `Looks.typed` →
  `oweEcho`) — which took a `cat` lane's echo from 12/26 ms (p50/p99) to 2.4/3.9, level with the
  line's own (`pnpm bench window --lane`). `frame.probe.test.ts` holds that no echo is held for the
  terminal's pace.
- **A lane's screen is that lane's** (`wire/shown.ts`). Every screen handed to the frame says which
  lane it was read from, and `Lanes.owned` — run where the frame is made, so no door the focus moves
  through has to remember — swaps in the lane now in front's own last screen (`KEPT_SCREENS` of
  them, each as read at its newest line) or a blank one, and asks for a look. Never another lane's:
  switching agents drew the one you had left under the new one's name for up to a beat, and a look
  already part-way through reading the old one put it back.
- **A lane is told a size only about itself, and only once it holds still** (`wire/fitting.ts`),
  because the program answers every one by drawing its whole screen again. Lanes are sized from the
  layout with `grow: false`: a conversation with the orchestrator draws the pane in fewer rows — the
  newest, as an approval card does — and never resizes the agent, which used to be twice a turn. The
  grow itself is held (`grownSince`, kept by `Window`, read off `frame.layout.grow`) while the line is
  open or for `GROWN_HOLD_MS` after, so an answer does not shrink under the person reading it. A size
  that moved is told after `SETTLE_MS` of stillness — a window being dragged was thirty resizes a
  second — except to a lane in front never sized here; every live lane in the project is fitted, not
  only the one in front, so going to one is not watching it reflow; and a terminal resize is a look at
  once (`Repaint.watch`'s `resized`).
- **The keyboard has three places to go.** A panel, when one is open; the orchestrator's line, when
  `dictation` is not null; otherwise `state.keyboard` — the agent pane or the terminal in front.
  `keyAction` claims almost nothing while a terminal has it: a shell needs tab and ctrl+c. Moving
  the keyboard is always a click (`pane`, `terminal`, `bottom-tab` targets), never a key a shell
  would want.
- **Terminals live in the workbench, not the window.** `Workbench.openTerminal`, `runInTerminal`,
  `readTerminal`, `searchTerminal`… are what the window, the orchestrator's tools (`ToolHost`) and
  voice (`VoiceTerminals`) all call. The window only draws the tabs it is told about by `Live`, so a
  terminal the orchestrator opened appears the same way one you clicked open does.
- **A divider is a hit, dragged.** Lay a `{ kind: 'divider', edge }` under the line; `Window` takes
  the pointer's capture on press so every movement is a `drag`, and `resizeTo` turns a cell into a
  size. `draw` clamps it through `resolveLayout`, and `App.remember` keeps it.
- **Lists that can outgrow the screen scroll.** Lay a `{ kind: 'scroll', area }` hit under the rows
  (first, so everything drawn on top still wins), add the area to `ScrollArea`, and let the wheel, the
  keys and the bar all land through `scrollBy` / `atOffset` — see **Scrolling**. An index of your own
  is a fifth idea of where the end is.
- **Anything that scrolls has a bar down its right** (`scrollbar.ts`, `barBeside` in `view/rows.ts`): a
  column the region gives up, a thumb saying how much is in view and where, and a
  `{ kind: 'scrollbar', area, total, shown }` hit on every row of it carrying what it was drawn
  from — so a drag becomes a line to scroll to (`grabBar`, `scrollBarTo`) without laying the region
  out again. Anything *wider* than its pane gets the same bar lying along the bottom (`barAcross`),
  drawn only where there is somewhere to go: one on a pane that fits costs a row to say there is more
  when there is not. Where the region is a lane, the *window* owns that column: take it off the size in
  `paneSize` / `captureTerminal` too, or the lane draws its last column under the bar — and reach for
  `gutterBeside` rather than `barBeside`, because whose the scrolling is decides whether a bar is
  honest at all (see **Lanes that draw their own screen**).
- **The cursor is the window's to draw.** A capture is text; where typing lands comes from the
  driver (`Live.screen`, `Frame.paneScreen` / `terminal.view`) and is laid on the cell as a block
  (`blockAt`, `skin.cursor`) on whichever of the pane and the terminal has the keyboard — and never
  on a screen scrolled back from it, where the cursor is not.
- **A file is read in the window, and typed into a little.** The viewer finds (`ctrl+f`) and goes to
  a line (`ctrl+g`) in one bar that takes a row of the body, so the panel keeps its height; clicking
  the text puts a caret in it (`{ kind: 'caret', line }`, the column from how far along the hit the
  click landed) and `ctrl+s` writes it back. It is for the short edit, never a replacement for the
  editor the button beside it opens: a file only part-read or binary is not typeable at all
  (`editable`), and a save is refused outright when the file moved on disk underneath — agents are
  editing these files while you read them. An `Edited` remembers where each line came from, so a
  line nobody touched keeps the colour the whole-file pass gave it and only the line you changed is
  coloured again: colouring a megabyte on every keystroke is tens of milliseconds. **A picture, a
  film, a sound or a PDF is not read here at all** (`shownByItsApp`, `Files.openFile`, every door, a
  change's too, since git says only that it differs): it goes to the machine's own app, by a list of
  extensions and never "anything binary", because handing a file to the desktop is also how a program
  gets run; only where that fails is the viewer what is left. A PDF is recognised by its `%PDF-` too,
  since some have no NUL where the viewer looks for one. **Only a file somebody chose**: a door that
  picks one itself (`Files.openChanges`) takes the first change the viewer can show and never starts
  another program.
- **A changed file opens in that same panel, with what git says drawn into it** — one surface, so a
  diff you can read is a diff you can fix. Every door to a file's changes goes through
  `Files.openChange` (the CHANGES row, the two menus, and `openChanges` for an agent's), and the
  patch reader is the other thing (`Read as a patch`): a whole task's changed files, stepped through, read-only.
  The rules the drawing turns on:
  - **The thing being edited is the working file, and nothing else is ever in the buffer.** A diff has
    a kind of line the file does not — one that is gone — so the inline view is a *list of rows over*
    the file (`panels/file/inline.ts`), each either a line of it or a gone line carrying its own text.
    A gone line has no number, no caret hit and nothing laid over it, and `ctrl+s` cannot write one
    back because it was never in what a save writes.
  - **A row is not a line, so everything that counts either must say which.** `panel.scroll` and
    `inputs.lines` are *rows*; a caret, a selection, a match and `panel.line` are *lines*; `drawnRow`
    and `lineAtRow` are the only crossings, and `inputs.diffRows` is handed in whether the diff is
    being shown or not, because turning it on has to know where a line will be drawn and turning it
    off where the row at the top of the view is.
  - **What git said is keyed by the lines git read, never by the lines the panel has now**
    (`Edited.from`): a line nobody touched finds its own mark however much is typed above it, a line
    typed since is an addition nobody has asked git about, and a gone line is placed by the next line
    that still knows where it came from — placing it by the line itself made it jump below the line
    you were typing on, on every keystroke.
  - **The sign is the answer and the colour is the emphasis**: `+` green, `−` red, a blank for context,
    in a column of its own in front of the numbers (`fileBodySize`'s `inline`). A golden screen, a
    pipe and `NO_COLOR` all read the sign.
  - **The chip is drawn on or off** (`Changes`, `ctrl+d`), and pressing it is what asks git
    (`Router.applyPanel` → `loadFileDiff`): a toggle that appears only once it is on is one nobody
    finds twice. A save asks again, because what was saved is what the diff is now of. A file that
    matches its base says so in words — `+0 −0` is a figure drawn for an answer that is not one.
  - **A line is written on, and the words are the person's** (`comments.ts`, the box in
    `panels/comment.ts`, kept by `wire/comments.ts`): a line's number or `c` opens the box in the
    file's one bar, as it does under the patch reader. It goes to Tade by default, or — tab, on the
    same comment — to an agent over `steerAgent`, the one whose change it is first; one a line,
    kept per review in memory and sent together. **The hunk is an agent's text**, so Tade is handed
    it above `THEIR_WORDS` (`ask`'s `about`) and only the words go under it and into `said`, where
    `namedBy` reads authority. What could not be delivered stays kept and is said. The away view
    draws no diff, so it has no comments: a diff is a reading of its own (`add-away-surface`).
  - **It is never on with `formatted`**, for `asking`'s reason: laid-out Markdown has no line of the
    file to mark. Each turns the other off, so `showsDiff` is the one answer everything else reads,
    and the heading pins its own controls before the path, which gives way (`shownPath`) — a heading
    that pushes its controls off the row is a heading nobody can press.
- **Extensions reach the window through the host, never by name.** Their status items come from
  `ExtensionHost.statuses()` (polled in `tick`, never awaited by a frame) into `Frame.statuses`; a
  click opens the `extension-view` panel on `host.view()`. Add a hook to the extension port rather
  than a special case for one extension here.
- **A page an extension writes may have tabs and a window, and both are declared.** An extension's `view`
  is somebody else's document, so what shape it has is the extension's to say (`viewTabs`,
  `viewWindowed`) and the window draws the tab row and the window row from *that answer* — never from
  anything read off the text, and never on a page that offers neither, which is drawn exactly as every
  page was before either existed. The keys are the Spend panel's, because a page with tabs and a window
  is the same thing twice and nobody should have to learn it in two places: `tab` moves through the tabs,
  ← → through the windows, and a page that offers one of them does not answer the other's keys at all.
  **What a day is, is the window's** — `sinceOf` (`spend.ts`), the same three windows the Spend page has,
  `today` by default — and what is handed over is the *moment* rather than the word, so nothing
  downstream can invent a second idea of a day; "this window" means one moment everywhere, which is why
  it is the window's own (`Wiring.openedAt`) and not a clock each subject reads in its own constructor. A
  tab pressed is a different page, so it is asked for then and there rather than on the next status beat,
  and the tab each extension was last on is remembered while the window is open — not across a close,
  because a tab written down is one an extension may have renamed.
- **Every panel scrolls under the wheel, as a region and not as a keypress.** `draw` lays a scroll hit
  under each panel (`panel`, and `panel-side` for the list down the side of one that has one), and the
  wheel, a key and a drag on its bar all land through `scrollBy` and `atOffset` with the rest. Settings
  is why this rule is written down: it had no offset at all, so the wheel over it was answered by
  *pressing its own down key* — a notch moved what is **chosen**, one setting at a time, jumping over
  the ones between — and it drew no bar, because nothing knew how long the form was. One bug, twice. A
  list panel must still keep its selection in view (window its rows around the index) and use the
  height it has, never a fixed handful of rows.
- **The orchestrator line is pi's own `Editor`** (cursor, wrapping, undo, paste markers), drawn by
  the app into `Frame.input` and boxed by `inputBox`. Keep `state.dictation` in step with it
  (`syncLine`) — everything else reads the dictation. Opening it never changes the panel's height.
  Each line it drew carries an `{ kind: 'input', line }` hit, and a click on one goes back to the
  editor as a click on its own row: it knows its padding and its wrapping, so it, not the window,
  works out which character you meant.
- **What you type to Tade is journaled** (`said` events) and comes back with ↑/↓ (the editor's
  history) and ctrl+r, only while the line is open — anywhere else those keys are the agent's.
- **What is on that line is the orchestrator's, not the focus's.** Moving to an agent, a terminal, a
  panel or a picture's question changes where the keyboard is and may never change what is half-written
  at Tade. So the text lives in `orchestratorDraft` whether or not the line is open, `dictation` being
  null says only that it is *closed*, and `leaveLine` and `openLine` (`model.ts`) are the only two
  doors: one keeps what was on it, the other puts it back. A rule that each of a dozen call sites has to
  remember is a rule half of them forgot, which is what "switching focus removes the things we typed"
  was. The editor is not emptied either — a closed line is simply not drawn (`input` in
  `wire/keyboard.ts`) — so the caret and the selection are where they were left too. A panel is the one
  text a click may throw away, because dismissing one is an act rather than a focus moving; the file you
  have open is not, and `panelDismiss` asks what escape asks before it loses an unsaved edit.
- **Escape stops what is thinking; ctrl+c throws away what you typed; neither ever does the other's
  job.** This is not Tade's invention — pi, Claude Code and Codex all answer these two keys this way,
  each interrupting the turn and each leaving the editor exactly as it was — and a window full of other
  people's panes is no place to invent a third convention. So escape never deletes a character: it stops
  the orchestrator's turn (`Orchestrator.interrupt`), leaving the session id, the conversation and
  everything already said alone, because the orchestrator is never introduced again and interrupting it
  may never be a way of restarting it. What a harness can do mid-turn is declared
  (`capabilities.abort`) and read through `offer()` (`thinkerOffers`); one that cannot says so in its own
  words rather than swallowing the key, which looks exactly like a stop that did not work. ctrl+c empties
  the line, the pictures going with it and a search part-way through, and with nothing left to throw away
  closes Tade — "clear input, then quit", which needs no timer, because the second press has nothing to
  clear however long you took over it. Because escape already closes panels, what it means is decided in
  one pure place (`escapeMeans`) and is always exactly **one** thing: a panel, then whatever else has the
  keyboard (pi interrupts its own agent on escape and a shell's editor wants it too), then a history
  search, then the turn, then stepping off the line — which only ever happens with nothing on it to lose.
- **Closing gives the prompt back in about a second, and a second ctrl+c is never asked to wait.**
  Everything on the way out — `App.stop`'s own closes, then `closeAll` in `cli/src/quitting.ts` — is
  closed side by side by one moment (`closeBy`, core). Whatever is late or threw is named on stderr,
  the late not waited for, and anything still holding the process open after that is not a reason to keep the
  terminal (`endSoon`). A close you add goes in one of those lists, never as a bare `await`. Once
  closing has begun, any signal ends Tade at once (`onSignals`), because a SIGINT listener is what turns
  Node's own answer off — but a hang-up never does: closing the terminal closes the window as quitting
  does, from then on nothing is written to it (`hangingUp`), and the second SIGHUP the shell passes on
  is the same one. A write to a terminal that has gone is an `EIO` a moment later, which reads as a
  crash, and on macOS the first write to a stream Node has not made yet never returns, so write to
  the terminal through `process.stdout`/`stderr` and never a stream of your own.
  `quitting.test.ts` times a real process with everything hung, and closes a real pty under one.
- **Keys the window keeps are config** (`surfaces.window.keys`, listed once in `KEY_BINDINGS`):
  `appKey` names them, `keyAction` gives them meaning, the shortcuts sheet and Shortcuts settings read the
  same list. A new shortcut is a binding there, never a literal key in `app.ts`.
- **Splits are one helper** (`splitView`): an agent's pane (`state.splits`, a shell beside or below
  it) and the bottom panel (`state.terminalSplit`) both draw through it, and the app sizes both
  halves with `halves()` — the same arithmetic, or a lane is resized to a size it is not drawn at.
  `splitFocus` says which half typing goes to.
- **Anything you click is a button, not a glyph**: menus (`≡`, `▾`), close (`×`), a model or harness
  chip. A bare character is too small a target.
- **ctrl+v is read where only Tade can read the clipboard, and passed on where a program can**
  (`pasteGoes`, `pasting.ts`). A terminal pastes text on Cmd+V and nothing reads the clipboard
  but a program asked to, so a lane gets `0x16` and its program reads its own — pi pastes files,
  a picture or text, Claude Code a picture, a shell keeps quoted-insert. On Tade's own lines the
  window reads it (`Images.paste`): the orchestrator's line takes a picture first, as pi does
  beside it, then every line takes the text, handed in as a bracketed paste so each field takes
  ctrl+v exactly as it takes Cmd+V — dropped, and said, if the keyboard moved before the
  clipboard answered. Settings choosing a key keeps ctrl+v as the key. How each terminal spells
  it is `pasteKey`, captured by hand (`keys.test.ts`): Ghostty sends `ESC[118;5u` under kitty
  and, for Cmd+V with no text on the clipboard, the key itself (`ESC[118;9u`); Terminal sends
  `0x16`, nothing at all for that Cmd+V, and breaks a pasted line with a bare `\r`. `pbpaste`
  writes in the locale's encoding, so it is run in UTF-8.
- **Cmd+V never reaches the window with a picture** in Terminal, so the orchestrator's line also
  offers a picture it finds on the clipboard (`watchClipboard`, only while the line is open). It
  is **watched, never asked**: one `osascript` that lives while the line is open, in its own
  group, prints a line only when the pasteboard's count moves and ends itself once Tade is not its
  parent, where an ask every three seconds was twenty processes a minute; Linux has no count, so
  it is still asked. Tests pass a stub `clipboard`: a developer's clipboard is not a test's to read.
- **The mouse selects.** Dragging over anything that is not a control selects text and copies it on
  release; the terminal cannot, because the window reports the mouse. The rules are in **Selecting
  text** — a selection is bounded to its region's columns and anchored in its lines, never in the rows
  it was made on.
- **A region that scrolls says so, and gets selection across pages for free.** Return a `Region` in
  your drawing's `Drawn.regions` — the region's own lines, which of them landed on its first row,
  and where those rows are — and `view.ts` moves it with your rows the way it moves your hits. The
  selection is then anchored in your lines rather than in the rows on screen, so scrolling carries
  it, the wheel and a drag held off your edge extend it, and copying gives the pages of it that
  are off screen (`selection.ts`; the conversation does it in `view/strip.ts`, the two lane screens
  through `laneRegion`). A region that does not declare one still selects, only within a screen.
  Never work the numbers out a second time somewhere else: that is exactly the drift the hits
  avoid, and a region that says the wrong line copies the wrong words.
- **Agent panes and terminals scroll back** through their lane's scrollback: the wheel sets
  `paneScroll`/`terminalScroll`, the tick captures that much further back, and typing returns to
  the newest line.
- **What drawing costs is tested** in `screens.test.ts` over every scenario. If a change makes a
  frame slow, cache what it formats (as the transcript and file viewer do) rather than raising it.
- **A setting is a row in `settingsOf`**, not a control in the view: give it a `kind`, a `means`
  sentence, and `live: false` if Tade only reads it at start — the panel draws the control and the
  *on restart* label from that.
- **A page of the same settings over and over is one of them at a time.** Projects and Intake
  declare `SettingGroup.scoped` (the scopes, the selector's lead word) and each row its `scope`;
  `panels/settings/scopes.ts` is the one selector, its keys and its rows, and a row with no scope is
  on every one of them. Never a second selector for the next page that needs one.
- **A name is the one column that cannot be abbreviated without lying**, so the Spend table is laid out
  from the room there is (`spendColumns`, `panels/spend/view.ts`): the figures take what a figure takes,
  the share meter gives ground first, and everything left is the name's. Past that it wraps (`nameLines`)
  and only then ellipsises — and everything cut is cut with `cap`, which says so. Two names that stop
  dead against the next column read as one unreadable row, which is how this was reported.
- **A figure that is not elapsed time says so, and says it the same way everywhere.** `13d 3h` off a
  machine that has been on since breakfast reads as a bug and is not one: twenty agents over an afternoon
  each ran for the whole of their own afternoon, and a run is wall clock from start to stop, so one that
  finished at noon and sat in its lane until the window closed counted the wait. Both are true and both
  are surprising, so both are said — `runtimeSays` in core is the one sentence, read by `tade spend`, with
  `workedSays` beside it for the other half — and the window may never *explain* it differently from
  them. `over 3 runs` is what makes such a figure readable, so it is drawn whenever the figure is and is
  never a step of a ladder that drops it. It sits on the line **under** the head's figures rather than
  beside them: the head carries two times where it carried one (`1h 32m working · 2h 5m open`), it has no
  columns to spare, and a clause one line lower is still read every time — a footnote at the foot of a
  page is what this may never become. The two words are the two the columns under them are headed with,
  so the page says which is which once and in a word.
- **A name is cut to a slot, and a figure is drawn at its own width.** An agent's name down the side
  is cut to its cost slot, never to its cost (`taskRow`, `view/rows.ts`), which is also the room its
  close and menu take under the pointer, so `$10.00` arriving does not cut it again; and `duration`
  keeps two units past an hour (`2h 0m`), so a figure does not change shape on the hour. But **no room
  is kept for what is not there**: a project tab's marks, the strip's figures, its chips and the day's
  money are drawn at their own width, and a part with nothing to say is not drawn. Columns held for a
  mark, a word or a wider figure were blanks against a rule (`│   2h 5m │`), which read as something
  missing — worse than a figure growing a digit moving what is beside it. The strip's rules are owed by
  the part before them and drawn only when another part follows (`seams`, `view/foot.ts`), so a part
  left out leaves no rule hanging and no two side by side.

## Projects on other machines

Another machine's Tade this one is an owner of (`remotes.<name>`, linked by `wire/remotes.ts`) is
drawn from what its away view sends — the projection the link holds.

- **`machines.ts` is the only reader of a projection**, and the drawing never sees one. A link
  reads it for its shape, not field by field, so a title can be anything; the fold reads each field
  as what it should be or not at all, bounds it, and reduces every string to text (`printable`,
  core). Anything new drawn from a remote is a field of `Machine` added there, never a read of
  `Held.projection` in a view. `machines.test.ts` draws a title full of escapes on every surface.
  **Everything else it says is `Machine.detail`**, folded by `machine-there.ts` through the same
  readers (`machineThere`): its findings, requests, doors, plans, warnings, check runs and the
  documents its tasks produce, out of the projection — and `about`, what it said it is when asked as
  its owner (`/api/machine`, asked on the beat by `wire/remote-machine.ts`, with the round trip). A
  machine whose link is down keeps both, so a page says `as of 14:02` and never *none*;
  Settings › Remotes draws `about` as each remote's connection block (`settings-remotes`). Two
  more are asked only while somebody here looks (`lookingAt`, `machine-looks.ts`): its public
  name's records, looked at there as Settings › Remotes opens and on its Look again
  (`/api/records`), drawn under its public name as of when, every record whole; and its scorecards
  while /evals is open on a grouping (`GET /api/evaluations`), drawn as that machine's own section
  under this one's in the same columns (`cards-there.ts`, `figures.ts`), over all its work, never
  added in.
- **Its tabs are grouped under its name**, after this machine's, which carry no name — they always
  come first, and a `this Mac` there ran into the first tab: a chip per machine whose menu
  (`machine`, the Remotes subject's) is its projects, then a tab per project carrying the marks that
  machine drew (`remoteStanding`), with its `×` and `≡` on the ladder's rungs as a tab here
  (`Fits.manage`). The `×` is that machine's own close at its door (`/api/act/close`, offered by its
  row's `can`, `wire/remote-project.ts`); the `≡` (`remote-project`) is every item a tab here has,
  each act that cannot cross the link off with where it is done. Short of
  room a machine folds its tabs into its chip (`vps ⋯2 !`) before a tab of this machine's goes in
  the `⋯`, and the place you stand in keeps its tab. The figures at the right stay this machine's.
- **Standing in one is `state.elsewhere`, never `state.project`**, which stays the local project
  every subject acts on. It is in front only while no agent here is (`elsewhereOf`); `goElsewhere`
  keeps where you were, `whereYouWere` and `refocus` leave the spot and the focus alone while it
  is, and a beat with an agent here in front lets go of it.
- **There is no remote layout: the side and the pane there are `renderSidebar` and `renderMain`**,
  drawn out of a state and a frame in which that project is the one here (`seenThere`, `side.ts`).
  That machine answers what its own window draws the project from (`/api/side`, `@tade/web`'s
  `side.ts`, built by `wire/web-side.ts` with `hereOf` — the very reader of FILES, CHANGES and GIT
  here — and asked every `SIDE_MS` while you stand there, `wire/remote-side.ts`): its `AgentPane`s,
  spend, schedules, requests, checkout, notes and the focused agent's route, vitals and offers. The
  drawing is handed that machine's ids as they are there (they are its text too), and every target
  in the two regions is carried to the machine on the way out (`thereTarget`, `carriedTo`) and back
  for the pointer (`hereTarget`). `test/same-there.test.ts` is the definition: the same project
  local and through the scripted link draws the same rows below the tabs. A Tade there too old to
  answer is drawn from its projection through the same views (`fromProjection`), said once. A
  control whose action means *this project* (`+`, add a note, a shell, `X`, all/next) is that
  machine's while you stand there (`Subject.elsewhere`, looked up before `actions`;
  `wire/there-acts.test.ts` presses each). What is on its disk — a file, a change, its branch's
  menu and branches — is read there (`/api/disk`, an owner's route whose far half
  `wire/web-disk.ts` confines every path to the tree the side was drawn from, links followed) and
  opened in the very panels here (`wire/remote-disk.ts`), marked as that machine's
  (`FilePanel.there`, `BranchPanel.there`, `ConfirmPanel.there`, `PromptPanel.there`). What those
  panels write — a save, a discard, a switch, a new branch, a rename, a pull — is one ask of the
  same route, done there by `checkout-write.ts` as here, a save only over the file as read: **a
  panel marked `there` is carried out only by `Subject.submitsThere`/`promptsThere`**, never by the
  handlers here, so nothing reaches this disk. Read as a patch is the patch reader marked
  `DiffPanel.there`, each file read there; Ask is typed, unsent, into the terminal here to that
  agent's lane; a line comment on it, or on that agent's file in the viewer, goes only to that agent
  (a checkout there has nobody to tell, `commentable`), as that machine's `steer`, its hunk
  narrowed and the review packed to fit `BOUNDS.said` (`wire/comments.ts`). What needs this
  machine's desktop (editor, file manager, search) is off in its menus (`not from here`). Its ACTIONS
  tab is that machine's (`/api/side`'s `actions`, asked only while shown, kept under the carried
  id), and its shell tab is a terminal here to that lane (`/api/attach` with `lane`, `Place.tab`).
- **A row there is a row here, and the machine is a value in its id** (`there.ts`). Its agents, its
  queued work and its schedules are folded into `AgentPane`, `QueuedView` and `ScheduleView` with ids
  `@machine␟id` (`there`, `refOf`) and drawn by `taskRow`, `queueRow` and `schedulesSection` — so
  `×`, `≡`, a right-click, `‖`/`▶` and a schedule's card are the same controls with the same action
  names. The handler that answers each (Agents, Queue, Schedules, the mouse) asks `refOf` first and
  hands one there to `ThereDoor` (`wire/remote-agent.ts`), the one carrier: an agent's acts are that
  machine's away verbs (`/api/act/<verb>`, keyed, `was` echoed), a schedule's and a retell are its own
  tool calls (`MachineActs.pressed`, `queue/change`). Its menu is the same builder's (`thereItems`),
  each item off with that machine's `cannot`, its link being down, or why no link carries it — and
  never off because its `can` did not list it: whether this machine may ask is that machine's to
  answer at the act. A view or a handler with a second branch for another machine is the bug
  this replaced. A document there is found by search as one here is (`documentsThere`,
  `search.ts`), its row a press (`remote-document:<machine> <task> <name>`) that copies it here over
  the link and opens the copy in the viewer, written ones only — and one on a machine whose link
  is not up stays a row saying it is read once that machine is linked, never dropped in silence.
  What `seenThere` derives is the same object for the same inputs (`projected`, `lanedPanes`), or the
  side is drawn again from nothing every frame a lane prints (`last-frame.test.ts`).
  A request's row in INTAKE there is a press too (`remote-request:<machine> <item>`, a name the router hands the
  rest of only because it ends in `:`), into a page that only reads (`panels/intake/there.ts`):
  labelled with its machine, its own words under this machine's `MATERIAL_LABEL`, and approving it
  said to be that machine's — on its tab, or Tade asked to tell it — with no act on the page.
  What another machine's judge flagged is on /evals' Judge tab under `ON <MACHINE>` (counts out of
  verdicts, open ones oldest first, the probability grey — `panels/evaluations/elsewhere.ts`); its
  plan windows are under its row on Spend (`plansThere`), never in this machine's PLAN list.
- **A remote agent is opened by its row** (a `task` target carrying its machine, `Place.agent`), and
  the pane is the agent pane here: the one header (`project › Task [agent] actions +`, the harness,
  model and thinking pickers, ctx and `×`, carried there — `worker/harness` and `worker/thinking`
  as that machine's own tool calls, the model from its menu) over its lane, which is a terminal
  here that is the agent there (a press on one whose lane runs there, or enter, `Place.lane`; one
  opening at a time per agent), sized as an agent's lane here (`Fitting.thereSize` is `paneSize`),
  typed into there (`laneThere` in `paneLane` and `laneWithKeyboard`) and, like an agent's lane
  here, never a tab below (`TerminalTab.agentThere`). Until it runs, its screen read over the link
  (`/api/agent`, every `LOOK_MS`, `screenOf`). The approval card's answers and *Open its agent* are
  that machine's (`FOCUSED_THERE`: `remote-allow`, `remote-deny`, `remote-attach`).
  `wire/remote-agent.ts` is the subject, owned by `Remotes` so `app.ts` never heard of it;
  everything rides `link.request`, the held connection, never one of its own.
- **With another machine linked, the `+` asks where first** (`wire/new-where.ts`, the `new-where`
  menu): this machine's row first, so enter does what the `+` did before there was a second —
  `newAgent`, or the lower pane's own `bottom-new` items — then a row per project on each machine,
  and a machine that takes nothing now off with why. An agent there is that machine's own
  `task/create` and `worker/start` through its gate (`MachineActs.pressed`: a press here, so no
  words are carried), on words asked first (`new-there`), because it never starts one told
  nothing; a terminal there is a login shell in that project's root as it says (`shellIn`), in an
  attached lane. With none linked nothing asks, and the key for a new agent never does.
- **Typing into one is a terminal in the lower pane, never a second pane**: enter (or the first
  control) asks that machine for its line (`/api/attach`), the link for how to run it there, and
  opens a lane `remotes/<machine>/<n>` titled with the task there (`workbench/src/attached.ts`) —
  so the pacing, scrolling, selection and find a terminal has come with it, and the one already open
  is put in front rather than a second. It is no project's terminal: `terminalsFrom` never lists
  one, its menu is Find and Close (`attachedMenuItems`), and nothing types a command into it.
- **It is kept up by `wire/remote-terminals.ts`**: its `sh` wrapper (`HOLD`) writes how it ended
  beside the home's runtime files (`endedAt`) — `lost` for the link's own exit for a connection
  that went — and a link live again runs every such terminal to that machine again in the same lane,
  at its old size, in front if it was, said once in the lane and the flash; one closed, one that
  ended there and one whose agent that machine no longer has a line for are left. A way handed back
  with `proving` (mosh) that has not got through by then is run another way in the same lane, and
  said. **A lane run again under the same id is another lane**, so `Lanes.watch` keys what it
  watches by when the lane started, not by its id.
- **Its orchestrator is a tab of the lower pane** (`talk-tab.ts`, the subject `wire/remote-talk.ts`,
  owned by `Remotes` like the agents): that machine's conversation out of its projection (`talk`,
  read by `machines.ts` a line at a time, paragraphs kept), turned into this window's `Transcript`
  so the strip draws it with `transcriptLines`, and a last row saying where a message typed there
  stands (`talkSays`) — so nobody takes it for this machine's. **The hub this conversation is one
  with has no tab** (`FleetConversation.sharesWith`, filtered in `RemoteTalks.facts`): its turns are
  folded into this strip as they run there (`wire/fleet-talk.ts` → `withThere`), the machine's name
  as the mark on what was asked, and the hub folds each machine that exchanges with it the same way
  out of the copy it was told (`joinedBy`). Only that machine's own live lines fold — never one it
  folded in (`there`) or read from its record (`read`), which may be this machine's turn coming
  back — and `withLater` draws its record once, matched by `sameLine`, marked with the machine the
  exchange says said each entry (`ConversationReply.said`, by when it was written; `saidOnIn`),
  since a partition past the projection's budget and Tade's news arrive only that way — unmarked
  where nobody can say, never guessed. **What is typed on its tab is
  `/api/ask/ask` there and nothing here, however that goes**: `App`'s keyboard `say` asks
  `Remotes.say` first, a refusal or a link that is down is a line on that tab with what was typed,
  and no `said` line is written. Escape there means its turn (`talkBusy`, put in the state by the
  subject for `escapeMeans` and `turning`), stopped with `/api/ask/stop`. Unread is per machine, as
  `unreadSince` is for this one: what was there when it was first heard is not news.
- **"Since you were here" is asked when a link comes back after `AWAY_MS` of silence, or first in a
  window** — read off the held value (`RemoteTalks.moved`), never off the journal's word, because a
  wake redials live → dialling → live and `wordOf` hears nothing. `/api/since` takes how long ago the
  link came back; the card (`missedOf`, `missedLines`) stays on its tab until a message is sent
  there or the link comes back again, and is said once in the strip.
- **Down is drawn from what it last said**: the chip wears `○` (`machineMark`), the rows stay with
  their ages as of `asOf` (`ageThere`, the remote's moments moved by `skewOf` into this clock), and
  the heading says `as of 14:02` — never an empty list.
- **Moving work there is four presses in four places, one door** (`wire/moves.ts`, owned by
  `Remotes` so `app.ts` hears of it only as the project door it hands `Remotes.action` and the
  `handsOver` it hands `Agents`): queued work's card says `Start on vps` where `Frame.startsOn`
  names that machine for its project and `startsOnFor` lets it leave; a machine's menu along the
  top lists `Hand <task> to vps` for each agent running here whose project it holds
  (`Moves.menuItems`, `chose`); an agent's own menu, where a person looks before closing the lid,
  says `Hand to vps` for each machine holding its repository, off with why (`handItems`); and Settings › Remotes
  folds them under one line per machine, opened on a press (`remote:fold:`, `SettingsPanel.opened`,
  walked through `remotePresses`): a row `Move <project>` for each project that machine holds
  (`ProjectMove.there`), with the one press that is next — hand its work over, close it here, the
  last asked twice (`CLOSE_AFTER_MOVE`) — and the ones it does not hold under one line of their
  own, each opened there by a press of its own. What
  comes of a hand-over is said in the strip when it comes, because it comes on a later beat.

## Drawing the queue and a plan

What waits on what, and what may start, is core's and the **change-the-queue** skill's. These are the
rules for *drawing* it, and they live here because `queue-view.ts`, `queue.ts` and `plan-graph.ts` are
the window's.

- **Looking at queued work is never starting it.** Clicking it opens what it is — the chain it is in
  drawn as boxes, every wait's reason, what its agent will be told, where it came from — and starting it
  is its own act (`Start now`, its menu, `tade_queue_change`), which goes through the queue so that what
  started it and why is written down.
- **`next` is the front of the resolved tree, not everything that happens to be waiting** (`shownBy`,
  `queue-view.ts`). The front is what starts as soon as what it waits on finishes: work behind one
  running agent is next and says how much is ahead of it, the second piece of a chain is not, and work
  that will not start by itself — held, paused — is not next either, it is *the reason* nothing is.
- **An empty list says which of those it is, in the words of the reason it actually is**
  (`queueEmptySays`, `queue.ts`). One sentence for every case reads as a bug the moment one of the
  cases is untrue, which is what sent somebody looking for this code. And what a *control* emptied,
  that control is the reason for — because it is the one thing that can be done about it, where
  `release-notes waits for a time` reads as stuck and is one press from being in the list.
- **What it shows is two questions, and so two controls** (`QueueView`). `all` and `next` are
  *positions* in that tree and are a scope, one of the pair always on; waiting for a clock is a *kind*
  of queued work, and is a switch beside them (`timed`). Drawn as a third exclusive choice it took the
  slot the ordinary case wanted, so "everything that is not on a clock" — much the commonest thing to
  want — had no button at all, and a fourth would have been a second spelling of `all` in every project
  with no schedules in it. Split, the missing view is `timed` off at either scope, and `next` with it on
  is the other thing three buttons could not say. So the switch is the **only** thing that hides a
  clock. It is one project's and outlives the window, like where you were standing and what you folded,
  and only a view that was narrowed is written down. **A control that is hiding something is always
  drawn**, however little else is in the section: a switch you cannot reach is work hidden with no way
  back to it.
- **The section itself is always in the side**, whether or not anything is in it, because a place you
  look is worth more than a row you save: with nothing queued it folds itself away (`sectionOpen`) and
  its heading says that same reason — the shorter way of saying it where a narrow side has no room for
  the sentence.
- **A column is a priority, and a pane out of room scrolls rather than folds.** Every drawing of the
  queue puts a piece in the column its depth in the resolved tree gives it (`treeStems`,
  `plan-graph.ts`), so work that can run side by side lines up under work that can run side by side,
  however long the chain is and whatever a filter leaves out. Folding the indent back at some level is
  the one thing that may never happen: it puts two pieces that cannot run together in one column, and
  the column is the whole of what the drawing says. So a deep chain reaches further right than its pane,
  and that is answered sideways — the side and the picture of a plan are laid out in the room they need
  and shown through the room there is (`slid`, `ui.ts`), with the bar lying along the bottom
  (`barAcross`). What is pinned at the right of a row stays pinned to the **pane** and not to what
  scrolls under it: a button a deep chain put out of reach is a button that is gone.
- **Every plan is one screen, and it is the away page's answer** (`state.plans`, `view/plans.ts`):
  what wants you, then what is under way with each plan's whole graph, then what is done, and one
  plan opened. Reached by `ctrl+shift+p`, `/plans`, an effort's heading down the side
  (`plan:<name>`) and a PLANS group in search. Its rows are folded only while something looks
  (`Plans.rows`, kept against `Live.revision`), and its rules are `runs-shape.js`'s: a word changed
  on one is changed on both, or `plans.test.ts` says so.
- **`drawPlan` never gives up and says a chain as a list of names** — the boxes and the arrows are what
  say what waits on what, and a list says none of it. Why a piece waits is drawn as that same tree
  (`drawWhy`), never as a list of edges sorted by name: the reasons hang off the waits they explain,
  wrapped rather than cut, and the lines that join them are the queue's own, because two drawings of
  one relationship drift apart.

## Search, and asking what a sentence meant

- **Search matches letters; asking is what happens when the letters are not enough.** `ctrl+k` is a
  pure ranking of what Tade already has (`searchResults`, `search.ts`), and that is what answers
  instantly and what answers when nobody is set up. A sentence is not letters to match, so when what was
  typed reads as one (`isSentence`) and no single row came back that is plainly the whole of it
  (`worthAsking`), a shortlist drawn in code (`shortlist`) goes to whoever offers to read one (`meant`
  on the extension port). Code does the recall, a judge does the precision, and what comes back is *rows
  added under `MIGHT MEAN`*, never a reordering of what is there: the same entries, doing what they
  always did when chosen. Only ids that were offered come back, nothing invented is shown, nothing is
  run, and an answer that arrives after the box changed is dropped — somebody is watching it, and a list
  that moves under their hands is worse than one that says nothing.
- **"Nothing matched at all" was the wrong bar**, and it is the shape of bug that hides in a rule that
  reads as careful: a sentence is long and a name is short, so what a sentence matches is never a name
  and is always letters scattered down some long label — every letter of `what the run` is in
  `Telemetry › What the brief counts`, in order, and means nothing by it. One of those was enough to
  silence the question for good: over the three-word sentences somebody would actually type, 418 were
  silenced that way. So what counts as an answer is every word of the sentence that carries meaning, in
  one row's own name, and **more than one of them** (`answered`, `wordsIn`) — one word found is a word
  found, and an agent called `coverage` answering "what is the coverage" is exactly the guess this was
  built to stop making. Asking alongside is safe for the reason it always was: what comes back only ever
  adds rows.
- **What search matches is what is happening, not only what things are called.** Every entry carries it
  (`SearchEntry.about`, composed by `happeningOn` and `happeningIn` in `happening.ts`): what the agent
  is doing, what it was asked for *verbatim*, what queued work waits on and why and what its agent will
  be told, how the checks stood at the commit in hand, and the notes about it. Derived on every look and
  never a store of its own — what an agent is doing changes while you type — and out of what the window
  has already polled, so it costs no disk, no git and no clock: the panes are status's last look, the
  work is a fold over the journal in memory, and the checks are `seenActions`, which answers and never
  goes looking.
- **The two halves match it differently, and that is the whole of why it does not flood.** A **name** is
  short, so letters in order are evidence. `about` is a paragraph, and letters in order through a
  paragraph are evidence of nothing — so the letters only ever find it as a **whole run**, ranked below
  every name match, with the line that said it shown as the row's `preview` so it says why it is there;
  and the **shortlist** counts a word said outright in it far above a name that merely spells that word,
  which is where `coverage` finding the agent raising it actually happens.
- **A path somebody names outright is one row, and never a folder Tade went and read.** Everything
  else search ranks is what Tade already has — every project, every worktree — and a document an agent
  wrote under Tade's own home is in neither, so "open the research you just wrote" had no answer at
  all. An absolute or `~/` path in the box (`looksLikePath`, `pathTyped`) is therefore its own group,
  **above every other**, and that position is the point: pressing enter on a pasted path must never
  land on somebody's tool call. Nothing is indexed, nothing is grepped for it, and **nothing is read
  until the row is chosen** — a `stat` says whether it is a file, a folder, gone or unreadable, which
  is what the row needs and all of it, because a path pasted in is as likely to be a key as a
  document. Chosen, it goes through the same `open` id the FILES rows carry, into the same viewer,
  with that viewer's own words for a file that is binary, truncated, gone or a folder — and a picture,
  a film, a sound or a PDF goes on to its app (see **A file is read in the window**). It is not the
  project's and is never given a diff or a base: `loadFileDiff` already refuses a file outside the
  checkout, and `openFile` asks git nothing. And it is **never a sentence** (`isSentence` asks
  `looksLikePath` first), which is the one guard that keeps a pasted path and everything under it away
  from whoever reads one.
- **The documents tasks produced are a group of their own** (`DOCUMENTS`, `searchDocuments`):
  what is on disk in each open project's documents folder in Tade's home (`listDocuments`,
  `finder.ts`), listed when search opens and not again for `FILES_FOR_MS`, a folder at a time with a
  deadline, never per keystroke or frame; a look that could not say keeps what the folder last held.
  The disk says what there is — decided, waiting, or its task gone — and the journal (`documentsOf`,
  read again only where it has a newer line) says where each stands and adds what the folders did not
  list. **The cap is per task, never per project**: one over the sorted whole let one task's 42,756
  frames take every document sorted after them out of search. So a folder can hold tens of thousands,
  and they are matched as files are (`documentResults`), kept lower-cased, made into rows only if
  shown, and only the ones handed over are entries a sentence is put to. Named by its file, matched
  by its task's name too (ranked just below a match on its own name and lit on nothing), opened
  through the same `open` id. Names only: what a document says is never read until it is chosen.
- **A document whose own name holds what was typed, whole, goes above what only spoke of it or
  spelled it** (`documentsNamedFirst`), under a typed path and over WAITING ON YOU, MIGHT MEAN,
  AGENTS and PLANS: the agent that wrote it says its name in what it is doing, and enter took you
  there — or to an approval's card. So the list is drawn in the order it came, never `GROUPS` again.
- **A result row that does not fit drops its right-hand group whole** (`Row.build`), so what the row
  says at its right edge is only said while the rest of it is short enough. The folder a path is in is
  sixty characters under Tade's home, and drawn in full it took `not there` off the edge — a row
  naming a file and saying nothing about it, in exactly the case the feature exists for. So the folder
  is the half that gives way (`shortFolder`), from its left, by whole segments, saying that it did:
  they pasted it and it is still in the box above, where the answer is the half nobody could have
  known.
- **`about` is the half that leaves the machine**, which is exactly the text telemetry may never send.
  That is a trade somebody has to be able to see and undo, so the switch is the *window's*, not the
  extension's (`surfaces.search.context`) — a rule that lives in the code that reads the text bounds one
  reader, and a rule at the door bounds every reader. Off, each choice goes with its name and where it
  is and nothing else; the letters go on matching all of it either way, because matching it here sends
  nothing anywhere. On by default, said out loud where somebody is deciding.

## The drawing runs in a browser

A phone draws its own copy of the window from the state the machine sends (the away view's full
view, Duo plan §10 T2–T4), so **what the window draws is loadable in a browser, and that is held for
the whole closure, not file by file**. `browser.ts` is the entry; `test/browser.test.ts` walks
everything it reaches with TypeScript's parser, the way a browser walks it — through the import map
and its swap — and fails on any `node:` import or Node-only package, printing the chain that brought
it in. `import { type A } from 'a'` still loads `a` (stripping leaves `import {} from 'a'`); only
`import type` is free.

What keeps it so, and what to do when you are about to break it:

- **A pure file imports `@tade/core/pure`, never `@tade/core`** (type-only imports may stay on the
  barrel). `pure.ts` lists the core modules the drawing needs. When the drawing needs a name from a
  module that reaches Node, move **only the part that reaches Node** out beside it
  (`produces-path.ts`, `host-names.ts`, `secret-command.ts`, `skill-dirs.ts`,
  `settings-decimals.ts`), or move the few names drawn into a pure file the old module hands on
  (`feed-lines.ts`, `carry-said.ts`, `settings-shown.ts`, `thinking.ts`), so no importer elsewhere
  changes. Never add a module to `pure.ts` whose closure is not pure: the test names it.
- **pi-tui from its `dist/` files** — `utils.js`, `keys.js`, `keybindings.js`,
  `components/markdown.js` — never the barrel, which loads the renderer. `compositeTuiLine` lives in
  pi-tui's `tui.js`, so it is copied to `composite.ts` and held equal over every golden row
  (`test/composite.test.ts`). pi-tui's Markdown imports `terminal-image.js`, which asks
  `child_process` about the terminal: a browser is given `browser-terminal.ts` instead (the import
  map swaps the URL), told what the page can draw (`setCapabilities`) rather than detecting it.
- **Node's parts live behind the wire**: a spawn is `wire/launch.ts`, a file read or saved is
  `wire/file-read.ts`, highlight.js's lazy `require` is `wire/highlighter.ts`. A path's name is
  `paths.ts` (Node's own POSIX loops, held to `node:path`).
- **Code is coloured by whichever highlighter was registered** (`colourWith`). Nothing registered is
  plain, so anything in Node that draws code registers first: the heart does, the golden scenarios
  do through `test/screens/colours.ts`, and a test that checks colour does at its top.

**How it is served** (`@tade/web`'s `drawing.ts` and `drawn.ts`, wired by `wire/drawing.ts`): the
closure of `browser.ts`, highlight.js's core and the languages `languagesNamed` lists, each file as
it is with its types stripped by `stripTypeScriptTypes`, at `/draw/<version>/pkg/<package>/<path>`.
The bare specifiers resolve through an **import map**, inline in the document at `/draw/` under the
page's own policy with that script's hash added to `script-src` and nothing else. highlight.js's core
is CommonJS that requires nothing, so it is wrapped (`module` above, `export default` below); a file
that calls `require` is refused by name. The runtime walk is a small lexer over stripped code, and the
test holds it to find exactly the files the parser does. `node packages/app/scripts/browser-goldens.ts`
builds and draws every golden scenario **in a browser**, from the same modules, and holds each screen
byte for byte to its `.ansi`; it says `unrun` without Playwright, like the away view's harness.
How it reaches the domain the scenarios are built from, which the drawing alone never imports:

- **each scenario file is a root of its own** (the ones `scenarios.ts` gathers), so one that comes
  to reach Node is named with the file the build stopped at and its screens counted as not drawn,
  rather than one file's import refusing every screen — which is how the check went unrun from the
  day it was written;
- **browser stand-ins are swaps beside the drawing's own**: `test/screens/colours.ts` is
  `browser-colours.ts` (the same highlight.js's ES build), and each barrel a scenario reaches that
  reaches Node — `@tade/core`'s, `@tade/web`'s, `@tade/mcp-core`'s, the extensions' — is a file in
  `scripts/browser-stand-ins/` re-exporting only that package's browser-safe files, unchanged.
  A scenario takes the domain from `@tade/core/pure` where it can; a module that reads `process`
  as it loads, or a name a stand-in lacks, is a page error. Playwright's version is
  `PLAYWRIGHT_AT` in `packages/web/test/browser-plan.ts`.

**The page that runs it is the full view** (`/draw/`, §10 T4): `assets/full.js` imports the
drawing through the document's map and draws `FarFace`'s rows into a grid of spans
(`full-grid.js`, painted by `full-cells.js`, which `test/full-cells.test.ts` holds equal to the
pictures' `scripts/terminal.ts` over every golden row). A tap is `FarFace.tap` — what only moves the
face is done on the phone, a link is the page's to open, and anything else goes as a `click` intent
the machine's own `Mouse.clicked` carries out as that face; a swipe is `FarFace.swipe`; on the
large screen sideways `holdSidebar` puts the sidebar's edge on the fold (`full-fit.js`).
`node packages/app/scripts/browser-full.ts` checks it in WebKit at the Duo's six sizes and two slab
phones each way up.

**Its size is its own, decided 27 Nov 2026.** The full view's code is 323 files, 3,921 KB as served
and 1,093 KB on the wire (brotli, file by file, which is what a phone is sent), 112 KB of it
highlight.js — twice the overview's whole page. So:

- it is **never counted against the overview's ceiling** and never loaded by it: the page imports it
  when the full view is **first opened**, and not before;
- every URL carries a hash over everything served, so each file is `immutable` and a phone pays once
  per Tade version; the service worker keeping it for offline use is T4's;
- it has **its own ceiling**, `DRAWING_CEILING` in `drawing.ts` (4,000 KB served, 1,120 KB on the
  wire), held by `test/browser.test.ts`. Raising it is a sentence in the commit saying what grew;
- **never minified, never bundled**: either is a build step, and a line on the phone is a line here,
  comments and all. What to do when it is reached is to send less — a panel's code loaded when it
  opens, a language list cut — not to compress it differently.

**Facts that depend on the width.** Every subject's `facts()` is width-free except these, which T3
sends per phone or the phone computes (nothing here moved them yet):

- **the orchestrator's line** (`wire/keyboard.ts` `input(width)`): pi's editor rendered to the
  width. The line is pi's editor and is changed only by keys, so a phone needs its own line, not the
  machine's at another width;
- **the file viewer** (`wire/files.ts` `panel(width)`, `wire/viewed.ts`): Markdown laid out to the
  panel's width, kept per width because it is a pass over the whole file. The file and diff bodies
  and the Extensions panel are sized from **the face being served** (`Heart.room`, from
  `FaceSpec.room`; `App.faceRoom` is what `Files` and `Extensions` are handed), so a phone's
  panel folds at the phone's width and the machine's at its terminal's. `formattedLines` is pure,
  so the phone can lay out a file whose text it is sent;
- **a lane's screen** (`wire/lanes.ts`): a terminal's screen at the lane's own size, which cannot be
  drawn again at another width — the phone draws it as captured, cut and scrolled as the window does.

## What the window says outside itself

Two things leave the window without anybody asking for them, and both are pure: facts in, one line
out, tested without a terminal.

- **The terminal's title is the window's alone** (`title.ts`, written by `wire/window.ts`). It used to
  be whatever ran in Tade's own process group last, so Terminal named the window after a child and it
  flickered between `pi < node /the/whole/path` and `osascript` all day. Everything Tade starts on a
  timer or in the background now runs detached — its own process group, so no child of ours can name
  the terminal after itself — and this is the only thing that writes a title. `windowTitle` composes
  it from the agents, the orchestrator and where you are (`⠹ tade · 2 working · 1 waiting — tade ›
  ui-chrome`), with `titleMark` in front turning while anything works, the way an agent's own mark
  does; the microphone wins it, then work, then a decision waiting, then a failure, then rest. The
  counts come from `markOf`, so the title and the sidebar can never say the same thing two ways, and
  **where you are is the first thing dropped** past `ROOM` — what is happening outlives what you are
  looking at. Written when it changes, which while anything works is every look, and otherwise
  re-asserted on the same slow beat as the repaint (`RETITLE_MS`), so a title something else took is
  taken back.
- **What Tade tells the orchestrator without being asked is `inbox.ts`.** News — an agent finished,
  one failed, the queue started one — waits and goes with the next thing somebody says (`withNews`),
  under the `THEIR_WORDS` heading, so the orchestrator can tell what was said *to* it from what it is
  being *told*, and record only the first as somebody's intent. Something that needs deciding cannot
  wait for you to speak and is told on its own, after whatever turn it is on.
- **Where you are goes above that heading, and that is not a layout choice.** With five projects open,
  "start an agent on the flaky test" is not a question anybody could answer, so `ask` appends one line
  (`whereYouAre`): the project and the agent in front of you, and how many projects are open. It is
  **Tade's** sentence, so putting it inside `What they said:` would record it as something the person
  said. Derived at the moment of asking, never stored, and deliberately not in the briefing — a
  briefing that says "you were in sentry" is wrong the instant somebody presses a tab, which is the
  same class of bug as a remembered branch. Null with one project and nothing focused, where there is
  nothing to disambiguate and a line saying so is noise.

## Checking it against a design

When a screen is designed first, compare it line for line rather than by eye: draw the scenario with
`stripTerminalSequences` and put it next to the mockup's text. Screenshots hide a column off here and
a word there; plain text does not.

## Keeping it looking right

The window is drawn from state by a pure function, so how it looks is tested like anything else:

1. **Golden screens.** `test/screens/scenarios/` holds named states drawn with fixed data, one
   file per subject and `fixtures.ts` for the world they share;
   `test/screens.test.ts` keeps each as plain text (the layout) and as exact ANSI (the look) under
   `test/screens/__screens__/`, and checks geometry and hit placement for every one. Add a scenario
   for any state worth protecting.
2. **Look at them.** `pnpm screens [out.html]` draws every scenario in colour on one page, and where
   a drawing no longer matches its golden file shows both, golden first. Look before accepting.
3. **Accept on purpose.** `pnpm vitest run packages/app -u` rewrites the goldens. Commit them with
   the change that made them, so the diff in review is the change in how Tade looks.
4. **Real input.** `test/wire/` runs the whole window against a real workbench and presses keys and
   clicks as a terminal sends them (`\x1b[<0;col;rowM`), finding labels on the rebuilt screen the
   way a person would. One file per subject — `keyboard`, `mouse`, `agents`, `queue`, … — over the
   fake terminal in `test/wire/harness.ts`.
5. **Redraw the README.** `images/` is generated from those same scenarios, so a change to how the
   window looks is a change to the README: `pnpm screens --assets`, and commit what it rewrites with
   the change that caused it. The **redraw-the-pictures** skill has the whole of it, including
   `pnpm screens --live`, which runs the real binary in a real terminal and photographs it — the one
   check the goldens cannot make, because they never go through a terminal.

## Measuring it

Tade stays light and proves it, and the proof is two instruments plus four probe points. Read them
before changing anything about the frame loop, the drawing or what a look costs: a perf change
accepted on a story is a perf change nobody can undo later.

- **`pnpm bench`** is both of them. `pnpm bench frames` is pure — `draw` over every scenario at
  80×24, 160×45 and 260×60, timed per region and per screen, no terminal and no agent, so the same
  change measures the same twice (`packages/app/test/bench.ts`). `pnpm bench window` is the whole
  program: it opens the real `tade app` in a real pty, types at it, and reports keystroke-to-echo
  from outside and the four frame points from inside, idle and then with the machine loaded
  (`--load`, `--keys`, `--rounds`, `--size`), and with `--lane` the same keys typed into a terminal
  running `cat`, which is a lane's echo rather than the line's. `pnpm bench open` is the time to the first frame on a
  seeded home, and `--journal ~/.tade` copies that home's journal and index in, which is what an
  open on a real home costs (`packages/app/scripts/open.ts`).
- **`TADE_TIMING`** turns the four probes on in any window: `frameOf` (plus one per subject), `draw`,
  `doRender` and `write`. `TADE_TIMING=1` prints a table when the window closes; a path writes it
  there as JSON. Off, they cost a boolean (`packages/app/src/timing.ts`, `wire/paint.ts`).
- **They nest** — `doRender` contains `write` and the component render, which is `frameOf` and
  `draw` — so reading them is subtraction, never a total.
- **Read `best`, not only the quantiles.** Everything above the median on a loaded machine is the
  scheduler: the same pure draw measured a 0.67ms p50 and a 119ms p99 at load 78 on 14 cores. `best`
  is the round where the process got the machine, which is the argument `screens.test.ts` already
  makes for taking the fastest of several. Every table prints the load it was taken under for the
  same reason.
- **Hold a change to a number, never to a rate.** `test/frame-cost.probe.test.ts` holds the
  *instrument* (every region covered, a figure for every screen at every size); `screens.test.ts`
  holds the loose ceiling and carries the argument for why it is loose;
  `test/wire/frame.probe.test.ts` holds that all four probes are still wired and the rate with a
  ceiling and a floor — and, with a write scripted to hold the thread, that the window draws less
  often into a slow terminal and comes back to the floor after. A number over a fixed sleep is a
  number about the runner.
- **A frame is usually one of a run.** `pnpm bench frames` also draws every screen thirty frames in a
  row with a lane printing (`benchSteady`, `--steady`), once drawing everything and once keeping the
  last frame, and says how often each region was kept — the per-screen table cannot see keeping,
  because each of its frames is a different screen from the one before.

## Steps

1. Add the state and its rules to `model.ts` as pure functions, with tests in `test/model.test.ts`.
2. Draw it in the `view/` file for the region it is in, and assert the geometry contract in
   `test/view.test.ts`. `view.ts` gains a line only if it is a whole new region.
3. If it needs a key, name it in `keys.ts` (test the real escape bytes — verify them against
   `parseKey` rather than writing them from memory) and give it meaning in `keyAction`.
4. If it needs a new fact, add it to `live.ts`; keep the fold from status/lanes/approvals pure and
   test that, not the polling.
5. Wire it in `app.ts`. No rules here — and **no fields**: if it needs one to remember something
   between two calls, that field belongs to a subject in `wire/`, not to `App`. A subject nobody
   has written yet is a new file there and one line in `App`'s constructor. What a subject needs
   of another goes in its own `Deps` interface, named for what it does, and `App` answers it with
   a one-line callback; a subject never reaches for the window.
6. If it puts something in front of you, the subject *declares* its slice — `facts(width)` for the
   frame, `panel(width)` for what the open panel needs to draw, `inputs()` for what a panel needs to
   answer a key — and `wire/frame.ts` folds it in. **Nothing in `app.ts` changes**, which is the
   whole point: `panelFacts` came to touch a dozen subjects because a hub had to be edited for every
   one of them. Guard on the panel kind rather than on the order of the list: a field belongs to
   exactly one subject, and two answering for one is a bug, not a fallback.
7. If the wiring changed, cover it in the `test/wire/` file named for the subject it belongs to.
   Those run the window headlessly against a real workbench and a real repository:
   `windowUnderTest()` (`test/wire/harness.ts`) makes the repository, the home, the workbench and a
   fake terminal for every test, and `start()` opens the window over them. `App` takes its
   `terminal` and `speaker` as options, and `Terminal.start(onInput)` hands back the callback the
   TUI registers — so the fake terminal presses keys and keeps what was drawn instead of drawing it.
   Poll for what should appear (`until`): rendering is batched, so asserting on the very next line is
   a flake. A subject with no file yet gets one, named after it, rather than a test in a neighbour's.
8. If it can be clicked, give it a `Target` in `hits.ts`; `wire/mouse.ts` turns the click into an
   action, and the action itself is a line in the owning subject's `actions()` table — a name, or a
   name ending in `:` which is handed whatever follows it. The same four tables answer everything
   else somebody can press: `menus()` for what a menu of some kind offers and what choosing one
   does, `submits()` for carrying a panel out, `prompts()` for a one-line panel by what it is for.
   Never an `if` in `wire/actions.ts` — that file does not change when a button is added.
   Add or update a scenario, run `pnpm screens`, look, then accept the goldens.
9. If it can outgrow its room, give it a `ScrollArea`, a `{ kind: 'scroll', area }` hit and a bar, and
   let the wheel, the keys and the drag all land through `scrollBy` / `atOffset` — never an offset of
   your own (**Scrolling**). If people will drag over pages of it, return a `Region` in your drawing's
   `Drawn.regions` so the selection is anchored in your lines (**Selecting text**). If it draws a lane,
   read `LaneScreen.scrolling` and `.pointing` rather than deciding for the program in it (**Lanes that
   draw their own screen**).
10. `pnpm screens --assets`, so the README shows the window you just changed — see
    **redraw-the-pictures**.
11. If it is drawn every frame or sits on a timer, measure it — **Measuring it** above.
12. `pnpm check`.

## Gotchas

- **Lanes are looked at one look at a time** (`Looks.tick` → `App.look`). Looks that overlap finish out of
  order, and a slow one finishing last puts back the screen a fast one replaced: a line blinking, one
  frame's text interleaved with the next. A driver's `capture` waits for a whole frame — see
  **a capture is a whole frame** in `add-workspace-driver`, which is where tearing in a pane that
  draws its own screen is dealt with — and reads only the rows asked for: painting ten thousand
  lines of scrollback to keep forty was most of what echoing a keystroke cost, and a driver test
  holds it under a few milliseconds.

- `Component` requires `invalidate()` as well as `render(width)`; it is not optional. `handleMouse`
  is optional and receives coordinates *local to the component*; mouse reporting is on by default in
  `TuiAltScreen`.
- A `Drawn` region's hits are row-relative, and so is the `row` of a `Region` it declares. `view.ts`
  shifts both as it appends (`shiftRegions` beside the hits) — never afterwards from a remembered
  offset, and never twice.
- Constructor parameter properties are not erasable syntax: declare the field, then assign it.
- Run the suite on its own. A monorepo `tsc` alongside it starves the tests that spawn real git and
  PTY processes, and they time out looking exactly like a regression.
