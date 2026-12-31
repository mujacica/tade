// @ts-nocheck
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants as fsConstants, existsSync } from "node:fs";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { spawn, type ChildProcess } from "node:child_process";
import { registerSessionResourceCleanup } from "@earendil-works/pi-ai";
import { TurnRelay } from "./turn-relay.ts";
import { usageCreditsAllowed, usageCreditsChargeError, type RateLimitInfo } from "./billing.ts";
import { envFlagEnabled } from "./env.ts";
import type { DiscoveredClaudeModel } from "./model-catalog.ts";
import type {
  AnthropicStreamEvent,
  NativeFrame,
  NativeMessage,
  NativeOutputEvent,
  NativeResult,
  NativeUsage,
} from "./native-types.ts";
import type { NativeSystemInjection, ToolManifestEntry } from "./transcript.ts";

export const INSTALL_HINT =
  "Claude Code is not installed. Install it with `npm install -g @anthropic-ai/claude-code` " +
  "or set PI_CLAUDE_CODE_COMMAND to the executable.";
export const LOGIN_HINT = "Claude Code is installed but not logged in. Run `claude auth login` and try again.";
/** Tade: `LOGIN_HINT` naming the account folder the check ran in, whose sign-in the plain line is not. */
function loginHint(env: Record<string, string | undefined>): string {
  const dir = env.CLAUDE_CONFIG_DIR;
  if (!dir) return LOGIN_HINT;
  const quoted = `'${dir.replaceAll("'", "'\\''")}'`;
  return LOGIN_HINT.replace("`claude auth login`", `\`CLAUDE_CONFIG_DIR=${quoted} claude auth login\``);
}
/** Optional PowerShell host used to launch a configured `.ps1` Claude Code command. */
export const POWERSHELL_ENV = "PI_CLAUDE_CODE_POWERSHELL";

export interface ClaudeStatus {
  available: boolean;
  loggedIn: boolean;
  /** True when Claude Code reports a Claude Pro/Max-style subscription login. */
  subscription: boolean;
  authMethod?: string;
  plan?: string;
  detail?: string;
  command?: string;
  /**
   * Set when `claude auth status` could not be spawned, exited without a JSON
   * payload, or returned unparsable JSON. A genuine logout leaves this unset.
   */
  diagnostic?: boolean;
  /** Set, with `diagnostic`, when it was stopped at its deadline rather than failing by itself. */
  timedOut?: boolean;
}

/** A captured process stopped at its deadline (`captureProcess`), told apart from one that failed. */
export class CaptureTimeout extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`did not answer within ${Math.round(timeoutMs / 1000)} s, so it was stopped`);
    this.name = "CaptureTimeout";
    this.timeoutMs = timeoutMs;
  }
}

export interface RunClaudeInput {
  model: string;
  /** Working directory exposed to Claude and used for Pi tool paths. */
  cwd?: string;
  frames: NativeFrame[];
  systemPrompt: string;
  manifest: ToolManifestEntry[];
  extraBody: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  upstreamUrl?: string;
  /** Native system messages Claude Code injected immediately after that user message. */
  initialSystemMessages?: unknown[];
  /** Pi system/tool deltas to restore at their historical assistant boundaries. */
  nativeSystemInjections?: NativeSystemInjection[];
  /** Beta features appended to Claude Code's own request header by the turn relay. */
  betas?: string[];
  onEvent?: (event: AnthropicStreamEvent) => void;
  /** Pi session whose linear continuation may reuse a warm Claude process. */
  sessionId?: string;
}

export interface RunClaudeOutput {
  message: NativeMessage;
  result: NativeResult;
  usage: NativeUsage;
  exitCode: number;
  relay: {
    upstreamRequests: number;
    blockedRequests: number;
    requestId?: string;
  };
  initialSystemMessages?: unknown[];
  /** Latest plan-limit status Claude Code reported for this turn. */
  rateLimit?: RateLimitInfo;
}

function configuredCommand(env: Record<string, string | undefined>): string {
  return envValue(env, "PI_CLAUDE_CODE_COMMAND") || "claude";
}

/**
 * Read an environment entry. Windows environment blocks are case-insensitive
 * (`Path`, not `PATH`), and copying `process.env` into a plain object loses
 * Node's case-insensitive proxy, so look the name up case-insensitively there.
 */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  if (process.platform !== "win32") return undefined;
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Candidate paths for a command name, in the order Windows would resolve them. */
function commandCandidates(command: string, env: Record<string, string | undefined>): string[] {
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) return [resolve(command)];

  const extensions =
    process.platform === "win32"
      ? (envValue(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").flatMap((suffix) => [suffix, suffix.toLowerCase()])
      : [""];
  const candidates: string[] = [];
  for (const directory of (envValue(env, "PATH") || "").split(delimiter)) {
    if (!directory) continue;
    for (const suffix of extensions) {
      candidates.push(join(directory, process.platform === "win32" && extname(command) ? command : command + suffix));
    }
  }
  return candidates;
}

export async function resolveClaudeExecutable(
  env: Record<string, string | undefined> = process.env,
): Promise<string | undefined> {
  for (const candidate of commandCandidates(configuredCommand(env), env)) {
    if (await executable(candidate)) return candidate;
  }
  return undefined;
}

/**
 * PowerShell host for a configured `.ps1` command. Noninteractive and
 * deterministic: an explicit override wins, then PowerShell 7 (`pwsh`) because
 * its native argument forwarding preserves embedded quotes, then the Windows
 * PowerShell that ships with every supported Windows release.
 */
function resolvePowerShell(env: Record<string, string | undefined>): string {
  const configured = envValue(env, POWERSHELL_ENV)?.trim();
  if (configured) return configured;
  for (const command of ["pwsh", "powershell"]) {
    const candidate = commandCandidates(command, env).find((path) => existsSync(path));
    if (candidate) return candidate;
  }
  return "powershell.exe";
}

function claudeEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    // Windows environment names are case-insensitive, so strip every spelling.
    const apiKey = process.platform === "win32" ? key.toUpperCase() === "ANTHROPIC_API_KEY" : key === "ANTHROPIC_API_KEY";
    if (!apiKey) output[key] = value;
  }
  const configDir = envValue(output, "PI_CLAUDE_CODE_CONFIG_DIR");
  if (configDir) output.CLAUDE_CONFIG_DIR = configDir;
  return output;
}

/** How long output is waited for past the exit: a child the command left running can hold it open. */
const OUTPUT_GRACE_MS = 1_000;

/** Wait for an exited process's output to close, for `OUTPUT_GRACE_MS` at most, or until aborted. */
function outputClosed(closed: Promise<void>, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    // Timers run before reads: `setImmediate` lets what is already in the pipe be read first, even
    // when the event loop stalled for the whole grace.
    const timer = setTimeout(() => setImmediate(done), OUTPUT_GRACE_MS);
    signal?.addEventListener("abort", done, { once: true });
    void closed.then(done);
  });
}

/** Run a Claude Code command to completion and capture its output. Exported for tests. */
export async function captureProcess(
  command: string,
  args: string[],
  env: Record<string, string>,
  signal?: AbortSignal,
  timeoutMs = 20_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  signal?.throwIfAborted();
  // In a process group of its own, as a turn's process is, so stopping it at its deadline stops
  // what it started too: `killProcessTree` signals the group, and with none it ended the shell or
  // launcher alone and left its children running.
  const child = spawnCommand(command, args, {
    env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => (stdout = (stdout + chunk).slice(-1_000_000)));
  child.stderr?.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-65_536)));
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));

  const abort = () => killProcessTree(child);
  signal?.addEventListener("abort", abort, { once: true });
  // Which ended it is said: Tade's deadline, or the process failing by itself (a signal from
  // somebody else, a crash). Both used to read "exited from signal SIGKILL".
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs);
  try {
    let code: number;
    try {
      code = await childExit(child);
    } catch (error) {
      signal?.throwIfAborted();
      throw timedOut ? new CaptureTimeout(timeoutMs) : error;
    }
    signal?.throwIfAborted();
    if (timedOut) throw new CaptureTimeout(timeoutMs);
    // It ended within its deadline, but 'exit' can come before the last of its output is read.
    clearTimeout(timer);
    await outputClosed(closed, signal);
    signal?.throwIfAborted();
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function outputTail(text: string, limit = 500): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `...${trimmed.slice(-limit)}` : trimmed;
}

/** Parse the `claude auth status` payload, tolerating leading non-JSON noise. */
function statusPayload(stdout: string): Record<string, unknown> | undefined {
  const text = stdout.trim();
  if (!text) return undefined;
  const candidates = [text];
  const brace = text.indexOf("{");
  if (brace > 0) candidates.push(text.slice(brace));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // Try the next candidate; a parse failure is reported by the caller.
    }
  }
  return undefined;
}

/**
 * How long one `claude auth status` is given. It answers in about 3 s on a laptop running 70
 * agents' worth of load, and in 5–13 s with two dozen started at once; a 20 s deadline was what
 * ended a Tade agent's turn after 1 h 32 m on 2026-12-17 (`durable-047d6639e1ca9517`: the turn
 * failed 20.4 s after its last tool result). A minute is what a loaded machine needs, and it is
 * rarely waited for: a good answer is reused (`READY_STATUS_TTL_MS`).
 */
export const STATUS_TIMEOUT_MS = 60_000;

export async function getClaudeStatus(
  envInput: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
  timeoutMs = STATUS_TIMEOUT_MS,
): Promise<ClaudeStatus> {
  const env = claudeEnvironment(envInput);
  const command = await resolveClaudeExecutable(env);
  if (!command) return { available: false, loggedIn: false, subscription: false, detail: INSTALL_HINT };

  let result: { code: number; stdout: string; stderr: string };
  try {
    result = await captureProcess(command, ["auth", "status"], env, signal, timeoutMs);
  } catch (error) {
    if (signal?.aborted) throw error;
    const timedOut = error instanceof CaptureTimeout;
    const message = error instanceof Error ? error.message : String(error);
    return {
      available: true,
      loggedIn: false,
      subscription: false,
      command,
      diagnostic: true,
      ...(timedOut ? { timedOut: true } : {}),
      detail: timedOut
        ? `Claude Code status check timed out: \`claude auth status\` ${message}`
        : `Claude Code status check failed: the CLI itself failed (${message})`,
    };
  }

  const payload = statusPayload(result.stdout);
  // Only a boolean loggedIn says whether Claude Code is logged in; `{}` says nothing.
  if (typeof payload?.loggedIn !== "boolean") {
    // A launch or CLI failure must not masquerade as a logged-out account.
    // stdout may hold the account's email: report stderr only.
    const output = outputTail(result.stderr) || "(no output)";
    return {
      available: true,
      loggedIn: false,
      subscription: false,
      command,
      diagnostic: true,
      detail: `Claude Code status check failed (exit ${result.code}): unparsable auth status (stderr: ${output})`,
    };
  }

  // Claude Code reports a logout as JSON with `loggedIn: false`, sometimes with
  // a non-zero exit code. Only a JSON payload is authoritative for login state.
  const loggedIn = payload.loggedIn;
  const plan = typeof payload.subscriptionType === "string" ? payload.subscriptionType : undefined;
  return {
    available: true,
    loggedIn,
    subscription: loggedIn && !!plan,
    command,
    authMethod: typeof payload.authMethod === "string" ? payload.authMethod : undefined,
    plan,
    detail: loggedIn ? undefined : loginHint(env),
  };
}

// Whether Claude Code is installed and signed in, asked before a turn starts a Claude process.
//
// A status check that does not answer is the harness's trouble, never the turn's: on 2026-12-17 a
// Tade agent's turn ended after 1 h 32 m and 87 tool calls with "model_error: Claude Code status
// check failed: Claude Code exited from signal SIGKILL" — `claude auth status` had not answered
// within 20 s on a loaded machine, was killed, and the kill was read as the CLI failing. So:
//
// - A good answer is reused for `READY_STATUS_TTL_MS`, and past that it still stands while it is
//   asked again in the background (for up to `KNOWN_GOOD_MS`): a turn waits on the check only the
//   first time a process asks. A real sign-out is still seen — by that background check, and by
//   Claude Code itself refusing the request, which Tade reads as `signedOut`.
// - With no good answer to stand on, it is asked up to `STATUS_ATTEMPTS` times with backoff, each
//   with a deadline a loaded machine can meet (`STATUS_TIMEOUT_MS`), and only then fails the turn.
// - Every check that did not answer is told to `onStatusTrouble` listeners, healed or not, so the
//   lane declares it as a harness fault (`status_check`) and Tade reports it once per kind.

/** How long a good answer is used without asking again. */
export const READY_STATUS_TTL_MS = 5 * 60_000;
/** How long a good answer stands while the checks after it do not answer. */
export const KNOWN_GOOD_MS = 6 * 3_600_000;
/** How many times a check is made before a turn with nothing to stand on fails. */
export const STATUS_ATTEMPTS = 3;
/** The wait before the first retry; doubled after each. */
export const STATUS_BACKOFF_MS = 2_000;

/** A status check that did not answer, as told to `onStatusTrouble`. */
export interface StatusTrouble {
  /** The turn went on regardless: on an earlier good answer, or on a retry that answered. */
  healed: boolean;
  /** It was stopped at its deadline, rather than the CLI failing by itself. */
  timedOut: boolean;
  /** Attempts made, the one that answered included. */
  attempts: number;
  detail: string;
}

const statusListeners = new Set<(trouble: StatusTrouble) => void>();

/** Be told of each status check that did not answer. Returns the way to stop being told. */
export function onStatusTrouble(listener: (trouble: StatusTrouble) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function troubled(trouble: StatusTrouble): void {
  for (const listener of statusListeners) {
    try {
      listener(trouble);
    } catch {
      // A listener's own failure is its own; the turn goes on.
    }
  }
}

interface ReadyStatus {
  command: string;
  /** Asked at, in ms: fresh for `READY_STATUS_TTL_MS`, standing for `KNOWN_GOOD_MS`. */
  at: number;
  /** The background check in flight, so a burst of turns asks once. */
  asking?: Promise<void>;
}
const readyStatusCache = new Map<string, ReadyStatus>();

/** Forget every answer kept: for tests, and after a sign-in changed. */
export function forgetClaudeStatus(): void {
  readyStatusCache.clear();
}

/** What a test may shorten. */
export interface ReadyOptions {
  timeoutMs?: number;
  backoffMs?: number;
  attempts?: number;
  now?: () => number;
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Resolve a logged-in Claude Code executable. A good answer is reused, and stands while the checks
 * after it do not answer; with none, the check is retried with backoff before the turn fails.
 */
export async function readyClaudeCommand(
  envInput: Record<string, string | undefined>,
  signal?: AbortSignal,
  options: ReadyOptions = {},
): Promise<string> {
  const now = options.now ?? Date.now;
  const env = claudeEnvironment(envInput);
  const key = JSON.stringify([
    configuredCommand(env),
    envValue(env, "PATH"),
    envValue(env, "HOME") ?? envValue(env, "USERPROFILE"),
    env.CLAUDE_CONFIG_DIR,
    envValue(env, POWERSHELL_ENV),
  ]);
  const cached = readyStatusCache.get(key);
  if (cached && now() - cached.at < READY_STATUS_TTL_MS) return cached.command;
  if (cached && now() - cached.at < KNOWN_GOOD_MS) {
    // Stale but standing: the turn goes on, and it is asked again beside it.
    cached.asking ??= recheck(key, cached, env, options).finally(() => {
      cached.asking = undefined;
    });
    return cached.command;
  }

  const attempts = Math.max(1, options.attempts ?? STATUS_ATTEMPTS);
  let last: ClaudeStatus | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await pause((options.backoffMs ?? STATUS_BACKOFF_MS) * 2 ** (attempt - 2), signal);
    const status = await getClaudeStatus(env, signal, options.timeoutMs);
    if (!status.available || !status.command) throw new Error(INSTALL_HINT);
    if (status.diagnostic) {
      last = status;
      continue;
    }
    if (last) troubled({ healed: true, timedOut: last.timedOut === true, attempts: attempt, detail: last.detail ?? "" });
    if (!status.loggedIn) {
      readyStatusCache.delete(key);
      throw new Error(status.detail ?? LOGIN_HINT);
    }
    readyStatusCache.set(key, { command: status.command, at: now() });
    return status.command;
  }
  // It never answered. The executable is there (`command`), and Claude Code refuses a request
  // itself when it is signed out — which Tade reads as `signedOut` — so the turn goes ahead rather
  // than dying of a check. Nothing is kept: the next turn asks again. Said unhealed, because the
  // check kept failing: that is what surfaces it as work.
  const detail = `${last?.detail ?? "Claude Code status check failed"} (asked ${attempts} times; the turn went ahead without it)`;
  troubled({ healed: false, timedOut: last?.timedOut === true, attempts, detail });
  return last!.command!;
}

/** The check behind a standing answer: a sign-out ends it, a check that did not answer leaves it. */
async function recheck(
  key: string,
  cached: ReadyStatus,
  env: Record<string, string>,
  options: ReadyOptions,
): Promise<void> {
  const now = options.now ?? Date.now;
  let status: ClaudeStatus;
  try {
    status = await getClaudeStatus(env, undefined, options.timeoutMs);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    troubled({ healed: true, timedOut: false, attempts: 1, detail });
    return;
  }
  if (readyStatusCache.get(key) !== cached) return;
  if (status.diagnostic) {
    troubled({ healed: true, timedOut: status.timedOut === true, attempts: 1, detail: status.detail ?? "" });
    return;
  }
  if (!status.available || !status.command || !status.loggedIn) {
    readyStatusCache.delete(key);
    return;
  }
  readyStatusCache.set(key, { command: status.command, at: now() });
}

function isDiscoveredModel(value: unknown): value is DiscoveredClaudeModel {
  if (!value || typeof value !== "object") return false;
  const model = value as Partial<DiscoveredClaudeModel>;
  return (
    typeof model.value === "string" &&
    typeof model.displayName === "string" &&
    typeof model.description === "string" &&
    (model.resolvedModel === undefined || typeof model.resolvedModel === "string")
  );
}

/** Ask the installed Claude Code process for the account's selectable model catalog. */
export async function discoverClaudeModels(
  envInput: Record<string, string | undefined> = process.env,
  signal?: AbortSignal,
  timeoutMs = 20_000,
): Promise<DiscoveredClaudeModel[]> {
  signal?.throwIfAborted();
  const env = processEnvironment(envInput, {}, "discovery");
  const command = await resolveClaudeExecutable(env);
  if (!command) throw new Error(INSTALL_HINT);

  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    "default",
    "--tools",
    "",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--no-session-persistence",
    "--mcp-config",
    JSON.stringify({ mcpServers: {} }),
  ];
  const child = spawnCommand(command, args, {
    cwd: process.cwd(),
    env,
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-65_536)));

  const abort = () => killProcessTree(child);
  signal?.addEventListener("abort", abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(child);
  }, timeoutMs);

  const requestId = `pi-models-${Date.now()}`;
  // A probe that exits before taking its input fails these writes with EPIPE; its exit code reports the failure, and an
  // unheard stream error would crash the host instead (Ultimate #547832, test/e2e/claude-code.test.ts).
  child.stdin?.on("error", () => {});
  // Tade: `initialize` alone, and no message after it: with none there is nothing a turn could answer.
  child.stdin?.end(
    `${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } })}\n`,
  );

  let models: DiscoveredClaudeModel[] | undefined;
  try {
    const reader = createInterface({ input: child.stdout!, crlfDelay: Infinity });
    for await (const line of reader) {
      if (!line.trim()) continue;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (event.type !== "control_response") continue;
      const envelope = event.response as Record<string, unknown> | undefined;
      if (envelope?.request_id !== requestId || envelope.subtype !== "success") continue;
      const response = envelope.response as Record<string, unknown> | undefined;
      if (Array.isArray(response?.models)) models = response.models.filter(isDiscoveredModel);
    }
    const exitCode = await childExit(child);
    signal?.throwIfAborted();
    if (timedOut) throw new Error("Claude Code model discovery timed out");
    if (exitCode !== 0) throw new Error(`Claude Code model discovery failed${stderr ? `: ${stderr.trim().slice(-500)}` : ""}`);
    if (!models?.length) throw new Error("Claude Code returned no selectable models");
    return models;
  } catch (error) {
    if (timedOut) throw new Error("Claude Code model discovery timed out", { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    if (child.exitCode === null) killProcessTree(child);
  }
}

let launch: typeof spawn = spawn;

/** Start Claude Code's processes with `start` instead of `child_process.spawn`. */
export function useSpawn(start: typeof spawn): void {
  launch = start;
}

// cmd.exe reparses the whole `/c` string, so tokens need cmd-level escaping in
// addition to the quoting the receiving program's own command line parser
// (CommandLineToArgvW) expects. The token rules below follow https://qntm.org/cmd.
const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/gu;

function escapeCmdCommand(value: string): string {
  return value.replace(CMD_META_CHARS, "^$1");
}

function escapeCmdArgument(value: string): string {
  // Double backslashes that precede a quote, or that would precede the closing
  // quote added below, so the child's parser restores them verbatim.
  const quoted = `"${value.replace(/(?=(\\+?)?)\1"/gu, '$1$1\\"').replace(/(?=(\\+?)?)\1$/u, "$1$1")}"`;
  return quoted.replace(CMD_META_CHARS, "^$1");
}

/** PowerShell single-quoted literal: everything is literal except `'`, which doubles. */
function powershellLiteral(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

/**
 * Launch a configured `.ps1` Claude Code command through a noninteractive
 * PowerShell. The script text travels as `-EncodedCommand` so the Windows
 * command line parser never sees the scripts' arguments.
 */
function spawnPowerShellScript(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2],
): ChildProcess {
  const shell = resolvePowerShell(options?.env ?? process.env);
  // `-Command` collapses a script's exit code to 0 or 1, so forward it explicitly.
  const script = [
    [`& ${powershellLiteral(command)}`, ...args.map(powershellLiteral)].join(" "),
    "$ok = $?",
    "if ($LASTEXITCODE) { exit $LASTEXITCODE }",
    "if (-not $ok) { exit 1 }",
  ].join("; ");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return launch(
    shell,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    options,
  );
}

/**
 * Spawn Claude Code. `.cmd`/`.bat` shims need a cmd.exe command line that is
 * escaped once and passed verbatim; `.ps1` needs a PowerShell host. Native
 * executables (and every POSIX command) are spawned directly.
 */
export function spawnCommand(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2],
): ChildProcess {
  if (process.platform !== "win32") return launch(command, args, options);
  if (/\.(?:cmd|bat)$/iu.test(command)) {
    const comspec = envValue(options?.env ?? {}, "COMSPEC") || process.env.COMSPEC || "cmd.exe";
    const line = `"${[escapeCmdCommand(command), ...args.map(escapeCmdArgument)].join(" ")}"`;
    return launch(comspec, ["/d", "/s", "/c", line], { ...options, windowsVerbatimArguments: true });
  }
  if (/\.ps1$/iu.test(command)) return spawnPowerShellScript(command, args, options);
  return launch(command, args, options);
}

function childExit(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    const exited = (code: number | null, signal: NodeJS.Signals | null) => {
      if (code !== null) resolve(code);
      else reject(new Error(`Claude Code exited from signal ${signal ?? "unknown"}`));
    };
    // 'exit' can come before stdout ends, so a caller that read its output first may have missed it.
    if (child.exitCode !== null || child.signalCode !== null) return exited(child.exitCode, child.signalCode);
    child.once("error", reject);
    child.once("exit", exited);
  });
}

export function killProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null) return;
  // An injected spawn may learn the pid only at its "spawn" event.
  if (child.pid === undefined) {
    child.once("spawn", () => killProcessTree(child));
    return;
  }
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.unref();
    return;
  }
  try {
    // Only an integer above 1 names a process group: kill(-1) signals every
    // process of the user and kill(-0) the caller's own group. Any other pid
    // ends the child alone, below (Ultimate #562356: a test's fake child with
    // pid 1 ended a desktop session here).
    if (!Number.isSafeInteger(child.pid) || child.pid <= 1) throw new Error(`Not a process group: ${child.pid}`);
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // It exited between the checks.
    }
  }
}

class AsyncQueue<T> {
  private readonly values: T[] = [];
  private readonly waiters: Array<(value: IteratorResult<T>) => void> = [];
  private ended = false;
  private failure?: Error;

  push(value: T): void {
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value, done: false });
    else this.values.push(value);
  }

  end(error?: Error): void {
    this.ended = true;
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  async next(signal: AbortSignal | undefined, timeoutMs: number): Promise<T | undefined> {
    if (this.values.length) return this.values.shift();
    if (this.ended) {
      if (this.failure) throw this.failure;
      return undefined;
    }
    signal?.throwIfAborted();

    return new Promise<T | undefined>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        fn();
      };
      const waiter = (item: IteratorResult<T>) =>
        finish(() => {
          if (item.done && this.failure) reject(this.failure);
          else resolve(item.done ? undefined : item.value);
        });
      const onAbort = () => finish(() => reject(signal?.reason ?? new Error("Claude Code request aborted")));
      const timer = setTimeout(() => finish(() => reject(new Error("Claude Code stream timed out"))), timeoutMs);
      this.waiters.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

function conflictingEnvironment(env: Record<string, string>): string[] {
  const conflicts = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_FOUNDRY_API_KEY"].filter(
    (key) => !!env[key],
  );
  for (const key of ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) {
    if (envFlagEnabled(env[key])) conflicts.push(key);
  }
  return conflicts;
}

function processEnvironment(
  input: Record<string, string | undefined> | undefined,
  extraBody: Record<string, unknown>,
  purpose: "request" | "discovery" = "request",
): Record<string, string> {
  const env = claudeEnvironment({ ...process.env, ...input });
  const conflicts = conflictingEnvironment(env);
  if (conflicts.length) {
    throw new Error(`Claude Code subscription provider refuses conflicting auth/backend overrides: ${conflicts.join(", ")}`);
  }
  delete env.CLAUDE_CODE_EXTRA_BODY;
  Object.assign(env, {
    CLAUDE_CODE_ENTRYPOINT: "pi-agent",
    ENABLE_TOOL_SEARCH: "false",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_FEEDBACK_COMMAND: "1",
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
    CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
    // Claude Code would add these as reminders to user messages and tool
    // results. The relay also strips anything else it adds there.
    // Ultimate opts back in with an explicit "0" (extensions/claude-code).
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: env.CLAUDE_CODE_DISABLE_AUTO_MEMORY === "0" ? "0" : "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_MAX_RETRIES: "0",
    DISABLE_AUTO_COMPACT: "1",
    DISABLE_COMPACT: "1",
    CLAUDE_CODE_TOTAL_TOKENS_REMINDER: "off",
    DISABLE_ERROR_REPORTING: "1",
  });
  // These flags also disable the feature flags that unlock Claude Code's served
  // model catalog, so discovery runs without them, inherited ones included
  // (Fable 5.2 on 2.1.321); conversation workers remain isolated from
  // nonessential traffic.
  if (purpose === "discovery") {
    delete env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
    delete env.DISABLE_TELEMETRY;
  } else {
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
    env.DISABLE_TELEMETRY = "1";
  }
  if (typeof extraBody.max_tokens === "number") env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(extraBody.max_tokens);
  return env;
}

/** Writes a frame stamped with a fresh uuid, which Claude Code echoes back on that frame's result. */
async function writeFrame(child: ChildProcess, frame: NativeFrame): Promise<string> {
  if (!child.stdin?.writable) throw new Error("Claude Code stdin closed during history replay");
  const uuid = randomUUID();
  if (!child.stdin.write(`${JSON.stringify({ ...frame, uuid })}\n`)) {
    await once(child.stdin, "drain");
  }
  return uuid;
}

/** True when the result names user messages and this turn's frame is not one of them. */
function resultIsForAnotherMessage(result: NativeResult, uuid: string): boolean {
  const ids = result.user_message_uuids;
  return Array.isArray(ids) && ids.length > 0 && !ids.includes(uuid);
}

function nativeErrorText(event: Extract<NativeOutputEvent, { type: "assistant" }>): string | undefined {
  const messageError = (event.message as Record<string, unknown>).error;
  if (!event.error && !messageError) return undefined;
  return event.message.content
    .filter((block): block is Extract<(typeof event.message.content)[number], { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function withoutCacheControl(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCacheControl);
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key !== "cache_control") output[key] = withoutCacheControl(child);
  }
  return output;
}

interface NativeRequestMessage {
  role?: string;
  content?: unknown;
}

function requestMessages(body: Buffer | undefined): NativeRequestMessage[] | undefined {
  if (!body) return undefined;
  try {
    const payload = JSON.parse(body.toString("utf8")) as { messages?: unknown };
    return Array.isArray(payload.messages) ? (payload.messages as NativeRequestMessage[]) : undefined;
  } catch {
    return undefined;
  }
}

function deriveInitialSystemMessages(body: Buffer | undefined): unknown[] | undefined {
  const messages = requestMessages(body);
  if (messages?.[0]?.role !== "user") return undefined;
  let end = 1;
  while (messages[end]?.role === "system") end += 1;
  const systems = messages.slice(1, end);

  // A replayed history from an older carrier has the date reminder at the
  // moving tail rather than in the initial environment reminder. Snapshot it
  // beside the environment so the next request has a stable prefix.
  let trailingStart = messages.length;
  while (trailingStart > end && messages[trailingStart - 1]?.role === "system") trailingStart -= 1;
  if (trailingStart < messages.length) systems.push(...messages.slice(trailingStart));
  return systems.length ? structuredClone(systems) : undefined;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      block && typeof block === "object" && typeof (block as Record<string, unknown>).text === "string"
        ? ((block as Record<string, unknown>).text as string)
        : "",
    )
    .join("");
}

function setCacheBreakpoint(message: NativeRequestMessage): void {
  if (typeof message.content === "string") {
    message.content = [
      { type: "text", text: message.content, cache_control: { type: "ephemeral", ttl: "1h" } },
    ];
    return;
  }
  if (!Array.isArray(message.content) || message.content.length === 0) return;
  const last = message.content.at(-1);
  if (!last || typeof last !== "object") return;
  // One breakpoint per message: Claude Code may already have marked an earlier
  // block (e.g. a trailing date-reminder system message), and a second marker
  // here would exceed Anthropic's four-breakpoint limit.
  for (const block of message.content) {
    if (block && typeof block === "object") delete (block as Record<string, unknown>).cache_control;
  }
  (last as Record<string, unknown>).cache_control = { type: "ephemeral", ttl: "1h" };
}

function setReplayCacheBreakpoints(messages: NativeRequestMessage[]): void {
  const userIndexes = messages
    .map((message, index) => (message.role === "user" ? index : -1))
    .filter((index) => index >= 0);
  // Rebuild message breakpoints, including markers nested in tool results or
  // retained in the initial user prefix. Together with one tool and one leading
  // system marker, these two message boundaries exhaust Claude's four slots.
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (!block || typeof block !== "object") continue;
      const content = block as Record<string, unknown>;
      delete content.cache_control;
      if (content.type === "tool_result") content.content = withoutCacheControl(content.content);
    }
  }
  if (userIndexes.length >= 3) {
    setCacheBreakpoint(messages[userIndexes.at(-2)!]!);
  } else {
    const environment = messages.find((message) => message.role === "system");
    if (environment) setCacheBreakpoint(environment);
  }
  // Tade: never on a system message at the end. Claude Code says a new date there once midnight
  // passes, after everything said, and moves it along with every request: what was written up to
  // it was the beginning of no later request, so each one paid to write its last turn again.
  const final = messages.findLast((message) => message.role !== "system") ?? messages.at(-1);
  if (final) setCacheBreakpoint(final);
}

type ContentBlock = Record<string, unknown>;

function isBlock(value: unknown): value is ContentBlock {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Claude Code's note after an image it downscaled, mapping coordinates to the original. */
function isImageScaleNote(block: unknown): boolean {
  return (
    isBlock(block) &&
    block.type === "text" &&
    typeof block.text === "string" &&
    /^\[Image: original \d+x\d+/u.test(block.text)
  );
}

/**
 * Rebuild native user content from Pi's canonical blocks. Claude Code adds
 * reminders (auto-memory, account context, attachments) to user messages and
 * appends them to tool-result text; none of that is Pi history. Canonical
 * blocks are matched in order to Claude Code's blocks by type, and anything
 * Claude Code added is dropped. Images are the exception: Claude Code may
 * downscale them and add a coordinate note, so its copies are kept.
 */
function alignCanonicalContent(canonical: unknown[], wire: unknown[], where: string): unknown[] {
  const output: unknown[] = [];
  let cursor = 0;
  for (const [at, block] of canonical.entries()) {
    if (!isBlock(block)) throw new Error(`Claude Code request has an invalid canonical block in ${where}`);
    const index = wire.findIndex(
      (candidate, position) =>
        position >= cursor &&
        isBlock(candidate) &&
        candidate.type === block.type &&
        (block.type !== "tool_result" || candidate.tool_use_id === block.tool_use_id),
    );
    if (index < 0) throw new Error(`Claude Code request lost a ${String(block.type)} block in ${where}`);
    const native = wire[index] as ContentBlock;
    cursor = index + 1;

    if (block.type === "image") {
      output.push(withoutCacheControl(native));
      // A tool's own dimension note after its image reads like Claude Code's; it stays for the canonical block it is.
      const next = canonical[at + 1];
      const ownNote = isBlock(next) && next.text === (wire[cursor] as ContentBlock | undefined)?.text;
      if (isImageScaleNote(wire[cursor]) && !ownNote) output.push(withoutCacheControl(wire[cursor++]));
    } else if (block.type === "tool_result" && Array.isArray(block.content) && Array.isArray(native.content)) {
      output.push({ ...structuredClone(block), content: alignCanonicalContent(block.content, native.content, where) });
    } else {
      output.push(structuredClone(block));
    }
  }
  return output;
}

/** Replace every native user message's content with Pi's canonical content for it. */
function restoreCanonicalUserContent(messages: NativeRequestMessage[], frames: NativeFrame[]): void {
  const canonical = frames.filter((frame) => frame.type === "user");
  const native = messages.filter((message) => message.role === "user");
  if (native.length !== canonical.length) {
    throw new Error(
      `Claude Code request has ${native.length} user messages where Pi's history has ${canonical.length}`,
    );
  }
  native.forEach((message, index) => {
    const wire = Array.isArray(message.content)
      ? message.content
      : typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : [];
    // Keep Claude Code's breakpoint on this message even if it marked a dropped block.
    const marker = (wire.findLast((block) => isBlock(block) && block.cache_control) as ContentBlock | undefined)
      ?.cache_control;
    const content = alignCanonicalContent(canonical[index]!.message.content, wire, `user message ${index}`);
    if (marker && content.length) {
      content[content.length - 1] = { ...(content.at(-1) as ContentBlock), cache_control: structuredClone(marker) };
    }
    message.content = content;
  });
}

function injectNativeSystemMessages(
  messages: NativeRequestMessage[],
  injections: NativeSystemInjection[],
): NativeRequestMessage[] {
  const byAssistant = new Map<number, NativeRequestMessage[]>();
  const trailing: NativeRequestMessage[] = [];
  for (const injection of injections) {
    const message = { role: "system", content: structuredClone(injection.content) };
    if (injection.beforeAssistant === null) trailing.push(message);
    else {
      const pending = byAssistant.get(injection.beforeAssistant) ?? [];
      pending.push(message);
      byAssistant.set(injection.beforeAssistant, pending);
    }
  }

  const output: NativeRequestMessage[] = [];
  let assistantOrdinal = 0;
  for (const message of messages) {
    if (message.role === "assistant") {
      output.push(...(byAssistant.get(assistantOrdinal) ?? []));
      byAssistant.delete(assistantOrdinal);
      assistantOrdinal += 1;
    }
    output.push(message);
  }
  if (byAssistant.size > 0) throw new Error("Claude Code request lost an assistant boundary needed by system history");
  output.push(...trailing);
  return output;
}

function normalizeLeadingSystemCache(system: unknown): void {
  if (!Array.isArray(system)) return;
  for (const block of system) {
    if (block && typeof block === "object") delete (block as Record<string, unknown>).cache_control;
  }
  const last = system.at(-1);
  if (last && typeof last === "object") {
    (last as Record<string, unknown>).cache_control = { type: "ephemeral", ttl: "1h" };
  }
}

export function rewriteInitialRequest(
  body: Buffer,
  frames: NativeFrame[],
  initialSystemMessages: unknown[] | undefined,
  nativeSystemInjections?: NativeSystemInjection[],
): Buffer {
  const payload = JSON.parse(body.toString("utf8")) as {
    messages?: NativeRequestMessage[];
    system?: unknown;
  };
  let messages = payload.messages;
  const first = messages?.[0];
  // Replaying a history whose first message starts with "/", Claude Code sends
  // that message as a bare string; restoreCanonicalUserContent rebuilds it.
  if (first?.role !== "user" || (!Array.isArray(first.content) && typeof first.content !== "string")) {
    throw new Error("Claude Code request is missing its initial user message");
  }
  if (messages) restoreCanonicalUserContent(messages, frames);

  // Tade: a history replayed with no snapshot for this model is sent in the order its snapshot will put it in.
  // Claude Code leaves the date at its end; every later request has it at the front, so sending it as it came
  // wrote the whole history to the cache twice.
  if (!initialSystemMessages && messages?.some((message) => message.role === "assistant")) {
    initialSystemMessages = deriveInitialSystemMessages(body);
  }

  if (initialSystemMessages?.length && messages) {
    let systemEnd = 1;
    while (messages[systemEnd]?.role === "system") systemEnd += 1;
    messages.splice(1, systemEnd - 1, ...(structuredClone(initialSystemMessages) as NativeRequestMessage[]));

    const initialText = initialSystemMessages
      .map((message) => contentText((message as NativeRequestMessage).content))
      .join("\n");
    while (messages.at(-1)?.role === "system") {
      const trailingText = contentText(messages.at(-1)?.content);
      if (!trailingText || !initialText.includes(trailingText)) break;
      messages.pop();
    }
  }

  if (nativeSystemInjections) {
    messages = injectNativeSystemMessages(messages!, nativeSystemInjections);
    payload.messages = messages;
  }
  if (initialSystemMessages?.length || nativeSystemInjections) {
    normalizeLeadingSystemCache(payload.system);
    setReplayCacheBreakpoints(messages!);
  }

  return Buffer.from(JSON.stringify(payload));
}

const CLAUDE_PROCESS_MAX_AGE_MS = 5 * 60 * 1_000;
// Tade: raised by a process that holds many agents (`PI_CLAUDE_CODE_WARM`), each of which keeps one warm.
const MAX_CACHED_CLAUDE_PROCESSES = Math.max(2, Number(process.env.PI_CLAUDE_CODE_WARM) || 2);

interface ClaudeLaunchPlan {
  env: Record<string, string>;
  fingerprint: string;
  timeoutMs: number;
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
    .join(",")}}`;
}

function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function frameHistoryHash(frames: NativeFrame[]): string {
  return digest(
    frames.map((frame) => ({
      type: frame.type,
      message: frame.message,
    })),
  );
}

function launchPlan(input: RunClaudeInput): ClaudeLaunchPlan {
  const timeoutMs = input.timeoutMs ?? 180_000;
  const env = processEnvironment(input.env, input.extraBody);
  return {
    env,
    timeoutMs,
    fingerprint: digest({
      command: configuredCommand(env),
      cwd: resolve(input.cwd ?? process.cwd()),
      env,
      extraBody: input.extraBody,
      manifest: input.manifest,
      model: input.model,
      systemPrompt: input.systemPrompt,
      timeoutMs,
      upstreamUrl: input.upstreamUrl ?? "https://api.anthropic.com",
    }),
  };
}

/**
 * Claude Code ended a turn without its full response and without an error of
 * its own: a transient stream ending, worded to match pi-ai's retryable "ended
 * without" pattern. Stderr is detail only. Claude Code also prints warnings
 * there (2.1.319: `[claude-code:unrecognized_model]` once per process), so its
 * presence says nothing about why the turn ended (Ultimate #562356).
 */
export function incompleteResponseError(stderr: string): Error {
  const detail = stderr.trim();
  return new Error(
    `Incomplete Claude Code response: stream ended without assistant, message_stop and one result${detail ? ` (stderr: ${detail.slice(-500)})` : ""}`,
  );
}

class ClaudeProcess {
  busy = false;
  readonly createdAt = Date.now();
  lastUsed = this.createdAt;

  private tipHash?: string;
  private expiryTimer?: NodeJS.Timeout;
  private closed = false;
  private delivered = false;
  private stderr = "";

  readonly fingerprint: string;
  private readonly root: string;
  private readonly child: ChildProcess;
  private readonly relay: TurnRelay;
  private readonly queue: AsyncQueue<NativeOutputEvent>;
  private readonly readTask: Promise<void>;
  private readonly exitOutcome: Promise<{ code?: number; error?: Error }>;
  private readonly timeoutMs: number;

  // Tade: parameter properties written out, so Node can strip this file's types.
  private constructor(
    fingerprint: string,
    root: string,
    child: ChildProcess,
    relay: TurnRelay,
    queue: AsyncQueue<NativeOutputEvent>,
    readTask: Promise<void>,
    exitOutcome: Promise<{ code?: number; error?: Error }>,
    timeoutMs: number,
  ) {
    this.fingerprint = fingerprint;
    this.root = root;
    this.child = child;
    this.relay = relay;
    this.queue = queue;
    this.readTask = readTask;
    this.exitOutcome = exitOutcome;
    this.timeoutMs = timeoutMs;
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => (this.stderr = (this.stderr + chunk).slice(-65_536)));
  }

  static async create(input: RunClaudeInput, plan: ClaudeLaunchPlan): Promise<ClaudeProcess> {
    input.signal?.throwIfAborted();
    const command = await readyClaudeCommand({ ...process.env, ...input.env }, input.signal);

    const root = await mkdtemp(join(tmpdir(), "pi-claude-code-"));
    const toolsPath = join(root, "tools.json");
    const settingsPath = join(root, "settings.json");
    const systemPath = join(root, "system.md");
    const inertMcpPath = fileURLToPath(new URL("./inert-mcp.mjs", import.meta.url));
    let child: ChildProcess | undefined;
    let relay: TurnRelay | undefined;

    try {
      await Promise.all([
        writeFile(toolsPath, JSON.stringify(input.manifest), "utf8"),
        writeFile(settingsPath, JSON.stringify({ env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify(input.extraBody) } }), "utf8"),
        writeFile(systemPath, input.systemPrompt, "utf8"),
      ]);

      relay = new TurnRelay(input.upstreamUrl ?? "https://api.anthropic.com", plan.timeoutMs);
      const env = { ...plan.env, ANTHROPIC_BASE_URL: await relay.start() };
      const mcp = {
        mcpServers: {
          // Standalone Pi is a Bun-compiled binary, so process.execPath is `pi`
          // itself rather than a JS runtime. BUN_BE_BUN makes it run the script
          // as Bun; Node ignores it.
          pi: { command: process.execPath, args: [inertMcpPath, toolsPath], env: { BUN_BE_BUN: "1" } },
        },
      };
      const args = [
        "-p",
        "--model",
        input.model,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools",
        "",
        "--system-prompt-file",
        systemPath,
        "--settings",
        settingsPath,
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--max-turns",
        "1",
        "--permission-mode",
        "dontAsk",
        "--no-session-persistence",
        "--mcp-config",
        JSON.stringify(mcp),
      ];

      child = spawnCommand(command, args, {
        // Claude Code tells the model its process cwd. Keep transport files
        // private while exposing Pi's real working directory to the model.
        cwd: input.cwd ?? process.cwd(),
        env,
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdin?.on("error", () => {});
      const queue = new AsyncQueue<NativeOutputEvent>();
      const reader = createInterface({ input: child.stdout!, crlfDelay: Infinity });
      const readTask = (async () => {
        try {
          for await (const line of reader) {
            if (!line.trim()) continue;
            try {
              queue.push(JSON.parse(line) as NativeOutputEvent);
            } catch (error) {
              throw new Error(`Invalid Claude Code stream-json output: ${line.slice(0, 300)}`, { cause: error });
            }
          }
          queue.end();
        } catch (error) {
          queue.end(error instanceof Error ? error : new Error(String(error)));
        }
      })();
      const exitOutcome = childExit(child).then(
        (code) => ({ code }),
        (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) }),
      );
      return new ClaudeProcess(plan.fingerprint, root, child, relay, queue, readTask, exitOutcome, plan.timeoutMs);
    } catch (error) {
      relay?.abort();
      if (child && child.exitCode === null) killProcessTree(child);
      await relay?.close();
      await rm(root, { recursive: true, force: true });
      throw error;
    }
  }

  isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && !!this.child.stdin?.writable;
  }

  isExpired(now = Date.now()): boolean {
    return now - this.createdAt >= CLAUDE_PROCESS_MAX_AGE_MS;
  }

  canContinue(input: RunClaudeInput): boolean {
    if (!this.tipHash || input.frames.length === 0) return false;
    return frameHistoryHash(input.frames.slice(0, -1)) === this.tipHash;
  }

  clearExpiryTimer(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = undefined;
  }

  /** Mark the worker idle and schedule its close for the end of its lifetime. */
  armExpiryTimer(expire: () => void): void {
    this.clearExpiryTimer();
    this.lastUsed = Date.now();
    const remainingLifetime = CLAUDE_PROCESS_MAX_AGE_MS - (this.lastUsed - this.createdAt);
    this.expiryTimer = setTimeout(expire, Math.max(0, remainingLifetime));
    this.expiryTimer.unref?.();
  }

  commit(input: RunClaudeInput, message: NativeMessage): boolean {
    // Claude Code executes MCP calls internally before emitting its max-turns
    // result. Our inert MCP response is therefore part of its hidden history,
    // while Pi will append the real tool result. That state is not a faithful
    // continuation and must be discarded; the next request replays from Pi.
    if (message.content.some((block) => block.type === "tool_use")) {
      this.tipHash = undefined;
      return false;
    }
    // An answer without visible text (thinking only) makes Claude Code 2.1.322
    // add "[Your previous response had no visible output…]" to the next user
    // message of its hidden history, which Pi's history lacks. Replay from Pi.
    if (!message.content.some((block) => block.type === "text" && block.text.trim())) {
      this.tipHash = undefined;
      return false;
    }
    this.tipHash = frameHistoryHash([
      ...input.frames,
      { type: "assistant", message: { role: "assistant", content: message.content } },
    ]);
    return true;
  }

  /** True once the current turn streamed output or reached the upstream API. */
  get startedOutput(): boolean {
    return this.delivered || this.relay.used;
  }

  async run(input: RunClaudeInput, continuation: boolean): Promise<RunClaudeOutput> {
    if (!this.isAlive()) throw new Error("Claude Code process is no longer available");
    input.signal?.throwIfAborted();

    let sawMessageStop = false;
    this.delivered = false;
    const deliver = (event: AnthropicStreamEvent) => {
      this.delivered = true;
      if (event.type === "message_stop") sawMessageStop = true;
      input.onEvent?.(event);
    };
    let rewriteFailure: string | undefined;
    this.relay.beginTurn(
      deliver,
      (body) => {
        try {
          return rewriteInitialRequest(body, input.frames, input.initialSystemMessages, input.nativeSystemInjections);
        } catch (error) {
          rewriteFailure = error instanceof Error ? error.message : String(error);
          throw error;
        }
      },
      input.betas,
    );

    const abort = () => {
      this.relay.abort();
      this.closeNow();
    };
    input.signal?.addEventListener("abort", abort, { once: true });
    const assistants: NativeMessage[] = [];
    let result: NativeResult | undefined;
    let nativeError: string | undefined;
    let turnUuid: string | undefined;
    let rateLimit: RateLimitInfo | undefined;

    try {
      const frames = continuation ? input.frames.slice(-1) : input.frames;
      for (const frame of frames) {
        const uuid = await writeFrame(this.child, frame);
        if (frame.shouldQuery === false) {
          for (;;) {
            const event = await this.queue.next(input.signal, this.timeoutMs);
            if (!event) throw await this.exitError("Claude Code exited before acknowledging history replay");
            if (event.type === "result") {
              if (event.num_turns !== 0 || event.is_error) {
                throw new Error("Claude Code rejected zero-turn history replay");
              }
              break;
            }
          }
        } else {
          turnUuid = uuid;
        }
      }

      for (;;) {
        const event = await this.queue.next(input.signal, this.timeoutMs);
        if (!event) throw await this.exitError("Claude Code exited before completing its response");
        if (event.type === "assistant") {
          const error = nativeErrorText(event);
          if (error !== undefined) nativeError = error;
          else assistants.push(event.message);
        } else if (event.type === "result") {
          // A late result from an earlier turn may still sit in the queue.
          if (turnUuid && resultIsForAnotherMessage(event, turnUuid)) continue;
          result = event;
          break;
        } else if (event.type === "rate_limit_event") {
          if (event.rate_limit_info && typeof event.rate_limit_info === "object") rateLimit = event.rate_limit_info;
        } else if (event.type === "stream_event" && !this.relay.used) {
          deliver(event.event);
        }
      }
      await this.relay.settled();
      input.signal?.throwIfAborted();
      if (rewriteFailure) throw new Error(`Claude Code request rewrite failed: ${rewriteFailure}`);

      let message: NativeMessage | undefined;
      if (this.relay.used) {
        if (this.relay.status !== 200 || !this.relay.capture.complete || !this.relay.capture.message) {
          let detail = `status ${this.relay.status ?? "unknown"}, capture ${this.relay.capture.complete ? "complete" : "incomplete"}`;
          if (this.relay.failure) detail += `, relay failure ${this.relay.failure}`;
          if (this.relay.denied) detail += `, native retries denied ${this.relay.denied}`;
          const upstreamError = this.relay.errorText();
          if (upstreamError) detail += `, upstream said: ${upstreamError.slice(0, 500)}`;
          // Claude Code's native retries are off, so Pi's retry classifier is the
          // only retry left. Word transient failures so it recognizes them.
          if (this.relay.status === 200 && !this.relay.capture.complete && !upstreamError) {
            // A dropped stream with no upstream error is a transport failure.
            throw new Error(`Claude Code upstream stream ended before message_stop (${detail})`);
          }
          if (this.relay.status === undefined && this.relay.upstreamFailed) {
            // The connection to Anthropic failed before any response status.
            throw new Error(`Claude Code upstream connection lost before a response (${detail})`);
          }
          if (this.relay.status !== undefined && this.relay.status >= 500) {
            // 5xx such as 529 (overloaded) are transient regardless of the body.
            throw new Error(`Claude Code upstream server error (${detail})`);
          }
          throw new Error(`Incomplete Claude Code upstream response (${detail})`);
        }
        message = this.relay.capture.message;
        sawMessageStop = true;
      } else {
        message = assistants.at(-1);
      }

      // Native error assistants are not collected; report their text instead of "Incomplete".
      if (!message && nativeError) throw new Error(`Claude Code API error: ${nativeError}`);
      if (!message || !sawMessageStop || !result) throw incompleteResponseError(this.stderr);

      const nativeFailureHandled = this.relay.denied > 0 || message.stop_reason === "refusal";
      if (nativeError && !nativeFailureHandled) throw new Error(`Claude Code API error: ${nativeError}`);
      const hasTools = message.content.some((block) => block.type === "tool_use");
      const maxTurnsBoundary = hasTools && result.subtype === "error_max_turns";
      if (!maxTurnsBoundary && !nativeFailureHandled && (result.is_error || result.subtype !== "success")) {
        throw new Error(`Claude Code request failed: ${result.subtype ?? "unknown result"}`);
      }

      const usage = message.usage ?? result.usage;
      if (!usage || typeof usage.input_tokens !== "number" || typeof usage.output_tokens !== "number") {
        throw new Error("Claude Code response did not include complete token usage");
      }

      // The response is already charged at this point, but stopping here keeps
      // Pi's agent loop from issuing more requests against usage credits.
      if (rateLimit?.isUsingOverage === true && !usageCreditsAllowed({ ...process.env, ...input.env })) {
        throw usageCreditsChargeError(rateLimit);
      }

      return {
        message,
        result,
        usage,
        exitCode: this.child.exitCode ?? 0,
        relay: {
          upstreamRequests: Number(this.relay.used),
          blockedRequests: this.relay.denied,
          requestId: this.relay.requestId,
        },
        initialSystemMessages:
          input.initialSystemMessages ?? deriveInitialSystemMessages(this.relay.originalRequestBody),
        rateLimit,
      };
    } finally {
      input.signal?.removeEventListener("abort", abort);
      this.relay.finishTurn();
    }
  }

  async close(): Promise<void> {
    this.closeNow();
    await Promise.allSettled([this.readTask, this.exitOutcome, this.relay.close()]);
    await rm(this.root, { recursive: true, force: true });
  }

  private closeNow(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearExpiryTimer();
    this.relay.abort();
    if (this.child.exitCode === null) killProcessTree(this.child);
  }

  private async exitError(fallback: string): Promise<Error> {
    const outcome = await this.exitOutcome;
    if (outcome.error) return outcome.error;
    const detail = this.stderr.trim().slice(-500);
    return new Error(`${fallback} (exit ${outcome.code ?? "unknown"}${detail ? `: ${detail}` : ""})`);
  }
}

interface AcquiredProcess {
  worker: ClaudeProcess;
  retained: boolean;
  continuation: boolean;
  sessionId?: string;
}

const processCache = new Map<string, ClaudeProcess>();
let managerTail: Promise<void> = Promise.resolve();

async function withManagerLock<T>(operation: () => Promise<T> | T): Promise<T> {
  const previous = managerTail;
  let release!: () => void;
  managerTail = new Promise<void>((resolve) => (release = resolve));
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

async function expireProcess(sessionId: string, worker: ClaudeProcess): Promise<void> {
  const expired = await withManagerLock(() => {
    if (processCache.get(sessionId) !== worker || worker.busy || !worker.isExpired()) return false;
    processCache.delete(sessionId);
    return true;
  });
  if (expired) await worker.close();
}

/** Drop a worker from the warm cache (if it is still there) and close it. */
async function discardProcess(acquired: AcquiredProcess): Promise<void> {
  const { sessionId, worker } = acquired;
  if (sessionId && processCache.get(sessionId) === worker) {
    await withManagerLock(() => {
      if (processCache.get(sessionId) === worker) processCache.delete(sessionId);
    });
  }
  await worker.close();
}

async function acquireProcess(input: RunClaudeInput, plan: ClaudeLaunchPlan): Promise<AcquiredProcess> {
  return withManagerLock(async () => {
    const sessionId = input.sessionId;
    const cached = sessionId ? processCache.get(sessionId) : undefined;
    if (cached && !cached.busy) {
      cached.clearExpiryTimer();
      if (
        cached.isAlive() &&
        !cached.isExpired() &&
        cached.fingerprint === plan.fingerprint &&
        cached.canContinue(input)
      ) {
        cached.busy = true;
        return { worker: cached, retained: true, continuation: true, sessionId };
      }
      processCache.delete(sessionId!);
      await cached.close();
    }

    // A concurrent request must not mutate the cached conversation. It gets a
    // one-shot process, as does a request without Pi's stable session ID.
    const retain = !!sessionId && !cached?.busy;
    if (retain) {
      while (processCache.size >= MAX_CACHED_CLAUDE_PROCESSES) {
        const victim = [...processCache.entries()]
          .filter(([, worker]) => !worker.busy)
          .sort((left, right) => left[1].lastUsed - right[1].lastUsed)[0];
        if (!victim) break;
        processCache.delete(victim[0]);
        await victim[1].close();
      }
    }

    const worker = await ClaudeProcess.create(input, plan);
    worker.busy = true;
    const retained = retain && processCache.size < MAX_CACHED_CLAUDE_PROCESSES;
    if (retained) processCache.set(sessionId!, worker);
    return { worker, retained, continuation: false, sessionId };
  });
}

/** Close warm Claude processes for one Pi session, or all sessions. */
export async function closeClaudeProcesses(sessionId?: string): Promise<void> {
  const workers = await withManagerLock(() => {
    if (sessionId) {
      const worker = processCache.get(sessionId);
      processCache.delete(sessionId);
      return worker ? [worker] : [];
    }
    const all = [...processCache.values()];
    processCache.clear();
    return all;
  });
  await Promise.allSettled(workers.map((worker) => worker.close()));
}

/** Test/debug visibility without exposing child processes themselves. */
export function cachedClaudeProcessCount(): number {
  return processCache.size;
}

registerSessionResourceCleanup((sessionId) => {
  void closeClaudeProcesses(sessionId);
});

export async function runClaudeRequest(input: RunClaudeInput): Promise<RunClaudeOutput> {
  input.signal?.throwIfAborted();
  const plan = launchPlan(input);
  const acquired = await acquireProcess(input, plan);
  try {
    const output = await acquired.worker.run(input, acquired.continuation);
    const stable = acquired.worker.commit(input, output.message);
    if (
      stable &&
      acquired.retained &&
      acquired.sessionId &&
      processCache.get(acquired.sessionId) === acquired.worker
    ) {
      acquired.worker.busy = false;
      acquired.worker.armExpiryTimer(() => {
        void expireProcess(acquired.sessionId!, acquired.worker);
      });
    } else {
      await discardProcess(acquired);
    }
    return output;
  } catch (error) {
    await discardProcess(acquired);
    // A warm process can hold stale hidden state. If it failed before streaming
    // or reaching the API, nothing was shown or charged, so replay once on a fresh process.
    if (acquired.continuation && !acquired.worker.startedOutput && !input.signal?.aborted) {
      return runClaudeRequest(input);
    }
    throw error;
  }
}
