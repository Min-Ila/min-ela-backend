// The proof's original expiry bounds every lease. Attempt tags and lease
// tokens are separate so a stale worker cannot finalize a later lease.
export const CLAIM_PROOF = `
local proof, claim = KEYS[1], KEYS[2]
local phoneTag, newProofId, attemptTag, token, leaseMs, allowLegacy = unpack(ARGV)
local value = redis.call('GET', proof)
local remaining = redis.call('PTTL', proof)
if not value or remaining <= 0 then return 'missing' end

-- Proofs issued before claims were introduced are usable until original expiry.
if allowLegacy == '1' and value == phoneTag then
  value = phoneTag .. ':' .. newProofId
  redis.call('SET', proof, value, 'KEEPTTL')
end
if string.sub(value, 1, 65) ~= phoneTag .. ':' then return 'missing' end
local proofId = string.sub(value, 66)
local current = redis.call('GET', claim)
if current then
  if string.sub(current, 1, 65) ~= attemptTag .. ':' then return 'busy' end
  return {proofId, string.sub(current, 66)}
end
redis.call('SET', claim, attemptTag .. ':' .. token, 'PX', math.min(remaining, tonumber(leaseMs)))
return {proofId, token}
`;

export const FINISH_PROOF_CLAIM = `
local proof, claim = KEYS[1], KEYS[2]
local expectedProof, expectedClaim, action = unpack(ARGV)
if redis.call('GET', proof) ~= expectedProof or redis.call('GET', claim) ~= expectedClaim then
  return 'stale'
end
if action == 'consume' then redis.call('DEL', proof, KEYS[3]) end
redis.call('DEL', claim)
return 'finished'
`;

export const CHECK_PROOF_CLAIM = `
for i, key in ipairs(KEYS) do
  if redis.call('GET', key) ~= ARGV[i] then return 'stale' end
end
return 'valid'
`;
