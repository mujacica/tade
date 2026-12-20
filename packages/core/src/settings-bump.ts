import { BUMP_SETTINGS, type BumpConfig } from './bump-config.ts'
import type { Setting, SettingGroup } from './settings.ts'

export function bumpGroup(config: BumpConfig): SettingGroup {
  const row = (key: keyof BumpConfig, title: string, section?: string, unit?: string): Setting => {
    const spec = BUMP_SETTINGS[key]
    return {
      path: `workers.bump.${key}`,
      title,
      means: spec[1],
      saidAs: [`task size bump ${title.toLowerCase()}`],
      value: String(config[key]),
      fallback: String(spec[0]),
      type:
        spec.length === 2
          ? { kind: 'flag' }
          : { kind: 'number', from: spec[2], ...(unit ? { unit } : {}) },
      live: true,
      ...(section ? { section } : {}),
    }
  }
  return {
    id: 'task-bumps',
    title: 'Task size bumps',
    about:
      'Move eligible agents up one configured task size, once per task. Jev circles asks for a decision, not an automatic move.',
    settings: [
      row('enabled', 'Automatic bumps'),
      row('repeated_failure', 'Repeated failure', 'Repeated failure'),
      row('repeats', 'Failures to match', 'Repeated failure'),
      row('window_minutes', 'Shared evidence window', 'Repeated failure', 'min'),
      row('failed_correction', 'Failed correction', 'Failed correction'),
      row('same_check', 'Same check failing', 'Same check failing'),
      row('check_failures', 'Check failures in a row', 'Same check failing'),
      row('jev_circles', 'Jev circles', 'Jev circles'),
      row('jev_confirmed', 'Confirmed Jev finding', 'Confirmed Jev finding'),
      row('no_progress', 'No progress', 'No progress'),
      row('still_turns', 'Turns without progress', 'No progress'),
      row('over_time', 'Over time', 'Over time'),
      row('median_multiple', 'Median multiplier', 'Over time', '×'),
      row('median_samples', 'Minimum sample size', 'Over time', 'tasks'),
      row('median_min_minutes', 'Minimum active time', 'Over time', 'min'),
    ],
  }
}
