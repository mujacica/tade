import { type CloudVm, LABEL, type Machine, type MachineSpec, type VmCapabilities } from './vm.ts'

// Hetzner Cloud, over its REST API (https://docs.hetzner.cloud): the cheapest
// place with a VM by the hour and no `/dev/kvm`, which is exactly the machine
// design §10.3 says most people will install on — so gVisor is what it proves.
//
// The token is read from `HCLOUD_TOKEN` when a call is made and goes in one
// header; it is never in a file, an argument, an error or a line printed.
//
// The ssh key is registered for the run and deleted with the machine: a
// server made with no key gets a root password Hetzner emails to the account,
// which is a credential nobody asked for.

const API = 'https://api.hetzner.cloud/v1'

type Fetch = typeof fetch

export interface HetznerOptions {
  token: string | undefined
  fetch?: Fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

interface Server {
  id: number
  name: string
  status: string
  created: string
  public_net?: { ipv4?: { ip?: string } | null }
  labels?: Record<string, string>
}

export class Hetzner implements CloudVm {
  readonly name = 'hetzner'
  readonly capabilities: VmCapabilities = {
    serial: false,
    why: {
      serial:
        'its console is a VNC session over a websocket, not text: the install log is read over ssh instead',
    },
  }
  private readonly token: string | undefined
  private readonly fetch: Fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  /** The ssh key made for each machine, by the machine's id. */
  private readonly keys = new Map<string, number>()

  constructor(opts: HetznerOptions) {
    this.token = opts.token
    this.fetch = opts.fetch ?? fetch
    this.sleep = opts.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)))
    this.now = opts.now ?? Date.now
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    if (!this.token)
      throw new Error('HCLOUD_TOKEN is not set: a Hetzner Cloud API token, read+write')
    const response = await this.fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await response.text()
    if (!response.ok) {
      let said = text.slice(0, 300)
      try {
        const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } }
        if (parsed.error?.message) said = `${parsed.error.code ?? ''}: ${parsed.error.message}`
      } catch (cause) {
        if (!(cause instanceof SyntaxError)) throw cause
      }
      throw new Error(`Hetzner ${method} ${path} answered ${response.status} ${said}`)
    }
    return text === '' ? null : JSON.parse(text)
  }

  private machineOf(server: Server): Machine | null {
    const address = server.public_net?.ipv4?.ip
    if (!address) return null
    return { id: String(server.id), name: server.name, address, made: Date.parse(server.created) }
  }

  async create(spec: MachineSpec, within: number): Promise<Machine> {
    const deadline = this.now() + within
    const key = (await this.call('POST', '/ssh_keys', {
      name: spec.name,
      public_key: spec.sshKey,
      labels: { [LABEL]: '1' },
    })) as { ssh_key: { id: number } }
    let made: Server
    try {
      made = (
        (await this.call('POST', '/servers', {
          name: spec.name,
          server_type: spec.size,
          image: spec.image,
          location: spec.region,
          ssh_keys: [key.ssh_key.id],
          user_data: spec.userData,
          labels: { [LABEL]: '1' },
          start_after_create: true,
        })) as { server: Server }
      ).server
    } catch (cause) {
      await this.call('DELETE', `/ssh_keys/${key.ssh_key.id}`)
      throw cause
    }
    this.keys.set(String(made.id), key.ssh_key.id)
    const lent: Machine = {
      id: String(made.id),
      name: made.name,
      address: made.public_net?.ipv4?.ip ?? '',
      made: Date.parse(made.created),
    }
    try {
      for (;;) {
        const now = ((await this.call('GET', `/servers/${made.id}`)) as { server: Server }).server
        const machine = this.machineOf(now)
        if (now.status === 'running' && machine) return machine
        if (this.now() >= deadline)
          throw new Error(
            `${spec.name} was still ${now.status} after ${Math.round(within / 1000)} s`,
          )
        await this.sleep(3000)
      }
    } catch (cause) {
      await this.destroy(lent)
      throw cause
    }
  }

  async destroy(machine: Machine): Promise<void> {
    try {
      await this.call('DELETE', `/servers/${machine.id}`)
    } catch (cause) {
      // Gone already is given back; anything else is said by the caller.
      if (!/answered 404/.test((cause as Error).message)) throw cause
    }
    const key = this.keys.get(machine.id)
    if (key !== undefined) {
      await this.call('DELETE', `/ssh_keys/${key}`)
      this.keys.delete(machine.id)
    } else {
      // A machine from an earlier run: its key was named after it.
      const keys = (await this.call(
        'GET',
        `/ssh_keys?name=${encodeURIComponent(machine.name)}`,
      )) as { ssh_keys: { id: number }[] }
      for (const one of keys.ssh_keys) await this.call('DELETE', `/ssh_keys/${one.id}`)
    }
  }

  async lent(): Promise<Machine[]> {
    const listed = (await this.call(
      'GET',
      `/servers?label_selector=${encodeURIComponent(LABEL)}&per_page=50`,
    )) as { servers: Server[] }
    return listed.servers.map(
      (server) =>
        this.machineOf(server) ?? {
          id: String(server.id),
          name: server.name,
          address: '',
          made: Date.parse(server.created),
        },
    )
  }
}
