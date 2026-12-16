variable "region" {
  description = "AWS region."
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  description = "Environment name; used in resource names and tags."
  type        = string
  default     = "demo"
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "image_tag" {
  description = "Tag of the claimpilot image in the ECR repository (push it before applying; ECR tags are immutable)."
  type        = string
  default     = "latest-set-me"
}

variable "app_cpu" {
  type    = number
  default = 512
}

variable "app_memory" {
  type    = number
  default = 1024
}

variable "app_count" {
  description = "Number of API tasks. With more than one, the rate limiter needs Redis (enable_redis) to share its budget."
  type        = number
  default     = 1
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_multi_az" {
  description = "Standby replica in a second AZ. Roughly doubles the database cost; turn on for production."
  type        = bool
  default     = false
}

variable "enable_redis" {
  description = "Create an ElastiCache Redis node. Off by default (cost); the app degrades to the database without it."
  type        = bool
  default     = false
}

variable "kafka_bootstrap_servers" {
  description = <<-EOT
    Bootstrap servers of the Kafka cluster the app publishes to. Not provisioned here on purpose: a managed cluster
    (Amazon MSK) is the largest cost line and is a decision to make with a budget, not a default. Leave empty only
    when the app's Kafka properties are supplied some other way.
  EOT
  type        = string
  default     = ""
}

variable "oidc_issuer_uri" {
  description = "Issuer of the identity provider whose JWTs the API accepts (for example a Cognito user pool)."
  type        = string
  default     = ""
}

variable "oidc_audience" {
  description = "Expected `aud` of those tokens; leave empty to skip the audience check."
  type        = string
  default     = ""
}

variable "cors_origins" {
  description = "Browser origins allowed to call the API (the frontend's URL)."
  type        = list(string)
  default     = []
}

variable "alb_ingress_cidrs" {
  description = "Who may reach the load balancer. Open to the world by default because it is a public API; narrow it for a private demo."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "certificate_arn" {
  description = "ACM certificate for HTTPS. When empty the listener is plain HTTP, which is only acceptable for a throwaway demo."
  type        = string
  default     = ""
}
