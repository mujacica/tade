// The away view's open panels, per paired device.
//
// A plain screen is read again after a press and while its facts move. Those
// reads are not new opens. The listener keeps the last page each device read
// and tells the window only when that page changes, so a refresh cannot turn
// into a journal line per beat. The map is bounded: a device list is finite,
// but a long-lived listener should not grow one entry per device that ever
// paired.

const MOST_DEVICES = 256

export class PanelOpens {
  private readonly current = new Map<string, string>()

  /** Whether this read opened a different page (or Settings section) for this device. */
  opened(device: string, panel: string, category = ''): boolean {
    const current = JSON.stringify([panel, category])
    if (this.current.get(device) === current) return false
    // Reinsert so the oldest entry is the one evicted, not the device that
    // happened to pair first.
    this.current.delete(device)
    this.current.set(device, current)
    if (this.current.size > MOST_DEVICES) {
      const oldest = this.current.keys().next().value
      if (oldest !== undefined) this.current.delete(oldest)
    }
    return true
  }
}
