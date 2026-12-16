-- Atomic token bucket.
-- KEYS[1]  bucket key
-- ARGV[1]  capacity (burst)
-- ARGV[2]  refill rate in tokens per second
-- returns  0 when a token was taken, otherwise the whole seconds until one is available
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)       -- milliseconds, from Redis's own clock
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2]) / 1000                   -- tokens per millisecond

local state = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil then
  tokens = capacity
  ts = now
end

tokens = math.min(capacity, tokens + math.max(0, now - ts) * rate)

local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
else
  wait = math.ceil((1 - tokens) / rate / 1000)
end

redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', tostring(now))
-- expire once the bucket would be full again anyway
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate) + 1000)
return wait
