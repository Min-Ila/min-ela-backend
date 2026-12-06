import { WorkState } from '../../customer/dto/admin-customer.dto.js';

// The newest direction owns the projection and its same-generation revocation.
export const accountProviderWorkState = (userIdExpression: string) => `
  COALESCE((
    SELECT CASE
      WHEN bool_or(p.status = 'REVIEW' AND p.outcome_code <> 'ATTEMPTS_EXHAUSTED') THEN 'REVIEW_REQUIRED'
      WHEN bool_or(p.status = 'REVIEW') THEN 'FAILED'
      WHEN bool_or(p.status = 'RUNNING') THEN 'RUNNING'
      WHEN bool_or(p.status = 'PENDING' AND p.attempt_count > 0) THEN 'RETRY_SCHEDULED'
      WHEN bool_or(p.status = 'PENDING') THEN 'QUEUED'
      WHEN bool_and(p.status = 'SUCCEEDED') THEN 'CONFIRMED'
      ELSE 'REVIEW_REQUIRED' END
    FROM identity_provider_operations p
    WHERE p.user_id = ${userIdExpression}
    GROUP BY p.generation ORDER BY p.generation DESC LIMIT 1
  ), '${WorkState.NONE}')`;
