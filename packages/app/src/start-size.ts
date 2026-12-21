import type { TaskSize } from '@tade/core/pure'
import type { RouteQuery } from '@tade/core/routes'

export interface StartSizeChoice {
  size: TaskSize
  model: string
}

export const ROUTE_DEFAULT = 'Route default'

export type ModelPreview = (
  query: RouteQuery,
  harness?: string,
  model?: { id: string; provider?: string },
) => { id: string; provider?: string } | undefined

export function plannedSizeLabel(size: TaskSize | null): string {
  return size === null ? ROUTE_DEFAULT : sizeLabel(size)
}

export function sizeLabel(size: TaskSize): string {
  return `${size[0]?.toUpperCase()}${size.slice(1)}`
}
