# SQL optimisation

Every number below was measured with `EXPLAIN (ANALYZE, BUFFERS)` on PostgreSQL 16.14 (the same
`postgres:16-alpine` image the project uses), in a throwaway container with a fresh schema from the real migrations.
The raw plans are in [`docs/sql-explain/`](sql-explain/) (`before-V5.txt`, `after-V5.txt`,
`after-V5-without-total.txt`), with the seed script and the query file so anyone can reproduce them.

**Data set:** 100,000 policies (20,000 distinct holders, 5% with an agent), 500,000 claims spread over 700 days, eight
statuses skewed like real life. Single run on a developer laptop, warm cache: treat the *ratios* as the finding, not
the milliseconds.

## Queries measured

These are the shapes the paged `GET /v1/claims` and `GET /v1/policies` endpoints generate (including
`count(*) OVER ()`).

| # | Query | Before | After V5 | Change |
|---|---|---:|---:|---|
| Q1 | staff queue: `status = 'REPORTED'`, newest first, page 1 (62,500 matches) | 61.5 ms | 45.8 ms | sort + temp-file spill removed; total count still reads every match |
| Q2 | customer scope: `holder = X OR agent = X`, newest first | 6.9 ms | **0.37 ms** | **19×**: `Seq Scan on policy` → `BitmapOr` of two index scans |
| Q3 | *agent with ~1,000 policies* (5,000 claims) | 18.5 ms | 40.6 ms | **2× slower** (see below) |
| Q4 | claim number prefix `LIKE 'CL-00012%'` | 21.4 ms | **0.24 ms** | **~90×**: `Parallel Seq Scan` over 500k claims → index range scan |
| Q5 | claims of one policy | 0.15 ms | 0.13 ms | already indexed (`claim_policy`) |
| Q6 | policies of an agent | 6.3 ms | **1.8 ms** | **3.6×** |
| Q7 | staff: `UNDER_REVIEW` in the last 30 days, newest first | 18.7 ms | **1.9 ms** | **~10×** |
| Q8 | unfiltered listing, newest first (500k rows) | 377 ms | 340 ms | unchanged: dominated by the total count |

## What changed (`V5__search_indexes.sql`)

1. **`policy_agent`** — partial index on `agent_subject`. The "holder OR agent" scope had an index for the holder side
   only, so the planner scanned every policy. (Q2, Q6.)
2. **`claim_number_prefix`** — `text_pattern_ops`. The unique index on `number` uses the database collation, which
   cannot answer a prefix `LIKE`. (Q4.)
3. **`claim_status_reported`** — `(status, reported_at DESC NULLS LAST, id DESC)`, replacing the single-column
   `claim_status`, which it fully covers (the old index is dropped). (Q7, and Q1's sort.)

## Things that went wrong, and are worth knowing

* **My first version of the sort indexes was never used.** The query orders by `reported_at DESC NULLS LAST`; an index
  declared `reported_at DESC` is `NULLS FIRST`, and Postgres does not use the column's `NOT NULL` constraint to bridge
  the mismatch. The planner silently ignored them. Declaring the index `DESC NULLS LAST` fixed it (Q7: 18.7 → 1.9 ms;
  the same query without the total: 18.7 → 0.12 ms). Lesson: *check the plan, not the migration*.
* **The `policy_agent` index made Q3 slower** for an agent holding ~1,000 policies: the planner chose a hash join with a
  parallel scan of `claim` (≈35 ms, reproduced three times) over the nested loop it used without the index (≈17 ms).
  Both are fast in absolute terms, and the common case (a customer, or a small agent book, Q2/Q6) improves 4–19×, so
  the index stays. The next step if a big agent book matters is `ANALYZE` after bulk loads or extended statistics on
  `(holder_subject, agent_subject)`; I have not done that.
* **The total count is now the bottleneck on big result sets.** Without `count(*) OVER ()` Q1 takes **0.12 ms** and Q8
  **0.09 ms** (both use the new indexes); with it they must read every matching row (45 ms and 340 ms). An index cannot
  skip that work. The API therefore caps offsets, and the honest options for very large lists are (a) keyset paging
  with no total, (b) an estimated total from `pg_class.reltuples`, or (c) an opt-out flag. None is implemented; see
  [ENGINEERING_TRADEOFFS.md](ENGINEERING_TRADEOFFS.md).

## Index cost

`claim_status_reported` is 26 MB at 500k rows (replacing a smaller single-column index), `claim_number_prefix` 15 MB,
`policy_agent` 56 kB. Each index adds write cost to every claim insert; the claim table is append-heavy but low
volume per second, so the trade is fair here. Flyway runs migrations in a transaction, so V5 uses plain
`CREATE INDEX` (a write lock while it builds); on a large live table create them `CONCURRENTLY` by hand first — the
migration's `IF NOT EXISTS` then skips them.

## Other things that were already right (verified, not changed)

* Outbox polling uses the partial index `outbox_unpublished`.
* The bitemporal range queries use the GiST index.
* Fetching a policy's claims (`claim_policy`) is index-only on the join path (Q5).

## Reproducing

```bash
docker run -d --rm --name pg-explain -e POSTGRES_PASSWORD=x -e POSTGRES_DB=cp -p 55432:5432 postgres:16-alpine
for f in V1__core V3__durable_refunds V4__outbox_correlation; do
  docker exec -i pg-explain psql -U postgres -d cp -q < src/main/resources/db/migration/$f.sql; done
docker exec -i pg-explain psql -U postgres -d cp -q < docs/sql-explain/seed.sql
docker exec -i pg-explain psql -U postgres -d cp -q < docs/sql-explain/queries.sql   # "before"
docker exec -i pg-explain psql -U postgres -d cp -q < src/main/resources/db/migration/V5__search_indexes.sql
docker exec pg-explain psql -U postgres -d cp -qc analyze
docker exec -i pg-explain psql -U postgres -d cp -q < docs/sql-explain/queries.sql   # "after"
docker stop pg-explain
```
