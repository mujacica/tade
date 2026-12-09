import { createHash } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

// Where Tade's own files are, which is a different question from what is in
// them. Four answers, and nothing here reads or writes anything: they are the
// paths the rest of the house joins onto, and `TADE_HOME` is the one override
// for what Tade keeps, so a test can point the whole of Tade at a temp
// directory by setting it. `TADE_RUNTIME_DIR` is the one for its sockets.

/**
 * Where sockets for this home go.
 *
 * Not in the home itself: a Unix socket path is capped near 104 bytes, and a
 * home under a temp directory or a deep checkout blows that — which shows up as
 * an agent that will not start, for a reason no user could act on. These are
 * runtime files with no value after a restart, so somewhere short and
 * disposable is also the honest place for them.
 *
 * `TADE_RUNTIME_DIR` puts them somewhere else without moving
 * `XDG_RUNTIME_DIR`, which `systemctl --user` reads to find the user's
 * manager: the suite points it at its own temp root (`test/own-tmp.ts`), where
 * on Linux a run's sockets would otherwise pile up in `/run/user/<uid>`.
 */
export function runtimeDir(home: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = env.TADE_RUNTIME_DIR || env.XDG_RUNTIME_DIR || tmpdir()
  return join(base, `tade-${createHash('sha1').update(home).digest('hex').slice(0, 8)}`)
}

/** Root of Tade's per-user state. `TADE_HOME` overrides for tests. */
export function tadeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.TADE_HOME ?? join(homedir(), '.tade')
}

export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(tadeHome(env), 'config.yaml')
}

export function expandHome(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return p
}

/** A path as somebody would type it, `expandHome` undone: `~/vrolta` rather than `/Users/me/vrolta`. */
export function typedHome(p: string): string {
  const home = homedir()
  if (p === home) return '~'
  return p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p
}

/**
 * The folder Tade's own tools and extensions are read from, and which
 * `recordAuthored` commits: `orchestrator.extensions` where somebody set one,
 * and otherwise `extensions` in this home, beside its `skills`.
 *
 * Not `~/.tade/extensions` whatever the home, which is what the default used
 * to be: a second home (`TADE_HOME`, or a test's) then read the first one's
 * tools and staged its folder with `git add -A` on every open — every test
 * that opened a workbench ran it in the developer's real folder, beside their
 * running Tade, and only `test/own-home.ts` moving `~` kept it out. The home
 * is the one answer to "whose Tade is this", so a home's tools are its own;
 * for the default home the path is the same as it always was.
 */
export function extensionsRoot(home: string, configured: string | undefined): string {
  return configured ? expandHome(configured) : join(home, 'extensions')
}

// Where everything Tade writes *about a project* goes, which is a different
// question again — and the answer is "not in the project".
//
// It used to be `.tade/` in the checkout, which meant every repository Tade
// touched needed a `.gitignore` line before the first task file was written,
// or somebody pushed a branch carrying another person's screenshots. The line
// worked, and it was still a file Tade edited in somebody else's repository to
// undo a mess Tade had made. Nothing Tade writes is the project's — a task
// file is what one person asked for, a check run died with the worktree it ran
// in, an attachment is a screenshot off one clipboard — so none of it was ever
// inside the repository for a reason. Here it needs no rule, no exception and
// no permission, and a project Tade has never worked in looks exactly like one
// it has.

/** The folder under the home that holds one folder per project. */
export const PROJECTS_DIR = 'projects'

/**
 * One folder's name, and never a way out of the folder above it.
 *
 * A project's name comes out of `config.yaml` and a task's id can reach here
 * as whatever a model put in a tool call, so both are values from outside this
 * program being joined onto a path. The schemas already refuse anything else
 * (`ConfigSchema.projects`, `TaskId`), and this is here because a path built
 * out of a name nobody checked is the one mistake that turns a bookkeeping
 * folder into a write anywhere on the disk. It throws rather than sanitising:
 * a name Tade could not have written is a caller that is confused, and
 * quietly writing to a different folder than the one it asked for is worse.
 */
function folderName(name: string, what: string): string {
  if (name === '' || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
    throw new Error(`${what} is not a name Tade can make a folder from: ${JSON.stringify(name)}`)
  }
  return name
}

/** Everything Tade writes about one project, by the name the config gives it. */
export function projectDir(home: string, project: string): string {
  return join(home, PROJECTS_DIR, folderName(project, 'a project'))
}

/**
 * The folder name a task keeps its files in, from its id.
 *
 * The project is already the folder above, so only what follows it is left —
 * flattened, because a task id may carry slashes and a folder per level would
 * make `tasks/a/b` and the task `a` indistinguishable.
 */
export function taskFolder(id: string): string {
  return folderName(id.split('/').slice(1).join('-'), 'a task')
}

/** Everything Tade writes about one task: its file, its context, its attachments. */
export function taskDir(home: string, id: string): string {
  return join(projectDir(home, id.split('/')[0] ?? ''), 'tasks', taskFolder(id))
}

/**
 * Where the documents a project's tasks produced are kept: beside its task
 * folders and never inside one, because a task's folder goes when the task is
 * removed and a document is somebody's to read after its agent has gone.
 */
export function documentsDir(home: string, project: string): string {
  return join(projectDir(home, project), 'documents')
}

/**
 * The folder one task's documents go in, named for the task: a task's name is
 * never used twice (`guardName`), so neither is this, and which agent wrote a
 * document is answerable from where it is as well as from the journal.
 */
export function taskDocumentsDir(home: string, id: string): string {
  return join(documentsDir(home, id.split('/')[0] ?? ''), taskFolder(id))
}

/**
 * Where what a removed task's agent left unfinished in its temporary folder is
 * kept, as patches, named for the task (`scratch-save.ts`): beside its
 * documents and never inside its own folder, which goes with it.
 */
export function savedDir(home: string, id: string): string {
  return join(projectDir(home, id.split('/')[0] ?? ''), 'saved', taskFolder(id))
}

/**
 * Where another machine's work in one of this machine's projects is kept: a
 * bare repository borrowing the project's own objects as alternates, holding
 * what the other machines added (`core/src/elsewhere.ts`). In the home and
 * never in the checkout, which it only ever reads; derived, and always safe to
 * delete — the next fetch makes it again.
 */
export function mirrorDir(home: string, project: string): string {
  return join(projectDir(home, project), 'mirror.git')
}

/**
 * Where a copy of a document another machine's work produced is kept here, once
 * somebody asked to read it (`wire/remote-machine.ts`): under that machine's
 * name, the project and the task's own folder there, so two machines' documents
 * never share a path. A copy — the document stays the truth on the machine that
 * made it — and always safe to delete: reading it again fetches it again.
 *
 * **Every part came from another machine but its name here**, so a task that is
 * not a task id or a name that is not a file's name — `..`, a separator — is
 * refused rather than joined, and so is a machine name the config could not
 * hold: a path is never somewhere else's word.
 */
export function remoteDocumentPath(
  home: string,
  machine: string,
  task: string,
  name: string,
): string {
  // Its name here is held by `RemoteName` in the config; said again so no other path can use it.
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(machine)) {
    throw new Error('a document is kept only for a machine named by `remotes.<name>`')
  }
  const [project = '', rest = ''] = task.split(/\/(.*)/s)
  if (!/^[a-z0-9][a-z0-9-]*$/.test(project) || !/^[a-z0-9][a-z0-9._-]*$/.test(rest)) {
    throw new Error(`${machine} named a document of something that is not a task`)
  }
  if (!/^(?!\.\.?$)[^/\\\0]{1,200}$/.test(name)) {
    throw new Error(`${machine} named a document by something that is not a file's name`)
  }
  return join(home, 'remotes', machine, 'documents', project, taskFolder(task), name)
}

/**
 * Where this machine keeps what it last heard from another machine of the
 * person's, by the name it has here (`remotes.<name>`): its last projection
 * (`projection.json`), so a window opened while that machine is down draws it
 * `as of` when it was heard rather than as nothing. A copy of what that
 * machine said about itself, never a second truth about it — and always safe
 * to delete: the next time it is heard it is written again.
 */
export function machineDir(home: string, machine: string): string {
  // Its name here is held by `RemoteName` in the config; said again so no other path can use it.
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(machine)) {
    throw new Error('a machine is kept only by a name `remotes.<name>` can hold')
  }
  return join(home, 'machines', machine)
}

/**
 * A Tade Server this machine is linked to (`tade server link`, `tade/1`): this
 * machine's device key for it in `device.json` — told, and the one thing here
 * the server cannot give back, so never deleted unasked — and a read-only copy
 * of the streams it has read, so a conversation shows while offline. The copy
 * is always safe to delete. A name a server is kept by is the same shape as a
 * machine's.
 */
export function serverDir(home: string, server: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(server)) {
    throw new Error(
      `a server is kept only by a short lower-case name, not ${JSON.stringify(server)}`,
    )
  }
  return join(home, 'servers', server)
}

/**
 * Who this machine is, to every other machine of the person's: its id, minted
 * once and kept across renames, and its journal's epoch, minted when the
 * journal is created and again by `tade host restore` (`@tade/workbench`'s
 * `machine-file.ts`). Not derived — an id made again is a different machine to
 * everybody holding a copy of this one's journal — so it is backed up with the
 * home and never deleted.
 */
export function machineFile(home: string): string {
  return join(home, 'machine.json')
}

/**
 * Where a copy of another machine's journal is kept here, by that machine's id
 * (`feeds.ts`): its lines in `events.jsonl`, what it is in `feed.json`, where
 * this machine and it last stood in `sync.json`, and any copy set aside by a
 * fork beside them. Beside the folders `machineDir` keeps by a remote's name,
 * which an id — thirty-six characters — can never be. A copy, and always safe to
 * delete: the next exchange fetches it again.
 */
export function feedDir(home: string, id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('a copy of a journal is kept only by a machine id')
  }
  return join(home, 'machines', id)
}

/**
 * What was pasted to the orchestrator: a picture taken off the clipboard at
 * its line, kept in the orchestrator's own folder (`runDir`) beside what its
 * harness keeps there. It went to the temp folder, where nothing ever took one
 * away; here one is kept a week, as its harness's copy is (`forgetOldPictures`).
 * One handed to an agent the orchestrator starts is copied into that task's
 * own `attachments` (`handOffFiles`), and goes with the task.
 */
export function orchestratorAttachments(home: string): string {
  return join(home, 'orchestrator', 'attachments')
}

/**
 * The spool the local intake door writes into, and the `intake.cli` watch
 * reads: one file per request, named by the id the door gave it.
 *
 * Here rather than in the extension that reads it, because two programs share
 * it — `tade intake` writes a request without the window being open, and the
 * watch picks it up on its next look — and because it is one more thing Tade
 * writes, which means it goes under the home like all of them. A request is
 * somebody's words about a repository and not the repository's, so there is
 * nothing about it that belongs in a checkout.
 *
 * **A spool file is written once and never edited.** It is the immutable raw
 * material an envelope's `material.ref` points at: an edit is a new file at a
 * new revision, which is what makes "the text has moved since you approved it"
 * a fact rather than a guess.
 */
export function intakeSpool(home: string): string {
  return join(home, 'intake')
}

/**
 * The config changes a terminal made while a window held the journal, waiting
 * for that window to write them down (`@tade/workbench/config-changes`): one
 * file per write, and gone once it is in the journal.
 */
export function configChangesSpool(home: string): string {
  return join(home, 'config-changes')
}

/**
 * The tasks a terminal asked for while a window held the journal, waiting for
 * that window to make them (`@tade/workbench/task-requests`): one file per
 * request, then its answer, each gone once read.
 */
export function taskRequestsSpool(home: string): string {
  return join(home, 'task-requests')
}

/**
 * What a terminal asked of the accounts while a window held the home — `tade
 * accounts add`, `use`, `remove` or `name` beside a running `tade serve` —
 * waiting for that window to do it (`@tade/workbench/account-requests`): one
 * file per request, then its answer, each gone once read.
 */
export function accountRequestsSpool(home: string): string {
  return join(home, 'account-requests')
}

/**
 * Where what Tade records *about a directory* goes — check runs, the run lock,
 * what is running now.
 *
 * A task with a worktree of its own is the only thing in it, so its records are
 * its own; every task in the project's own checkout shares the directory, so
 * they share the project's. That is the same answer as before, written the same
 * way round: one directory, one set of records.
 */
export function recordsDir(home: string, project: string, task?: string | null): string {
  return task ? taskDir(home, task) : projectDir(home, project)
}
