# Application secrets whose VALUES are set out of band (see README.md), so they never enter Terraform state:
#   aws secretsmanager put-secret-value --secret-id <name> --secret-string "$(openssl rand -base64 32)"
resource "aws_secretsmanager_secret" "data_key" {
  name_prefix = "${local.name}/data-key-"
  description = "AES-256 key (base64, 32 bytes) for field-level encryption. Losing it makes that data unreadable."
}

resource "aws_secretsmanager_secret" "party_hmac_key" {
  name_prefix = "${local.name}/party-hmac-key-"
  description = "HMAC key for fraud-graph party identifiers."
}

resource "aws_secretsmanager_secret" "redis_password" {
  count       = var.enable_redis ? 1 : 0
  name_prefix = "${local.name}/redis-password-"
}

resource "aws_secretsmanager_secret_version" "redis_password" {
  count         = var.enable_redis ? 1 : 0
  secret_id     = aws_secretsmanager_secret.redis_password[0].id
  secret_string = random_password.redis[0].result
}

data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Execution role: what ECS itself needs to start the task (pull the image, write logs, read the injected secrets).
resource "aws_iam_role" "execution" {
  name_prefix        = "${local.name}-exec-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  statement {
    actions = ["secretsmanager:GetSecretValue"]
    resources = concat(
      [
        aws_secretsmanager_secret.data_key.arn,
        aws_secretsmanager_secret.party_hmac_key.arn,
        aws_db_instance.main.master_user_secret[0].secret_arn,
      ],
      var.enable_redis ? [aws_secretsmanager_secret.redis_password[0].arn] : []
    )
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets.json
}

# Task role: what the running application may do. Nothing but its own bucket.
resource "aws_iam_role" "task" {
  name_prefix        = "${local.name}-task-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

data "aws_iam_policy_document" "task" {
  statement {
    sid       = "ClaimDocuments"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"]
    resources = ["${aws_s3_bucket.documents.arn}/*"]
  }
  statement {
    sid       = "ListClaimDocuments"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.documents.arn]
  }
}

resource "aws_iam_role_policy" "task" {
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task.json
}
