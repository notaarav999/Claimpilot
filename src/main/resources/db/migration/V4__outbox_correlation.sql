-- The request that caused an event, so a log line, a Kafka message and an email can be traced back to one call.
alter table outbox add column correlation_id text;
