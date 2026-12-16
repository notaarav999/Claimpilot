resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/${local.name}"
  retention_in_days = 30
}

resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  app_env = concat(
    [
      { name = "CLAIMPILOT_PORT", value = "8080" },
      { name = "CLAIMPILOT_MANAGEMENT_PORT", value = "8081" },
      { name = "CLAIMPILOT_DB_URL", value = "jdbc:postgresql://${aws_db_instance.main.address}:5432/claimpilot" },
      { name = "CLAIMPILOT_DB_USER", value = "claimpilot" },
      { name = "CLAIMPILOT_KAFKA", value = var.kafka_bootstrap_servers },
      { name = "CLAIMPILOT_S3_BUCKET", value = aws_s3_bucket.documents.bucket },
      { name = "CLAIMPILOT_S3_REGION", value = var.region },
      { name = "CLAIMPILOT_ISSUER", value = var.oidc_issuer_uri },
      { name = "CLAIMPILOT_AUDIENCE", value = var.oidc_audience },
      { name = "CLAIMPILOT_CORS_ORIGINS", value = join(",", var.cors_origins) },
      { name = "CLAIMPILOT_REDIS_ENABLED", value = tostring(var.enable_redis) },
      { name = "JAVA_TOOL_OPTIONS", value = "-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError" },
    ],
    var.enable_redis ? [
      { name = "CLAIMPILOT_REDIS_HOST", value = aws_elasticache_replication_group.redis[0].primary_endpoint_address },
      { name = "SPRING_DATA_REDIS_SSL_ENABLED", value = "true" },
    ] : []
  )

  app_secrets = concat(
    [
      { name = "CLAIMPILOT_DB_PASSWORD", valueFrom = "${aws_db_instance.main.master_user_secret[0].secret_arn}:password::" },
      { name = "CLAIMPILOT_DATA_KEY", valueFrom = aws_secretsmanager_secret.data_key.arn },
      { name = "CLAIMPILOT_PARTY_HMAC_KEY", valueFrom = aws_secretsmanager_secret.party_hmac_key.arn },
    ],
    var.enable_redis ? [{ name = "CLAIMPILOT_REDIS_PASSWORD", valueFrom = aws_secretsmanager_secret.redis_password[0].arn }] : []
  )
}

resource "aws_ecs_task_definition" "app" {
  family                   = local.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.app_cpu
  memory                   = var.app_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "app"
    image     = "${aws_ecr_repository.app.repository_url}:${var.image_tag}"
    essential = true
    portMappings = [
      { containerPort = 8080, protocol = "tcp" },
      { containerPort = 8081, protocol = "tcp" },
    ]
    environment = local.app_env
    secrets     = local.app_secrets
    # Same check the Dockerfile uses: readiness on the management port.
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://localhost:8081/actuator/health/readiness | grep -q UP || exit 1"]
      interval    = 10
      timeout     = 3
      retries     = 6
      startPeriod = 90
    }
    # SIGTERM then 45s before SIGKILL, matching Spring's 30s graceful-shutdown phase.
    stopTimeout            = 45
    readonlyRootFilesystem = false
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "app"
      }
    }
  }])
}

resource "aws_lb" "main" {
  name_prefix                = "cp-"
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.alb.id]
  subnets                    = aws_subnet.public[*].id
  drop_invalid_header_fields = true
  idle_timeout               = 60
}

resource "aws_lb_target_group" "app" {
  name_prefix          = "cp-"
  port                 = 8080
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.main.id
  deregistration_delay = 30

  health_check {
    port                = "8081"
    path                = "/actuator/health/readiness"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_lb_listener" "https" {
  count             = var.certificate_arn == "" ? 0 : 1
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"

  dynamic "default_action" {
    for_each = var.certificate_arn == "" ? [] : [1]
    content {
      type = "redirect"
      redirect {
        port        = "443"
        protocol    = "HTTPS"
        status_code = "HTTP_301"
      }
    }
  }
  dynamic "default_action" {
    for_each = var.certificate_arn == "" ? [1] : []
    content {
      type             = "forward"
      target_group_arn = aws_lb_target_group.app.arn
    }
  }
}

resource "aws_ecs_service" "app" {
  name                               = "app"
  cluster                            = aws_ecs_cluster.main.id
  task_definition                    = aws_ecs_task_definition.app.arn
  desired_count                      = var.app_count
  launch_type                        = "FARGATE"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = 120

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = "app"
    container_port   = 8080
  }

  depends_on = [aws_lb_listener.http]
}
