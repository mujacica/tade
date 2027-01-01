declare module '*/src/walls.js' {
  export const WALLS: string
  export function answered(
    job: { kind: string; file: string; folder: string; assets: string; look: unknown },
    path: string,
  ): Promise<{
    body: string | Uint8Array
    contentType: string
    headers?: Record<string, string>
  } | null>
}
