# Tade Server on AWS EC2 (design §10.3): one instance, the one-line install as
# its cloud-init (`../../cloud-init.yaml`), and a security group that lets in
# ssh from where you say and nothing else — the server is reached through the
# Cloudflare tunnel it dials out on.
#
#   export AWS_PROFILE=…             # the provider's own credentials; none is in a file here
#   terraform init
#   terraform apply -var ssh_public_key="$(cat ~/.ssh/id_ed25519.pub)" -var ssh_from='["203.0.113.7/32"]'
#   $(terraform output -raw setup_link)   # the setup link, once the install is done (a few minutes)
#
# An ordinary instance has no /dev/kvm, so the server's boxes are gVisor's; a
# `*.metal` type has it, for Firecracker. The instance metadata service asks
# for a token (IMDSv2) — and a box's egress proxy refuses the metadata address
# whatever this says. `terraform destroy` gives the machine back, and its
# home with it: back it up first (`/var/lib/tade-server`, and
# `/etc/tade-server/master.key`, which is kept outside it).
#
# Unproven here: no release test borrows an EC2 instance (the cloud install
# test borrows Hetzner's), so this is the same cloud-init on a machine of the
# same kind, not a run anybody watched.

terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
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

variable "region" {
  type    = string
  default = "eu-central-1"
}

variable "instance_type" {
  description = "t3.large (2 vCPU, 8 GiB); the install takes 4 GiB at least."
  type        = string
  default     = "t3.large"
}

provider "aws" {
  region = var.region
}

# Canonical's own Ubuntu 24.04 image, the newest.
data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"]
  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }
}

resource "aws_key_pair" "owner" {
  key_name   = "${var.name}-owner"
  public_key = var.ssh_public_key
}

resource "aws_security_group" "ssh_only" {
  name        = "${var.name}-ssh-only"
  description = "ssh in from the owner; everything out, which the tunnel and the boxes' proxy need"
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = var.ssh_from
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "tade" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  key_name               = aws_key_pair.owner.key_name
  vpc_security_group_ids = [aws_security_group.ssh_only.id]
  user_data              = file("${path.module}/../../cloud-init.yaml")
  metadata_options {
    http_tokens = "required"
  }
  root_block_device {
    volume_size = 40
    volume_type = "gp3"
    encrypted   = true
  }
  tags = { Name = var.name, tade = "server" }
}

output "address" {
  value = aws_instance.tade.public_ip
}

output "setup_link" {
  description = "The command that prints the setup link, once the install has written it."
  value       = "ssh ubuntu@${aws_instance.tade.public_ip} sudo cat /var/lib/tade-server/setup-url"
}

output "install_log" {
  value = "ssh ubuntu@${aws_instance.tade.public_ip} sudo cat /var/log/tade-install.log /var/log/tade-install.status"
}
