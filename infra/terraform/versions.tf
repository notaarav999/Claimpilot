terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
  # Remote state (S3 + DynamoDB lock) is the right choice for a team; local state is used here so that
  # `terraform init` works with no AWS account. Configure a backend before any real apply.
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project     = "claimpilot"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}
