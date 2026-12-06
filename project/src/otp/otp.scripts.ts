// Standalone Redis. All keys are supplied explicitly. Counters survive resends.
export const RESERVE_OTP = `
local challenge, proof, claim = KEYS[1], KEYS[2], KEYS[10]
local phoneTag, digest = ARGV[1], ARGV[2]
local ttl, cooldown, window = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local sendLimit, globalLimit, failLimit = tonumber(ARGV[6]), tonumber(ARGV[7]), tonumber(ARGV[8])
local allowLegacy = ARGV[9] == '1'

local proofValue = redis.call('GET', proof)
if proofValue and ((allowLegacy and proofValue == phoneTag) or string.sub(proofValue, 1, 65) == phoneTag .. ':') then
  return 'already_verified'
end
if redis.call('EXISTS', claim, KEYS[3], KEYS[4]) > 0 then return 'cooldown' end
for i = 5, 6 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') >= sendLimit then return 'limited' end
end
if tonumber(redis.call('GET', KEYS[7]) or '0') >= globalLimit then return 'limited' end
for i = 8, 9 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') >= failLimit then return 'limited' end
end

for i = 5, 7 do
  local count = redis.call('INCR', KEYS[i])
  if count == 1 then redis.call('EXPIRE', KEYS[i], window) end
end
redis.call('SET', KEYS[3], '1', 'EX', cooldown)
redis.call('SET', KEYS[4], '1', 'EX', cooldown)
redis.call('DEL', proof)
if KEYS[11] then redis.call('DEL', KEYS[11]) end
redis.call('HSET', challenge, 'phone', phoneTag, 'digest', digest)
redis.call('EXPIRE', challenge, ttl)
return 'reserved'
`;

export const VERIFY_OTP = `
local challenge, proof, verifiedCode = KEYS[1], KEYS[2], KEYS[5]
local phoneTag, candidate, proofId = ARGV[1], ARGV[2], ARGV[6]
local failLimit, window, proofTtl = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local tokenExpiryMs, allowRetry = tonumber(ARGV[7]), ARGV[8] == '1'

for i = 3, 4 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') >= failLimit then return 'limited' end
end
local verified = nil
local expected
if redis.call('HGET', challenge, 'phone') == phoneTag then
  expected = redis.call('HGET', challenge, 'digest')
elseif allowRetry and redis.call('HGET', verifiedCode, 'phone') == phoneTag then
  verified = redis.call('HGET', verifiedCode, 'proof')
  if not verified or redis.call('GET', proof) ~= phoneTag .. ':' .. verified then return 'invalid' end
  expected = redis.call('HGET', verifiedCode, 'digest')
end
if not expected or #expected ~= 64 or #candidate ~= 64 then return 'invalid' end

-- Compare all 64 hexadecimal bytes; do not exit early on a mismatch.
local diff = 0
for i = 1, 64 do
  diff = bit.bor(diff, bit.bxor(string.byte(expected, i), string.byte(candidate, i)))
end
if diff ~= 0 then
  local locked = false
  for i = 3, 4 do
    local count = redis.call('INCR', KEYS[i])
    if count == 1 then redis.call('EXPIRE', KEYS[i], window) end
    if count >= failLimit then locked = true end
  end
  if locked then
    redis.call('DEL', challenge)
    return 'limited'
  end
  return 'invalid'
end

local proofMs = proofTtl * 1000
if tokenExpiryMs > 0 then
  local now = redis.call('TIME')
  proofMs = math.min(proofMs, tokenExpiryMs - tonumber(now[1]) * 1000 - math.floor(tonumber(now[2]) / 1000))
  if proofMs <= 0 then return 'invalid' end
end

if verified then return 'verified' end

redis.call('SET', proof, phoneTag .. ':' .. proofId, 'PX', proofMs)
if allowRetry then
  -- The same email confirmation can retry after rollback with its original
  -- code. It can neither issue another proof nor extend this proof's expiry.
  redis.call('HSET', verifiedCode, 'phone', phoneTag, 'digest', expected, 'proof', proofId)
  redis.call('PEXPIRE', verifiedCode, proofMs)
end
redis.call('DEL', challenge)
return 'verified'
`;

export const VERIFY_STAFF_OTP = `
local challenge, attempts, subject = KEYS[1], KEYS[2], KEYS[3]
local ttl = redis.call('PTTL', challenge)
local expected = redis.call('HGET', challenge, 'digest')
if ttl <= 0 or not expected or #expected ~= 64 or #ARGV[1] ~= 64 then return 0 end
if tonumber(redis.call('GET', subject) or '0') >= 10 then return -1 end
local total = redis.call('INCR', subject)
if total == 1 then redis.call('PEXPIRE', subject, 900000) end
local count = redis.call('INCR', attempts)
if count == 1 then redis.call('PEXPIRE', attempts, ttl) end
local diff = 0
for i = 1, 64 do
  diff = bit.bor(diff, bit.bxor(string.byte(expected, i), string.byte(ARGV[1], i)))
end
if diff ~= 0 then
  if count >= 5 then redis.call('DEL', challenge, attempts); return -1 end
  return 0
end
local now = redis.call('TIME')
redis.call('DEL', challenge, attempts)
return tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000) + ttl
`;
