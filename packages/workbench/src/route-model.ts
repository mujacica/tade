import { providerInDoubt, type ResolvedRoute, routeIn, startingModel } from '@tade/core'
import { modelsOffered, type WorkerAdapter, type WorkerModel } from '@tade/harnesses-core'

// The model one resolved route hands a harness, for a start now and for the
// model queued work keeps when it is made. Keeping the calculation in one
// place is what makes those two answers the same.

/**
 * A provider kept beside a model spelled as another provider's is read with
 * what the harness offers (`startingModel`), because handed both pi makes up
 * a model under the provider's name and the agent starts on nothing that
 * exists. Asked only of a harness that routes (`provider` is null): one that
 * reaches its models through its own provider never reads the route's.
 *
 * A disagreement is said once per route and harness, through `warn`, with its
 * key kept in `seen` by the caller.
 */
export async function modelOnRoute(
  resolved: ResolvedRoute,
  harness: string,
  adapter: WorkerAdapter,
  seen: Set<string>,
  warn: (message: string) => Promise<void>,
): Promise<WorkerModel | undefined> {
  const route = routeIn(resolved, harness)
  const offered =
    adapter.provider === null && providerInDoubt(route) ? (await modelsOffered(adapter)).models : []
  const { model, disagrees } = startingModel(route, offered)
  // The route was chosen for the machine's work, on accounts that have its model.
  if (adapter.ownModelsOnly && model && adapter.carriedElsewhere?.(model)) return undefined
  if (disagrees && model) {
    const at = `workers.routes.${resolved.name}${harness === resolved.harness ? '' : `.harnesses.${harness}`}`
    const key = `${at}=${route.provider}/${route.model}`
    if (!seen.has(key)) {
      seen.add(key)
      await warn(
        `config.yaml: ${at}.provider is ${route.provider}, and its model ${model.id} is another provider's, so new agents start on ${model.id} rather than on a model ${route.provider} does not have. Choosing the model again in Settings › Models puts the two right.`,
      )
    }
  }
  return model
}
