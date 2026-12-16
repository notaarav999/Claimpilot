# Redis implementation

Redis is used for three things, all **optional accelerators**: the app is correct without it (`CLAIMPILOT_REDIS_ENABLED=false`)
and degrades — never fails — when it is unreachable (`RedisOutageIT`).

| Use | Class | Key | TTL | Consistency story |
|---|---|---|---|---|
| Distributed quote rate limit | `RedisBuckets` + `token-bucket.lua` | `cp:rl:quote:<subject>` | refill time + 1 s (self-cleaning) | atomic Lua script; one budget across instances |
| Role cache | `CachedRoleLookup` | `cp:role:<sha256(subject)[0..16]>` | 60 s (customers: 30 s) | **evicted on every role change**; TTL only bounds a missed eviction |
| Product catalog | `ProductCatalog` | `cp:product:<id>:latest`, `…:v<n>` | latest 30 s, versions 1 h | `latest` evicted on publish; published versions are immutable |

Plumbing: `TtlCache` (port) → `RedisTtlCache` (every call wrapped; failure = miss + counter + one rate-limited warning)
or `NoCache` (disabled). Metric `claimpilot_cache_total{cache,result=hit|miss|error}`.

## 1. Distributed rate limiter

The in-memory limiter enforces *per instance*: with N instances a user effectively gets N× the budget. The Redis
version keeps one bucket per subject.

```lua
-- token-bucket.lua (abridged)
local now = redis.call('TIME')            -- Redis's clock, so instances with skewed clocks agree
tokens = min(capacity, tokens + elapsed * rate)
if tokens >= 1 then tokens = tokens - 1 else wait = ceil((1 - tokens) / rate) end
redis.call('HSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, ceil(capacity / rate) + 1000)   -- idle buckets vanish
return wait                                -- 0 = allowed, else Retry-After seconds
```

*Why a Lua script:* refill + check + take must be one atomic step; doing GET/compute/SET from the app lets two
instances both spend the last token. *Why Redis TIME:* no clock-skew bugs. *Why `PEXPIRE`:* an abandoned subject costs
no memory, unlike the in-memory map which needs a sweep.

**Fallback:** if the script call throws (Redis down/slow — the client timeout is 300 ms), the limiter uses its own
in-memory buckets and increments `claimpilot_ratelimit_fallback_total`. The limit becomes per-instance, but is still
a limit, and the request is never failed because the limiter's infrastructure is unhealthy.

Tests: `RedisIT.twoInstancesShareOneQuoteBudget` (two limiter objects, one budget of 5),
`theBucketRefillsOverTime`, `QuoteRateLimiterFallbackTest`.

## 2. Role cache and invalidation

Every authenticated request resolves a role, making it the hottest read. Customers are not in the staff table, so
*"no role"* is cached too (negative caching), otherwise ordinary users would still hit the database every time.

Invalidation: `StaffService.assign/remove` and the manager bootstrap call `RoleInvalidator.evict(subject)` **after**
the database write. A promoted user sees the new role on the very next request, on every instance.

The failure mode and its bound: if Redis is unreachable at eviction time the entry survives until its TTL (≤ 60 s),
so a demotion could take up to a minute to apply. That window is the explicit price of the cache; shorten
`CLAIMPILOT_ROLE_TTL` to tighten it. Keys hold a SHA-256 prefix, never the subject (often an email address).

`RedisIT.roleIsCachedEvictedWhenItChangesAndExpiresOnItsOwn` demonstrates all three behaviours: stale-by-design
without an eviction (a direct DB change is *not* seen), immediate effect through the API, and recovery after expiry.

## 3. Product catalog

Products are published, never edited, so a `(productId, version)` entry can **never** go stale → cached for an hour.
Only "latest" moves, and only when a manager publishes; that publish evicts `…:latest`, and a 30 s TTL covers a lost
eviction. Unreadable cache entries (e.g. after a schema change) are treated as misses and rebuilt.

## Demonstrations (all in `RedisIT` / `RedisOutageIT`, against a real Redis in Testcontainers)

| Behaviour | Test |
|---|---|
| expiry | role entry forced to expire → next read refreshes from DB |
| invalidation | role/staff change via API removes the key |
| consistency window | direct DB change not visible until eviction/expiry |
| immutable-entry caching + targeted eviction | product versions cached 1 h; publish evicts only `latest` |
| corrupt entry | garbage in the cache → miss, rebuilt |
| outage | container *paused* (a hung connection, like a partition): API keeps answering; fallback + error counters rise; cache refills after recovery |

## Operating it

Compose runs `redis:7.4.2-alpine` with a password, no persistence, `maxmemory 128mb` and `allkeys-lru` (it is a cache;
losing it loses nothing). In AWS use ElastiCache with TLS and an auth token (`enable_redis` in Terraform; the app then
needs `SPRING_DATA_REDIS_SSL_ENABLED=true`, which the task definition sets). Alert: `RedisUnavailable`
(`claimpilot_cache_total{result="error"}`).
