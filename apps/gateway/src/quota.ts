import { z } from 'zod';
import { ScopeError } from '../../../packages/core/src/index';

export const quotaSchema = z.object({
  credits: z.record(z.number().int().nonnegative().safe()),
  windows: z.record(
    z.array(z.tuple([z.number().int(), z.number().int().positive()])),
  ),
  lastUsedAt: z.string().datetime().nullable(),
  prunedDay: z.string().default(''),
});
export type QuotaState = z.infer<typeof quotaSchema>;
export function chargeQuota(state: QuotaState, period: string, amount: number) {
  const next = (state.credits[period] ?? 0) + amount;
  if (!Number.isSafeInteger(next) || next < 0)
    throw new ScopeError('quota_state_invalid', 503);
  state.credits[period] = next;
}
export function reserveRate(
  state: QuotaState,
  scope: string,
  count: number,
  limit: number,
  now: number,
) {
  if (!count) return;
  const recent = (state.windows[scope] ?? []).filter(([at]) => at > now - 1000);
  if (recent.reduce((sum, [, value]) => sum + value, 0) + count > limit)
    throw new ScopeError('rate_limit_exceeded', 429, -32005);
  recent.push([now, count]);
  state.windows[scope] = recent;
}
