import { describe, expect, it } from 'vitest'
import { type CloudVm, LABEL, type MachineSpec } from './vm.ts'

// What every cloud the install test borrows from must do (R4): lend a machine
// with an address, list it under the label while it is lent, give it back so
// it is no longer listed, and take a second give-back calmly.

export function spec(name = 'tade-cloud-test-conformance'): MachineSpec {
  return {
    name,
    userData: '#cloud-config\n',
    sshKey: 'ssh-ed25519 AAAA tade-cloud-test',
    image: 'any',
    size: 'any',
    region: 'any',
  }
}

export function cloudVmConformance(name: string, make: () => CloudVm): void {
  describe(`${name}: a CloudVm`, () => {
    it('declares what it cannot do, with why', () => {
      const vm = make()
      expect(vm.name).toBe(name)
      if (!vm.capabilities.serial) expect(vm.capabilities.why.serial).toMatch(/\w/)
      expect(typeof vm.serial === 'function').toBe(vm.capabilities.serial)
    })

    it('lends a running machine with an address, lists it, and takes it back', async () => {
      const vm = make()
      const machine = await vm.create(spec(), 60_000)
      expect(machine.address).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
      expect(machine.name).toBe('tade-cloud-test-conformance')
      expect((await vm.lent()).map((one) => one.id)).toContain(machine.id)
      await vm.destroy(machine)
      expect((await vm.lent()).map((one) => one.id)).not.toContain(machine.id)
      await vm.destroy(machine)
    })

    it('labels what it lends, so a later run can find it', () => {
      expect(LABEL).toBe('tade-cloud-test')
    })
  })
}
