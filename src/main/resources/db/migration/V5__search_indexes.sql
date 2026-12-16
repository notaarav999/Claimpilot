-- Indexes for the search endpoints added with pagination (GET /v1/claims, /v1/policies). Each one is justified by
-- an EXPLAIN (ANALYZE, BUFFERS) on 500k claims / 100k policies; see docs/SQL_OPTIMISATION.md for the before/after.
--
-- Plain CREATE INDEX (not CONCURRENTLY) because Flyway runs a migration in one transaction. That takes a write lock
-- on the table while it builds; on a large production table, create these by hand with CONCURRENTLY beforehand
-- and let this migration's IF NOT EXISTS skip them.

-- Customer scope is "holder OR agent". The holder side had an index; the agent side forced a scan of every policy.
-- Partial: most policies have no agent, so the index stays small.
create index if not exists policy_agent on policy (agent_subject) where agent_subject is not null;

-- Claim-number search is a prefix match (LIKE 'CL-0012%'). The unique index on number is built with the database's
-- default collation, which cannot serve a prefix match; text_pattern_ops can.
create index if not exists claim_number_prefix on claim (number text_pattern_ops);

-- The staff queue: "claims in status X, newest first". Matching the sort lets Postgres read rows already in order
-- and stop at the page size instead of sorting every match. It also covers every query the old claim_status index
-- served (status is the leading column), so that index is now redundant and is dropped.
-- The ordering must match the query's `order by reported_at desc nulls last`: a bare `desc` index is NULLS FIRST,
-- and Postgres does not use the column's NOT NULL to bridge the two, so it would silently never be used.
create index if not exists claim_status_reported on claim (status, reported_at desc nulls last, id desc);
drop index if exists claim_status;
