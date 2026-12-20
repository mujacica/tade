import {
  type Config,
  type RouteQuery,
  resolveRoute,
  routeIn,
  TASK_SIZES,
  type TaskSize,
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

export function sizeLabel(size: TaskSize): string {
  return `${size[0]?.toUpperCase()}${size.slice(1)}`
}
