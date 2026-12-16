output "api_url" {
  description = "Where the API answers (HTTP unless certificate_arn is set)."
  value       = "${var.certificate_arn == "" ? "http" : "https"}://${aws_lb.main.dns_name}"
}

output "ecr_repository_url" {
  description = "Push the image here before the first apply: docker tag claimpilot:local <url>:<tag> && docker push <url>:<tag>"
  value       = aws_ecr_repository.app.repository_url
}

output "documents_bucket" {
  value = aws_s3_bucket.documents.bucket
}

output "secrets_to_populate" {
  description = "Set a value in each of these before starting the service."
  value = {
    data_key       = aws_secretsmanager_secret.data_key.name
    party_hmac_key = aws_secretsmanager_secret.party_hmac_key.name
  }
}
