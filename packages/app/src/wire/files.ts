import { basename, isAbsolute, relative, resolve } from 'node:path'
import {
  branchOfTask,
  documentsDir,
  expandHome,
  isPage,
  type LaneId,
  noAttributionFor,
  slashed,
  TASK_BRANCH_PREFIX,
} from '@tade/core'
import { signInHere } from '@tade/harnesses-core'
import { agentBranch, discardIn, renameIn } from '../checkout-write.ts'
import { type ParsedDiff, parseDiff } from '../diff.ts'
import {
  chooseEditor,
  type Open,
  openerFor,
  openerForApp,
  openerForLink,
  openerForReveal,
} from '../editor.ts'
import { cannot } from '../faces.ts'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import { NO_LINK } from '../link-at.ts'
import { selectAgent } from '../machines.ts'
import { atOffset, shownName, toggleFolder, viewLane } from '../model.ts'
import { twoSides } from '../panels/diff/sides.ts'
import { type DiffPanel, diffPanel } from '../panels/diff/state.ts'
import { diffBody } from '../panels/diff/view.ts'
import {
  type FilePanel,
  filePanel,
  firstChange,
  type PanelAsked,
  savedFile,
  showsDiff,
} from '../panels/file/state.ts'
import { fileBodySize } from '../panels/file/view.ts'
import { branchMenuItems, changeMenuItems, fileMenuItems } from '../panels/menu/state.ts'
import type { PanelOutcome } from '../panels/outcome.ts'
import { promptPanel } from '../panels/small/state.ts'
import type { Panel } from '../panels.ts'
import type { Ui } from '../screen.ts'
import type { Skin } from '../skin.ts'
import { shownByItsApp } from '../viewer.ts'
import type { Shown } from './comments.ts'
import {
  type Actions,
  flash,
  type Menus,
  notify,
  type Prompts,
  promptFailed,
  type Subject,
  type Submits,
  type Wiring,
  why,
} from './context.ts'
import { elsewhere } from './documents.ts'
import { onlyItsAppShows, readForView } from './file-read.ts'
import { Here } from './here.ts'
import { launch } from './launch.ts'
import { shellBeside } from './shell-lane.ts'
import { Viewed } from './viewed.ts'
import { documentName, documentsHeld } from './web-documents.ts'

// The file you have open, the diff beside it, and the branch underneath.
//
// One subject because they are one question asked three ways: what is on disk
// here. A path clicked anywhere in the window resolves against the agent's
// worktree — that is what `resolvePath` and `hereOnDisk` are — and everything
// else follows from where that lands: read it, edit it and save it, read what
// git says changed about it, or throw those changes away.
//
// The file the viewer has open is `viewed.ts` beside this, read once and kept:
// this subject is what git says about the checkout, that one is the one file.
// Clicking a changed file goes through `openChange`, which opens that same
// viewer with git's answer in it — so a change you can read you can also fix.

/** What this subject needs from the rest of the window. */
export interface FilesDeps {
  /** How big the terminal is: the viewer lays the file out for it. */
  size(): { columns: number; rows: number }
  /** Whether what is read comes back coloured. */
  skin: Skin
  /** Put something on the clipboard, said in the strip. */
  copy(text: string): Promise<void>
  /** Look through the files of a folder. */
  openSearch(query: string): void
  /** Borrow the terminal for a flow on the shared screen, then put the window back. */
  onScreenWith(flow: (ui: Ui) => Promise<void>): Promise<void>
  /** The agent's part of the window: a shell opened here is made that size. */
  paneSize(): { cols: number; rows: number }
  /** What a panel's answer changes. */
  applyPanel(outcome: PanelOutcome): void
  /** What is selected in the open file, for copying it. */
  selectedInFile(): string | null
  /** Put a selection on the clipboard, said as how much of it there was. */
  copySelection(text: string): Promise<void>
  /** A comment kept, or every comment sent: the comments' own (`wire/comments.ts`). */
  comment(panel: FilePanel | DiffPanel, choice: string): Promise<void>
  /** The link to a document at the away view or a linked server, or null where none would answer. */
  linkTo?(task: string, document: string): string | null
  /** What the Inbox card in front asks about the document at a path, and its answer pressed over it. */
  askedOn?(path: string): PanelAsked | null
  answerOn?(asked: PanelAsked, n: number): Promise<void> | undefined
  /** Share a task's document: a link made and copied in one press (`Links.share`). */
  share?(task: string, document: string): Promise<void>
}

export class Files implements Subject {
  private readonly wire: Wiring
  private readonly deps: FilesDeps
  /** The file the viewer has open: read once, coloured once, laid out once. */
  private readonly viewed = new Viewed()
  /** The diff the diff panel is showing, once git has answered. */
  private diff: ParsedDiff | null = null
  private readonly here: Here

  constructor(wire: Wiring, deps: FilesDeps) {
    this.wire = wire
    this.deps = deps
    this.here = new Here(wire)
  }

  /**
   * How an opener is actually started: the machine's own unless the window was
   * given another. Read here rather than imported at each of the three call
   * sites, so there is one answer to "what happens when Tade reaches the
   * desktop" and a test can be handed a different one.
   */
  private get open(): Open {
    return this.wire.opts.open ?? launch
  }

  /** What the side shows of the checkout here, and the room it holds (`here.ts`). */
  facts(): Partial<Frame> {
    return this.here.facts()
  }

  /** The file being read, or the diff beside it. */
  panel(width: number): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind === 'file') return { viewing: this.viewing(width), diff: this.viewed.diff() }
    if (panel?.kind === 'diff') return { diff: this.diff }
    return {}
  }

  inputs() {
    const panel = this.wire.state.panel
    const file = panel?.kind === 'file' ? this.body(panel) : null
    return {
      text: this.textAt(panel),
      ...(panel?.kind === 'file' ? { diffRows: this.viewed.rows(panel.edit) } : {}),
      ...(panel?.kind === 'diff'
        ? {
            patch: this.diff,
            body: diffBody(this.deps.size().columns, this.deps.size().rows),
            sides: twoSides(this.deps.size().columns),
          }
        : {}),
      ...(file ? { body: file.rows, columns: file.columns } : {}),
    }
  }

  actions(): Actions {
    return {
      'new-shell': () => this.openShell(),
      'copy-path': async () => {
        const path = this.hereOnDisk()
        if (path) await this.deps.copy(path)
      },
      'open-path': async () => {
        const path = this.hereOnDisk()
        if (path) await this.reveal(path, true)
      },
    }
  }

  menus(): Menus {
    return {
      file: {
        title: (subject) => subject.path.split('/').at(-1) ?? subject.path,
        items: (subject) => {
          const focused = this.focusedPane()
          const here = this.hereOnDisk()
          const marks = this.wire.live?.marksAt(here) ?? {}
          return fileMenuItems({
            folder: subject.folder,
            page: isPage(subject.path),
            open: this.wire.state.expanded.includes(subject.path),
            // The checkout the tree beside it is drawn from, agent or not: it
            // used to need an agent *and* a mark, which left the orchestrator's
            // own edits with the item turned off.
            changed:
              marks[subject.path] !== undefined ||
              this.wire.live
                ?.changesAt(here, this.wire.live.baseOf(this.wire.state.focused))
                ?.some((change) => change.path === subject.path) === true,
            agent: focused?.lane != null,
            platform: process.platform,
          })
        },
        choose: (subject, item) => this.fromFileMenu(subject.path, subject.folder, item),
      },
      change: {
        title: (subject) => subject.path.split('/').at(-1) ?? subject.path,
        items: (subject) => {
          const marks = this.wire.live?.marksAt(this.hereOnDisk()) ?? {}
          return changeMenuItems({
            uncommitted: marks[subject.path] !== undefined,
            agent: this.focusedPane()?.lane != null,
            // A row of the checkout's own changes carries no task, and a diff
            // is measured from where a task branched.
            diffable: subject.task !== null,
          })
        },
        choose: (subject, item) => this.fromChangeMenu(subject.task, subject.path, item),
      },
      branch: {
        title: () => this.branchHere() || 'branch',
        items: () => {
          const focused = this.focusedPane()
          return branchMenuItems({
            agent: focused !== undefined,
            name: focused ? (this.wire.live?.factsOf(focused.task)?.branch ?? '') : '',
          })
        },
        choose: (_subject, item) => this.fromBranchMenu(item),
      },
    }
  }

  submits(): Submits {
    return {
      confirm: (panel) => this.discard(panel.task, panel.path),
      file: async (panel, choice) => {
        if (choice === 'comment' || choice === 'send') return this.deps.comment(panel, choice)
        if (choice === 'editor') {
          this.wire.put({ ...this.wire.state, panel: null })
          await this.openPlace({
            path: panel.path,
            ...(panel.edit ? { line: panel.edit.row + 1, column: panel.edit.column + 1 } : {}),
            ...(!panel.edit && panel.line ? { line: panel.line } : {}),
          })
          return
        }
        if (choice?.startsWith('answer:') && panel.asked) {
          this.wire.put({ ...this.wire.state, panel: null })
          return this.deps.answerOn?.(panel.asked, Number(choice.slice('answer:'.length)))
        }
        if (choice === 'save') return this.saveFile(panel)
        if (choice === 'copy-selection') {
          const text = this.deps.selectedInFile()
          if (text !== null && text !== '') await this.deps.copySelection(text)
          return
        }
        if (choice === 'copy-path') await this.deps.copy(panel.path)
        if (choice === 'share') {
          const document = this.documentAt(panel.path)
          if (document !== null) await this.deps.share?.(document.task, document.name)
        }
      },
      diff: async (panel, choice) => {
        const path = panel.files[panel.file]
        if (!path) return
        if (choice === 'comment' || choice === 'send') return this.deps.comment(panel, choice)
        if (choice === 'editor') {
          this.wire.put({ ...this.wire.state, panel: null })
          await this.openPlace({ path })
          return
        }
        if (choice === 'ask') await this.askAbout(panel.task, path)
      },
    }
  }

  /**
   * A branch is named once and renamed after that, and an agent with no branch
   * yet is named rather than renamed: the first change it makes is what gives
   * it one, so naming it here is naming the task.
   */
  prompts(): Prompts {
    return {
      'rename-branch': async (panel, text) => {
        const here = this.hereOnDisk()
        if (!here)
          return promptFailed(this.wire, panel, 'There is no checkout here to make a branch in.')
        const focused = this.focusedPane()
        if (!focused) return promptFailed(this.wire, panel, 'Open the agent whose branch this is.')
        const current = this.wire.live?.factsOf(focused.task)?.branch ?? ''
        const root = this.wire.opts.config.projects[focused.project]?.root
        if (!current) {
          if (!root)
            return promptFailed(
              this.wire,
              panel,
              'I cannot find the project this agent belongs to.',
            )
          const made = await this.wire.opts.client.nameTask({
            task: focused.task,
            root: expandHome(root),
            worktree: here,
            title: text,
          })
          this.wire.put(
            acknowledge({ ...this.wire.state, panel: null }, `on ${made}`, this.wire.now()),
          )
        } else {
          const plain = noAttributionFor(this.wire.opts.config, focused.project)
          const name = agentBranch(text, plain)
          const out = await renameIn(here, current, name)
          if (!out.ok) return promptFailed(this.wire, panel, out.said)
          // A name that does not say whose it is has to be kept, or its task is not found by it.
          const kept = await branchOfTask(this.wire.opts.home, focused.task)
          const own = this.wire.live?.factsOf(focused.task)?.workspace === 'worktree'
          if (own && (plain || (kept === current && !kept.startsWith(TASK_BRANCH_PREFIX)))) {
            await this.wire.opts.client.branchRenamed({
              task: focused.task,
              branch: name,
              was: current,
              by: 'window',
            })
          }
          this.wire.put(
            acknowledge({ ...this.wire.state, panel: null }, `renamed to ${name}`, this.wire.now()),
          )
        }
        await this.wire.live?.refresh()
      },
    }
  }

  /** The agent in front of you, whose worktree everything here is about. */
  private focusedPane() {
    return this.wire.state.panes.find((pane) => pane.task === this.wire.state.focused)
  }

  /** The branch under what you are looking at: the agent's, or the checkout's own. */
  private branchHere(): string {
    const focused = this.focusedPane()
    return (
      (focused
        ? this.wire.live?.factsOf(focused.task)?.branch
        : this.wire.live?.branchAt(this.hereOnDisk() ?? '')) ?? ''
    )
  }

  /**
   * The file's own lines, and only while they are the file the panel is on: a
   * caret counts columns in them, and in the wrong file it would land
   * somewhere nobody pointed at.
   */
  textAt(panel: Panel | null): readonly string[] {
    return panel?.kind === 'file' ? this.viewed.text(panel.path) : []
  }

  /**
   * Open a file you clicked, in your editor, at the line if there is one.
   * Relative paths are the agent's, so they resolve in its worktree.
   */
  async openPlace(target: { path: string; line?: number; column?: number }): Promise<void> {
    if (this.refused('editor')) return
    const file = this.resolvePath(target.path)
    const { editor } = chooseEditor(this.wire.opts.config.surfaces.window.editor, process.env)
    const opener = openerFor(
      editor,
      {
        file,
        ...(target.line ? { line: target.line } : {}),
        ...(target.column ? { column: target.column } : {}),
      },
      process.env,
    )
    const where = `${basename(file)}${target.line ? `:${target.line}` : ''}`
    if (opener.kind === 'terminal') {
      // A terminal editor gets a terminal: this one, for as long as you are in
      // it, with the window put back when you quit — never two programs reading
      // one keyboard.
      await this.deps.onScreenWith(async (ui) => {
        await ui.run(`${opener.command} ${where}`, opener.command, opener.args)
      })
      return
    }
    try {
      await this.open(opener)
      flash(this.wire, `opened ${where} in ${editor === 'system' ? 'its app' : editor}`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /**
   * Where a path someone clicked is: relative ones are the agent's, so they
   * resolve in its worktree, or in the project when no agent is in front of you.
   */
  resolvePath(path: string): string {
    return isAbsolute(path)
      ? path
      : resolve(this.hereOnDisk() ?? this.wire.opts.cwd ?? process.cwd(), path)
  }

  /** The folder you are looking at on disk: the focused agent's worktree, or the project's. */
  hereOnDisk(): string | null {
    const focused = this.wire.state.panes.find((pane) => pane.task === this.wire.state.focused)
    const worktree = focused ? this.wire.live?.worktreeOf(focused.task) : null
    if (worktree) return worktree
    const root = this.wire.state.project
      ? this.wire.opts.config.projects[this.wire.state.project]?.root
      : undefined
    return root ? expandHome(root) : null
  }

  /**
   * Read a file into the viewer, at a line if there is one — and, where it was
   * opened as a change, with git's answer in it from the first frame. What only
   * its app can show goes there instead, a change too: all the viewer has for one
   * is the word binary, and all git has is that it differs. Only where somebody
   * chose that file, though: another program coming forward is an answer to that.
   */
  openFile(path: string, line: number | null = null, inline = false, chosen = true): void {
    this.viewed.open(path, this.deps.skin)
    const file = this.viewed.file()
    if (chosen && file && shownByItsApp(file)) {
      void this.openInItsApp(path, line, inline)
      return
    }
    const asked = this.deps.askedOn?.(path) ?? null
    const panel = filePanel(path, line, this.viewed.markdown(), inline)
    this.wire.put({ ...this.wire.state, panel: asked === null ? panel : { ...panel, asked } })
    this.wire.draw()
  }

  /**
   * A document somebody pressed: a page in the browser, a picture in its app, words here. The one
   * opener for all of them but the file tree, which is on files as they are written — and so is a
   * place in one, by its line.
   */
  openDocument(path: string, line: number | null = null): void {
    if (line === null && elsewhere(path) !== '') void this.showInApp(path)
    else this.openFile(path, line)
  }

  /** A search result: a task's document as documents open, a file of the project's as the tree does. */
  openFound(path: string, line: number | null): void {
    if (this.documentOn(path) === null) this.openFile(path, line)
    else this.openDocument(path, line)
  }

  /** A file only its app can show, by its name: a page an agent wrote, in the browser. */
  showInApp(path: string): Promise<void> {
    if (isPage(path)) return this.openPage(path)
    this.viewed.open(path, this.deps.skin)
    return this.openInItsApp(path, null, false)
  }

  /**
   * A file handed to the app that shows it. Where that could not happen the
   * viewer is what is left, with its button for your editor and the reason in it:
   * said in the conversation, it would be behind the panel.
   */
  private async openInItsApp(path: string, line: number | null, inline: boolean): Promise<void> {
    this.wire.put({ ...this.wire.state, panel: null })
    this.wire.draw()
    try {
      await this.open(openerForApp(path))
      flash(this.wire, `opened ${basename(path)} in its app`)
    } catch (err) {
      if (this.viewed.has(path) && !this.wire.state.panel) {
        const panel = { ...filePanel(path, line, false, inline), said: why(err), warned: true }
        this.wire.put({ ...this.wire.state, panel })
      } else {
        notify(this.wire, why(err))
      }
    }
    this.wire.draw()
  }

  /**
   * A page in the browser. Where none would open in front of the person, the same page's link at
   * the away view and why: never its source, which is not what they pressed.
   */
  private async openPage(path: string): Promise<void> {
    // One that is gone or may not be read has no source to show: the viewer says which.
    if (readForView(path, 1).error !== null) return this.openFile(path)
    this.wire.put({ ...this.wire.state, panel: null })
    this.wire.draw()
    const browser = this.wire.opts.browser ?? (() => signInHere().browser)
    let no = cannot(this.wire.face, 'links')
    if (no === null && !browser()) no = 'no browser would open in front of you here'
    if (no === null) {
      try {
        await this.open(openerForApp(path))
        flash(this.wire, `opened ${basename(path)} in the browser`)
        this.wire.draw()
        return
      } catch (err) {
        no = why(err)
      }
    }
    notify(this.wire, `${basename(path)} did not open: ${no}. ${this.elsewhereFor(path)}`)
    this.wire.draw()
  }

  /** Where a page that did not open here can be opened instead. */
  private elsewhereFor(path: string): string {
    const one = this.documentOn(path)
    if (one === null) return 'Right-click it in FILES to view its source.'
    const link = this.deps.linkTo?.(one.task, one.name) ?? null
    return link === null ? `Away could show it, but ${NO_LINK}.` : `Open it at ${link}`
  }

  /** The document at a path: one handed over, or one beside it in a task's documents folder. */
  private documentOn(path: string): { task: string; name: string } | null {
    const told = this.documentAt(path)
    if (told !== null) return told
    for (const project of Object.keys(this.wire.opts.config.projects)) {
      const inside = relative(documentsDir(this.wire.opts.home, project), path)
      if (isAbsolute(inside)) continue
      const [task = '', ...name] = slashed(inside).split('/')
      if (task === '' || task === '..' || name.length === 0) continue
      return { task: `${project}/${task}`, name: name.join('/') }
    }
    return null
  }

  /** What the viewer draws, with Markdown laid out for the width it has now. */
  viewing(width: number): NonNullable<Frame['panel']>['viewing'] {
    const panel = this.wire.state.panel
    return this.viewed.showing(
      width,
      this.deps.size().rows,
      this.deps.skin,
      panel?.kind === 'file' ? panel.edit : null,
    )
  }

  /**
   * Write what was typed into the file back, and read it again — so what is on
   * screen is what is on disk, coloured as a whole file rather than line by
   * line, and the tree beside it shows git's new mark for it.
   *
   * A save that could not happen stays in the panel, with the file still open
   * and everything typed still in it.
   */
  async saveFile(panel: FilePanel): Promise<void> {
    const edit = panel.edit
    if (!edit || !this.viewed.has(panel.path)) return
    const about = this.viewed.about()
    try {
      const lines = this.viewed.save(edit, this.deps.skin)
      this.wire.put({
        ...this.wire.state,
        panel: savedFile(panel, lines, `Saved ${basename(panel.path)}.`),
      })
      this.wire.draw()
      await this.wire.live?.refresh()
      // What was saved is a change, so what git says about it has changed too:
      // the file it was asked about is the file that was just written.
      await this.loadFileDiff(about, panel.path)
    } catch (err) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, said: why(err), warned: true } })
    }
    this.wire.draw()
  }

  async openLink(url: string): Promise<void> {
    if (this.refused('links')) return
    try {
      const opener = openerForLink(url)
      if (opener.kind === 'detached') await this.open(opener)
      flash(this.wire, `opened ${url}`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /**
   * Whether the face that asked cannot do this on its machine (`faces.ts`):
   * said, and nothing opened — a link or an editor started here for a face
   * somewhere else would open in front of nobody.
   */
  private refused(what: 'links' | 'editor'): boolean {
    const no = cannot(this.wire.face, what)
    if (no === null) return false
    notify(this.wire, no)
    this.wire.draw()
    return true
  }

  /**
   * A shell in the task's worktree, as a tab beside its agent: the place to
   * run the tests yourself, or look at what it did, without leaving the task.
   */
  async openShell(): Promise<void> {
    const pane = this.wire.state.panes.find((p) => p.task === this.wire.state.focused)
    const worktree = pane ? this.wire.live?.worktreeOf(pane.task) : null
    if (!pane || !worktree) {
      notify(this.wire, 'open an agent first: a shell starts in its worktree')
      this.wire.draw()
      return
    }
    try {
      const id = await shellBeside(this.wire.opts.client, {
        task: pane.task,
        taken: pane.lanes.map((lane) => lane.id),
        cwd: worktree,
        title: `${pane.name} shell`,
        ...this.deps.paneSize(),
      })
      await this.wire.live?.refresh()
      this.wire.put(viewLane(this.wire.state, pane.task, id))
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }
  async fromFileMenu(path: string, folder: boolean, item: string): Promise<void> {
    const full = this.resolvePath(path)
    const focused = this.wire.state.panes.find((p) => p.task === this.wire.state.focused)
    switch (item) {
      case 'open':
        this.openFile(full)
        return
      case 'page':
        await this.showInApp(full)
        return
      case 'toggle':
        this.wire.put(toggleFolder(this.wire.state, path))
        break
      case 'search':
        this.deps.openSearch(`${path}/`)
        return
      case 'editor':
        await this.openPlace({ path: full })
        return
      case 'changes':
        await this.openChange(focused?.task ?? null, path)
        return
      case 'ask':
        if (focused) await this.askAbout(focused.task, path)
        break
      case 'copy-path':
        await this.deps.copy(full)
        return
      case 'copy-relative':
        await this.deps.copy(path)
        return
      case 'reveal':
        await this.reveal(full, folder)
        return
      default:
        break
    }
    this.wire.draw()
  }

  async fromChangeMenu(task: string | null, path: string, item: string): Promise<void> {
    const full = this.resolvePath(path)
    switch (item) {
      case 'diff':
        await this.openChange(task, path)
        return
      case 'patch':
        if (task) await this.openDiff(task, path)
        return
      case 'open':
        this.openFile(full)
        return
      case 'editor':
        await this.openPlace({ path: full })
        return
      case 'ask':
        if (task) await this.askAbout(task, path)
        break
      case 'copy-path':
        await this.deps.copy(full)
        return
      case 'discard':
        this.wire.put({
          ...this.wire.state,
          panel: {
            kind: 'confirm',
            purpose: 'discard',
            task,
            path,
            field: 'keep',
            busy: false,
            error: null,
          },
        })
        break
      default:
        break
    }
    this.wire.draw()
  }

  async fromBranchMenu(item: string): Promise<void> {
    const focused = this.wire.state.panes.find((p) => p.task === this.wire.state.focused)
    const here = this.hereOnDisk()
    const branch = focused
      ? (this.wire.live?.factsOf(focused.task)?.branch ?? '')
      : (this.wire.live?.branchAt(here ?? '') ?? '')
    switch (item) {
      case 'rename':
        this.wire.put({
          ...this.wire.state,
          panel: promptPanel(
            'rename-branch',
            branch ? 'Rename branch' : 'Name the branch',
            'BRANCH NAME',
            branch ? branch.replace(/^tade\//, '') : '',
          ),
        })
        break
      case 'copy':
        if (branch) await this.deps.copy(branch)
        return
      case 'copy-path':
        if (here) await this.deps.copy(here)
        return
      case 'changes': {
        if (!focused) break
        if (!(await this.openChanges(focused.task))) {
          notify(this.wire, `${shownName(focused)} has not changed anything yet`)
        }
        break
      }
      default:
        break
    }
    this.wire.draw()
  }
  /** Reveal a file in the system's file manager. */
  async reveal(path: string, folder: boolean): Promise<void> {
    try {
      await this.open(openerForReveal(path, folder))
    } catch (err) {
      notify(this.wire, why(err))
      this.wire.draw()
    }
  }
  /** Throw away a file's uncommitted changes: back to the last commit, or gone if never committed. */
  async discard(task: string | null, path: string): Promise<void> {
    const panel = this.wire.state.panel
    const root = task ? this.wire.live?.worktreeOf(task) : this.hereOnDisk()
    if (!root || panel?.kind !== 'confirm') return
    const marks = this.wire.live?.marksAt(root) ?? {}
    // A file's name, never a pattern: `*.ts` is the file called that.
    const out = await discardIn(root, `:(literal)${path}`, marks[path] === 'U')
    if (!out.ok) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, busy: false, error: out.said } })
      return
    }
    this.wire.put(
      acknowledge({ ...this.wire.state, panel: null }, `discarded ${path}`, this.wire.now()),
    )
  }
  /**
   * A changed file, opened in the editor with git's answer drawn into it: the
   * same panel a file opens in from FILES or from search, so a change is read
   * and fixed in one place rather than read in one and fixed in another. The
   * task is whose changes these are, and nothing where they are the checkout's.
   */
  async openChange(task: string | null, path: string, chosen = true): Promise<void> {
    this.openFile(this.resolvePath(path), null, true, chosen)
    const opened = this.wire.state.panel
    await this.loadFileDiff(task, path)
    this.landOnChange(opened)
  }

  /**
   * A task's changes, where nobody chose which of them: the first the viewer can
   * show, and the first of all where it can show none, in the viewer either way.
   * Whether there was anything to open, for the door to say so in its own words.
   */
  async openChanges(task: string): Promise<boolean> {
    const changes = this.wire.live?.changes(task) ?? []
    const first =
      changes.find((change) => !onlyItsAppShows(this.resolvePath(change.path))) ?? changes[0]
    if (!first) return false
    await this.openChange(task, first.path, false)
    return true
  }

  /**
   * A changed file opened on its first change rather than on its first line:
   * it was opened to read what changed, and that may be three screens down.
   *
   * Only while the panel is the very one that was opened, untouched — a key,
   * a notch or a click makes another — because git answering after you have
   * started reading must not take the file out from under you. And only here:
   * a save asks git again, and so does turning the changes on, and neither of
   * those is a reason to move what you are reading.
   */
  private landOnChange(opened: Panel | null): void {
    const panel = this.wire.state.panel
    if (panel !== opened || panel?.kind !== 'file' || !showsDiff(panel)) return
    const shown = this.body(panel).rows
    const landing = firstChange(this.viewed.rows(panel.edit), shown)
    if (!landing) return
    const state = { ...this.wire.state, panel: { ...panel, atChange: landing.atChange } }
    this.wire.put(atOffset(state, 'panel', landing.offset, { total: this.lines(), shown }))
    this.wire.draw()
  }

  /**
   * Ask git about the file that is open, and keep the answer with it. Asked
   * where the CHANGES section asks: the task's own worktree when the changes are
   * a task's, and otherwise the checkout in front of you.
   */
  async loadFileDiff(task: string | null, path: string): Promise<void> {
    const live = this.wire.live
    const root = (task ? live?.worktreeOf(task) : null) ?? this.hereOnDisk()
    const open = this.resolvePath(path)
    if (!live || !root) return
    // A file somewhere else is one this checkout cannot be asked about — search
    // reaches into every worktree, and a path in an agent's own words reaches
    // anywhere. Nothing is said about it rather than git being asked a question
    // about `../..`, whose answer would read as "nothing changed".
    const inside = slashed(relative(root, open))
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return
    const base = live.baseOf(task ?? this.wire.state.focused)
    const text = await live.diffAt(root, base, inside).catch(() => null)
    // A look that could not happen is not a look that found nothing, so a git
    // that would not answer leaves the file with no answer beside it.
    if (text === null) return
    // And a slow git must never draw one file's changes into another: the answer
    // is offered to the file it was about and dropped if that is not the one open.
    if (this.viewed.tell(open, task, parseDiff(text))) this.wire.draw()
  }

  /** The diff panel, on a changed file, with every other changed file a step away. */
  async openDiff(task: string, path: string): Promise<void> {
    const files = (this.wire.live?.changes(task) ?? []).map((change) => change.path)
    const at = Math.max(0, files.indexOf(path))
    this.deps.applyPanel({
      panel: diffPanel(task, files.length > 0 ? files : [path], at),
      submit: false,
    })
  }

  async loadDiff(task: string, path: string): Promise<void> {
    this.diff = null
    this.wire.draw()
    const live = this.wire.live
    const root = live?.worktreeOf(task)
    const text =
      live && root ? await live.diffAt(root, live.baseOf(task), path).catch(() => null) : null
    const panel = this.wire.state.panel
    // Only if the panel is still on that file: a slow git must not draw an old diff.
    if (panel?.kind === 'diff' && panel.task === task && panel.files[panel.file] === path) {
      this.diff = text ? parseDiff(text) : parseDiff('')
      this.wire.draw()
    }
  }

  /**
   * Put a question about a file in front of the agent, unsent. Typed into its
   * prompt, not submitted: asking costs money, so you are the one who presses
   * enter.
   */
  async askAbout(task: string, path: string): Promise<void> {
    const pane = this.wire.state.panes.find((p) => p.task === task)
    this.wire.put({ ...selectAgent(this.wire.state, task), panel: null })
    if (!pane?.lane) {
      notify(this.wire, `open ${task}'s agent first, then ask`)
      return
    }
    this.wire.put(viewLane(this.wire.state, task, pane.lane))
    await this.wire.opts.client
      .write(pane.lane as LaneId, new TextEncoder().encode(`Look at ${path}: `))
      .catch(() => {})
  }
  /**
   * The change a diff panel is showing, for a comment on it: whose it is (`''`
   * for the checkout's own), the file as git names it there, and git's answer.
   */
  shown(): Shown | null {
    const panel = this.wire.state.panel
    if (panel?.kind === 'diff') {
      const path = panel.files[panel.file]
      if (!path) return null
      return { task: panel.task, path, diff: this.diff }
    }
    if (panel?.kind !== 'file') return null
    const document = this.documentAt(panel.path)
    // A document a task produced: comments on it are on its passages, and go to that task.
    if (document !== null) return { task: document.task, path: panel.path, diff: null, document }
    const task = this.viewed.about()
    const root = (task ? this.wire.live?.worktreeOf(task) : null) ?? this.hereOnDisk()
    const inside = root ? slashed(relative(root, panel.path)) : ''
    const path =
      inside === '' || inside.startsWith('..') || isAbsolute(inside) ? panel.path : inside
    return { task: task ?? '', path, diff: this.viewed.diff() }
  }

  /** The last answer `documentAt` gave, by the path and the journal's lines it was read from. */
  private documentSeen: {
    path: string
    events: unknown
    size: number
    found: { task: string; name: string } | null
  } | null = null

  /**
   * Which task's document a file is, by the journal's own lines (the path a
   * task handed it over at), or null where it is none. Asked every frame a file
   * is open, so answered again only once the path or the lines are others.
   */
  private documentAt(path: string): { task: string; name: string } | null {
    const events = this.wire.live?.queueFacts().events ?? null
    const seen = this.documentSeen
    const size = events?.length ?? 0
    if (seen?.path === path && seen.events === events && seen.size === size) return seen.found
    const home = this.wire.opts.home
    const one =
      events === null ? undefined : documentsHeld(events).findLast((each) => each.path === path)
    const found = one === undefined ? null : { task: one.task, name: documentName(home, one) }
    this.documentSeen = { path, events, size, found }
    return found
  }

  /** How many lines the viewer has to scroll through, as it is showing the file now. */
  lines(): number {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'file') return 0
    const size = this.deps.size()
    return this.viewed.lines({
      edit: panel.edit,
      formatted: panel.formatted,
      inline: showsDiff(panel),
      width: size.columns,
      height: size.rows,
      skin: this.deps.skin,
    })
  }

  /** The size of the viewer's body, for keeping the caret in it and for reading a click. */
  body(panel: FilePanel): { rows: number; columns: number } {
    return fileBodySize(
      this.deps.size().columns,
      this.deps.size().rows,
      this.lines(),
      panel.asking !== null,
      showsDiff(panel) && this.viewed.rows(panel.edit) !== null,
      panel.asked ?? null,
    )
  }
}
