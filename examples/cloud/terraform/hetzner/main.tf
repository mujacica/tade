# Tade Server on Hetzner Cloud (design §10.3): one VM, the one-line install as
# its cloud-init (`../../cloud-init.yaml`), and a firewall that lets in ssh
# from where you say and nothing else — the server is reached through the
# Cloudflare tunnel it dials out on.
#
#   export HCLOUD_TOKEN=…            # the provider reads it; it is never in a file here
#   terraform init
#   terraform apply -var ssh_public_key="$(cat ~/.ssh/id_ed25519.pub)" -var ssh_from='["203.0.113.7/32"]'
#   $(terraform output -raw setup_link)   # the setup link, once the install is done (a few minutes)
#
# Hetzner Cloud's VMs have no /dev/kvm, so the server's boxes are gVisor's —
# the default, and what the cloud install test before every release proves on
# this same machine size (`scripts/cloud-test`). For more than a box or two at
# once, a larger `server_type`. `terraform destroy` gives the machine back, and
# its home with it: back it up first (`/var/lib/tade-server`, and
# `/etc/tade-server/master.key`, which is kept outside it).

terraform {
  required_version = ">= 1.6"
  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.49"
    }
  }
}

variable "ssh_public_key" {
  description = "Your ssh public key: the only way into the machine, to read the setup link."
  type        = string
}

variable "ssh_from" {
  description = "The addresses ssh may come from, as CIDRs. No default: say where you are."
  type        = list(string)
}

variable "name" {
  type    = string
  default = "tade-server"
}

variable "server_type" {
  description = "cx22 (2 vCPU, 4 GB) is the least the install takes; cx32 or cx42 for several boxes at once."
  type        = string
  default     = "cx22"
}

variable "location" {
  type    = string
  default = "fsn1"
}

resource "hcloud_ssh_key" "owner" {
  name       = "${var.name}-owner"
  public_key = var.ssh_public_key
}

resource "hcloud_firewall" "ssh_only" {
  name = "${var.name}-ssh-only"
  rule {
    direction  = "in"
    protocol   = "tcp"
    port       = "22"
    source_ips = var.ssh_from
  }
}

resource "hcloud_server" "tade" {
  name         = var.name
  image        = "ubuntu-24.04"
  server_type  = var.server_type
  location     = var.location
  ssh_keys     = [hcloud_ssh_key.owner.id]
  firewall_ids = [hcloud_firewall.ssh_only.id]
  user_data    = file("${path.module}/../../cloud-init.yaml")
  labels       = { tade = "server" }
}

output "address" {
  value = hcloud_server.tade.ipv4_address
}

output "setup_link" {
  description = "The command that prints the setup link, once the install has written it."
  value       = "ssh root@${hcloud_server.tade.ipv4_address} cat /var/lib/tade-server/setup-url"
}

output "install_log" {
  value = "ssh root@${hcloud_server.tade.ipv4_address} cat /var/log/tade-install.log /var/log/tade-install.status"
}
