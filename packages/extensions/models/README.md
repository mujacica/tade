# Model Advisor

**Settings › Models** shows up to three OpenRouter alternatives for small, medium and large coding tasks, the orchestrator, and the default worker route’s fallback. Use a suggestion with its button (or `1`, `2` or `3` on that Settings row). The orchestrator can read the same rankings with `models_suggest`; it cannot use that tool to change a setting. A press writes the ordinary model setting. An orchestrator changing it on your behalf still needs your own words naming the setting, and the provider where it moves.

The advisor reads OpenRouter’s public `/api/v1/models` without a key or sending your routing. It refreshes a shared snapshot at most daily when used, and keeps the last good one under `~/.tade/cache/models/` for offline browsing. Using a recommended model still requires OpenRouter access. Worker comparisons show the global coding route; project and source overrides can still win. An unset or unrecognized model has no comparable baseline. The fallback comparison is for the default **worker** fallback (not a second orchestrator); the advisor does not change when fallbacks run.

## How it ranks

- It requires interactive chat, tools and image input. It checks the configured reasoning effort if one is set (other than `off`); with no explicit effort, large, orchestrator and fallback candidates must advertise reasoning. It omits suffixed listings such as batch and free variants rather than treating variants of a benchmarked model as separate recommendations.
- The **index** is Artificial Analysis’s coding-agent index, except for orchestration: `(coding + 2 × intelligence) / 3`. Both must be present for that blend. These are benchmark signals, not measurements of success in Tade.
- One illustrative task unit is **6k fresh input, 4k cache-write, 490k cache-read and 5k output tokens including reasoning**. The units are 1 / 4 / 20 / 8 / 8 respectively, at OpenRouter’s base per-token rates. A missing cache rate is priced as regular input. The estimate does not include long-context price tiers, tool fees or subscription limits. A native-provider model’s comparison is its **OpenRouter list equivalent**, not what you pay today.
- The score is `index − weight × log₂(1 + USD/task)`, with price weights **40 / 10 / 1.5 / 2 / 4** respectively. Higher scores rank first; ties go to higher index, then lower cost, then model ID. The current model is the baseline, not one of its own alternatives.

## Watch for upgrades

In **Extensions › Model Advisor**, turn on **Better model** (`models.better-model`) for any open project. It is off by default and looks once a day while Tade is running. The comparison is machine-wide, so you only need it on one project. For each watched slot with a comparable current model, it offers the highest-ranked clear improvement: at least **3** more index points at no higher API cost, or no lower index at **under half** the estimated cost. An offline snapshot cannot raise a new offer. Unchanged comparisons are not put back in the Inbox after you answer them. **Switch via OpenRouter** is a person’s press through Settings; **Not now** keeps the current model.

These optional settings live in `config.yaml`:

```yaml
extensions:
  models:
    index_gain: 3
    cost_ratio: 0.5
    places: [small, medium, large, orchestrator, fallback]
```
