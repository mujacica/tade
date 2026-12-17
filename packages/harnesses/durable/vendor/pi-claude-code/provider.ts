// @ts-nocheck
import { createProvider, type AuthCheck, type AuthContext, type ProviderEnv } from "@earendil-works/pi-ai";
import { discoverClaudeModels, getClaudeStatus, LOGIN_HINT, POWERSHELL_ENV } from "./claude-cli.ts";
import { API_ID, CLAUDE_CODE_MODELS, modelFromDiscovery, PROVIDER_ID } from "./model-catalog.ts";
import { streamClaudeCode } from "./stream.ts";

const PROVIDER_ENV_NAMES = [
  "PI_CLAUDE_CODE_COMMAND",
  "PI_CLAUDE_CODE_CONFIG_DIR",
  "CLAUDE_CONFIG_DIR",
  POWERSHELL_ENV,
] as const;

async function providerEnvironment(
  ctx: AuthContext,
  fixed?: Readonly<Record<string, string>>,
): Promise<ProviderEnv | undefined> {
  const env: ProviderEnv = { ...fixed };
  await Promise.all(
    PROVIDER_ENV_NAMES.map(async (name) => {
      const value = fixed?.[name] ?? (await ctx.env(name));
      if (value !== undefined) env[name] = value;
    }),
  );
  return Object.keys(env).length ? env : undefined;
}

// Pi resolves provider-scoped settings (such as PI_CLAUDE_CODE_COMMAND) only
// through auth hooks. Remember the latest values so model discovery and the
// status command look at the same Claude Code installation as requests do.
let lastProviderEnv: ProviderEnv | undefined;
/** The last confirmed login per provider environment, kept while a status probe gives no answer. */
const knownChecks = new Map<string, AuthCheck>();

/** The environment used to locate and configure Claude Code. */
export function claudeCodeEnv(): Record<string, string | undefined> {
  return { ...process.env, ...lastProviderEnv };
}

/**
 * Tade: the environment one provider's checks run under. With `fixed`, the process's and that
 * agent's own — never `lastProviderEnv`, which is whichever agent asked last, and would put one
 * agent's account folder under another's check.
 */
function ownEnv(fixed: Readonly<Record<string, string>> | undefined, more?: ProviderEnv) {
  return fixed ? { ...process.env, ...fixed, ...more } : { ...claudeCodeEnv(), ...more };
}

/**
 * Tade: `fixed` is one agent's own environment for Claude Code — its account folder
 * (`CLAUDE_CONFIG_DIR`), the folder it works in (`PI_CLAUDE_CODE_CWD`) — laid over the process's,
 * so one process holds agents on different accounts. Absent, the process's own, as upstream.
 */
export function createClaudeCodeProvider(fixed?: Readonly<Record<string, string>>) {
  let discoveredIds: Set<string> | undefined;
  const externalOAuthMarker = () => ({
    type: "oauth" as const,
    access: "claude-code-external",
    refresh: "claude-code-external",
    expires: Date.now() + 365 * 24 * 60 * 60 * 1_000,
  });
  return createProvider({
    id: PROVIDER_ID,
    name: "Claude Code Subscription (Experimental)",
    baseUrl: "process://claude-code",
    auth: {
      apiKey: {
        name: "Claude Code login",
        // Report the external Claude Code subscription as OAuth-shaped auth so
        // Pi can label list-price accounting as "(sub)". Requests still resolve
        // through this ambient method; credentials remain owned by Claude Code.
        async check({ ctx, signal }) {
          const providerEnv = await providerEnvironment(ctx, fixed);
          lastProviderEnv = providerEnv;
          const key = JSON.stringify(providerEnv ?? {});
          const status = await getClaudeStatus(ownEnv(fixed, providerEnv), signal);
          // A status Claude Code did not give (a timeout or a crash under load) is no logout: a login it confirmed
          // before stands, so its models never vanish for one failed probe; without one the check fails as unknown.
          if (status.diagnostic) {
            const known = knownChecks.get(key);
            if (known) return known;
            throw new Error(status.detail);
          }
          // Only report the provider as configured when Claude Code is
          // installed and logged in, so Pi hides its models otherwise.
          const check: AuthCheck | undefined =
            !status.available || !status.loggedIn
              ? undefined
              : {
                  type: status.subscription ? "oauth" : "api_key",
                  source: status.subscription ? `Claude Code ${status.plan ?? "subscription"}` : "Claude Code CLI",
                };
          if (check) knownChecks.set(key, check);
          else knownChecks.delete(key);
          return check;
        },
        async resolve({ ctx, signal }) {
          signal.throwIfAborted();
          const providerEnv = await providerEnvironment(ctx, fixed);
          lastProviderEnv = providerEnv;
          return {
            auth: { apiKey: "external-process" },
            env: providerEnv,
            source: "Claude Code CLI",
          };
        },
      },
      // Metadata marker for Pi's subscription-aware UI. This is deliberately
      // not the request auth path and never imports Claude Code credentials.
      // Login and logout are handled by the Claude Code CLI itself.
      oauth: {
        name: "Claude Code subscription (managed by Claude Code)",
        isSubscription: true,
        async login() {
          throw new Error(
            "Claude Code manages its own login. Run `claude auth login` in a terminal instead; " +
              "this provider uses it automatically.",
          );
        },
        async refresh(_credential, signal) {
          const status = await getClaudeStatus(ownEnv(fixed), signal);
          if (!status.subscription) throw new Error(status.detail ?? LOGIN_HINT);
          return externalOAuthMarker();
        },
        async toAuth() {
          return { apiKey: "external-process" };
        },
      },
    },
    models: CLAUDE_CODE_MODELS,
    async fetchModels({ signal }) {
      const models = (await discoverClaudeModels(ownEnv(fixed), signal)).map(modelFromDiscovery);
      discoveredIds = new Set(models.map((model) => model.id));
      return models;
    },
    filterModels(models) {
      const ids = discoveredIds;
      return ids ? models.filter((model) => ids.has(model.id)) : models;
    },
    api: {
      stream: streamClaudeCode,
      streamSimple: streamClaudeCode,
    },
  });
}

export { API_ID, PROVIDER_ID };
