import {
  type Config,
  type RouteQuery,
  resolveRoute,
  routeIn,
  TASK_SIZES,
  type TaskSize,
  UnknownRouteError,
} from '@tade/core'

export interface StartSizeChoice {
  size: TaskSize
  model: string
}

/** Use the launch resolver, including the routes that take precedence over size. */
export function startSizes(config: Config, query: RouteQuery, harness?: string): StartSizeChoice[] {
  return TASK_SIZES.map((size) => {
    const route = resolveRoute(config, { ...query, size })
    const { model, provider } = routeIn(route, harness ?? route.harness)
    return {
      size,
      model: model
        ? provider && !model.startsWith(`${provider}/`)
          ? `${provider}/${model}`
          : model
        : `${harness ?? route.harness} default`,
    }
  })
}

export const ROUTE_DEFAULT = 'Route default'

export type ModelPreview = (
  query: RouteQuery,
  harness?: string,
  model?: { id: string; provider?: string },
) => { id: string; provider?: string } | undefined

export function previewLabel(
  preview: ModelPreview,
  query: RouteQuery,
  harness?: string,
  model?: { id: string; provider?: string },
): string {
  try {
    const chosen = preview(query, harness, model)
    if (chosen)
      return chosen.provider && !chosen.id.startsWith(`${chosen.provider}/`)
        ? `${chosen.provider}/${chosen.id}`
        : chosen.id
  } catch (err) {
    // A route that cannot be read is not the default model on another route.
    return err instanceof UnknownRouteError ? 'Route not found' : 'Model could not be resolved'
  }
  return 'Model unknown'
}

export function plannedSizeLabel(size: TaskSize | null): string {
  return size === null ? ROUTE_DEFAULT : sizeLabel(size)
}

export function sizeLabel(size: TaskSize): string {
  return `${size[0]?.toUpperCase()}${size.slice(1)}`
}
