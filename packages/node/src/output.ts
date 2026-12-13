import { RUN_OUTPUT_BYTES, RUN_OUTPUT_MOST } from '@tade/protocol/node'

/**
 * What a line printed, as its answer carries it (`run`): standard output and
 * then standard error — a box's `exec` keeps them apart, so how they were
 * interleaved is lost — cut from the front to its end, which is where a
 * failure is said, until it fits a frame once written as JSON.
 */
export function ranOutput(stdout: string, stderr: string): { output: string; cut: number } {
  const whole =
    stderr === '' ? stdout : stdout === '' ? stderr : `${stdout.replace(/\n?$/, '\n')}${stderr}`
  let output = whole.length > RUN_OUTPUT_MOST ? whole.slice(-RUN_OUTPUT_MOST) : whole
  while (Buffer.byteLength(JSON.stringify(output)) > RUN_OUTPUT_BYTES) {
    output = output.slice(Math.ceil(output.length / 8))
  }
  return { output, cut: whole.length - output.length }
}
