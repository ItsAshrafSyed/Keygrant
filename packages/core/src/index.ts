import { z } from 'zod';

export const PRICING_VERSION = 'helius-2026-11-29';
export const MAX_BODY_BYTES = 1_048_576;
export const MAX_RESPONSE_BYTES = 8_388_608;
export const MAX_BATCH = 100;
export type Category = 'rpc' | 'das' | 'send' | 'program';
const standard =
  `getAccountInfo getBalance getBlock getBlockCommitment getBlockHeight getBlockProduction getBlockTime getBlocks getBlocksWithLimit getClusterNodes getEpochInfo getEpochSchedule getFeeForMessage getFirstAvailableBlock getGenesisHash getHealth getHighestSnapshotSlot getIdentity getInflationGovernor getInflationRate getInflationReward getLargestAccounts getLatestBlockhash getLeaderSchedule getMaxRetransmitSlot getMaxShredInsertSlot getMinimumBalanceForRentExemption getMultipleAccounts getProgramAccountsV2 getRecentPerformanceSamples getRecentPrioritizationFees getSignatureStatuses getSignaturesForAddress getSlot getSlotLeader getSlotLeaders getStakeMinimumDelegation getSupply getTokenAccountBalance getTokenAccountsByDelegate getTokenAccountsByOwner getTokenLargestAccounts getTokenSupply getTransaction getTransactionCount getVersion getVoteAccounts isBlockhashValid minimumLedgerSlot simulateTransaction getPriorityFeeEstimate`.split(
    ' ',
  );
const das =
  `getAsset getAssetBatch getAssetProof getAssetProofBatch getAssetsByOwner getAssetsByAuthority getAssetsByCreator getAssetsByGroup searchAssets getSignaturesForAsset getTokenAccounts getNftEditions`.split(
    ' ',
  );
export const METHODS: Record<string, { credits: number; category: Category }> =
  Object.fromEntries([
    ...standard.map((m) => [m, { credits: 1, category: 'rpc' }]),
    ...das.map((m) => [m, { credits: 10, category: 'das' }]),
    ['getProgramAccounts', { credits: 10, category: 'program' }],
    ['sendTransaction', { credits: 1, category: 'send' }],
    ['getTransactionsForAddress', { credits: 100, category: 'rpc' }],
    ['getTransfersByAddress', { credits: 10, category: 'rpc' }],
  ]);
export const ROLES: Record<string, string[]> = {
  'read-only': [...standard],
  'read-submit': [...standard, 'sendTransaction'],
  'das-nft': [...das],
  indexer: [
    ...standard,
    ...das,
    'getProgramAccounts',
    'getTransactionsForAddress',
    'getTransfersByAddress',
  ],
  'ai-agent': [
    'getAccountInfo',
    'getBalance',
    'getLatestBlockhash',
    'getSignatureStatuses',
    'simulateTransaction',
    'getAsset',
  ],
  custom: [],
};
const positive = z.number().int().min(1).max(1_000_000_000_000);
const methods = z
  .array(
    z.string().refine((m) => Object.hasOwn(METHODS, m), 'Unsupported method'),
  )
  .min(1)
  .max(100)
  .refine((v) => new Set(v).size === v.length, 'Duplicate method');
export const policySchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_. -]*$/),
    description: z.string().max(500).default(''),
    methods,
    rps: positive.max(1000),
    dailyCredits: positive.nullable().default(null),
    monthlyCredits: positive.nullable().default(null),
    expiresAt: z.string().datetime().nullable().default(null),
  })
  .strict()
  .refine(
    (v) => v.dailyCredits !== null || v.monthlyCredits !== null,
    'Set a daily or monthly budget',
  );
export type Policy = z.infer<typeof policySchema>;
export const settingsSchema = z
  .object({
    dailyCredits: positive,
    monthlyCredits: positive,
    rps: positive.max(1000),
    rpcRps: positive.max(1000),
    dasRps: positive.max(1000),
    sendRps: positive.max(1000),
    programRps: positive.max(1000),
    billingDay: z.number().int().min(1).max(28),
  })
  .strict();
export type Settings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: Settings = {
  dailyCredits: 10_000,
  monthlyCredits: 100_000,
  rps: 10,
  rpcRps: 10,
  dasRps: 2,
  sendRps: 1,
  programRps: 5,
  billingDay: 1,
};
export const credentialSchema = z.object({
  id: z.string().uuid(),
  policy: policySchema,
  status: z.enum(['active', 'revoked']),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime().nullable(),
});
export type Credential = z.infer<typeof credentialSchema>;
export const rpcSchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z
      .union([z.string().max(128), z.number().finite(), z.null()])
      .optional(),
    method: z.string().min(1).max(80),
    params: z.union([z.array(z.unknown()), z.record(z.unknown())]).optional(),
  })
  .strict();
export type RpcCall = z.infer<typeof rpcSchema>;
export class ScopeError extends Error {
  constructor(
    public reason: string,
    public status = 400,
    public code = -32600,
  ) {
    super(reason);
  }
}
export function parseCalls(input: unknown): RpcCall[] {
  const calls = Array.isArray(input) ? input : [input];
  if (!calls.length || calls.length > MAX_BATCH)
    throw new ScopeError('invalid_batch');
  const parsed = calls.map((v) => {
    const r = rpcSchema.safeParse(v);
    if (!r.success) throw new ScopeError('invalid_request');
    return r.data;
  });
  const ids = parsed
    .filter((c) => c.id !== undefined)
    .map((c) => JSON.stringify(c.id));
  if (new Set(ids).size !== ids.length) throw new ScopeError('duplicate_id');
  return parsed;
}
export function price(call: RpcCall): number {
  const entry = Object.hasOwn(METHODS, call.method)
    ? METHODS[call.method]
    : undefined;
  if (!entry) throw new ScopeError('unsupported_method', 403, -32601);
  if (call.method !== 'getTransactionsForAddress') return entry.credits;
  if (
    !Array.isArray(call.params) ||
    call.params.length > 2 ||
    typeof call.params[0] !== 'string'
  )
    throw new ScopeError('invalid_pricing_params');
  const options = call.params[1] === undefined ? {} : call.params[1];
  const result = z
    .object({
      transactionDetails: z.enum(['full', 'signatures']).optional(),
      limit: z.number().int().min(1).max(1000).optional(),
    })
    .passthrough()
    .safeParse(options);
  if (!result.success) throw new ScopeError('invalid_pricing_params');
  return result.data.transactionDetails === 'signatures'
    ? 10
    : Math.max(10, Math.ceil((result.data.limit ?? 1000) / 100) * 10);
}
export function authorize(calls: RpcCall[], policy: Policy): number[] {
  const costs = calls.map(price);
  if (calls.some((c) => !policy.methods.includes(c.method)))
    throw new ScopeError('method_forbidden', 403, -32601);
  if (
    calls.length > 1 &&
    calls.some((c) =>
      ['getTransactionsForAddress', 'getTransfersByAddress'].includes(c.method),
    )
  )
    throw new ScopeError('unsupported_batch');
  const history = [
    'getBlock',
    'getBlocks',
    'getBlocksWithLimit',
    'getSignaturesForAddress',
    'getBlockTime',
    'getInflationReward',
  ];
  if (calls.filter((c) => history.includes(c.method)).length > 10)
    throw new ScopeError('historical_batch_limit');
  return costs;
}
export async function hashSecret(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function newSecret(): string {
  return (
    'scope_' +
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
  );
}
export function periods(
  now: number,
  billingDay: number,
): { day: string; month: string } {
  const date = new Date(now);
  const month = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() - (date.getUTCDate() < billingDay ? 1 : 0),
      billingDay,
    ),
  );
  return {
    day: date.toISOString().slice(0, 10),
    month: month.toISOString().slice(0, 10),
  };
}
export async function boundedText(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ScopeError('body_too_large', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function reconciledCost(
  call: RpcCall,
  reserved: number,
  response: unknown,
): number {
  if (
    call.method !== 'getTransactionsForAddress' ||
    !response ||
    typeof response !== 'object'
  )
    return reserved;
  if (
    'error' in response &&
    response.error &&
    typeof response.error === 'object' &&
    'code' in response.error &&
    typeof response.error.code === 'number'
  )
    return 0;
  if (
    !('result' in response) ||
    !response.result ||
    typeof response.result !== 'object' ||
    !('data' in response.result) ||
    !Array.isArray(response.result.data)
  )
    return reserved;
  if (
    Array.isArray(call.params) &&
    (!call.params[1] ||
      (typeof call.params[1] === 'object' &&
        (!('transactionDetails' in call.params[1]) ||
          call.params[1].transactionDetails === 'signatures')))
  )
    return 10;
  return Math.min(
    reserved,
    Math.max(10, Math.ceil(response.result.data.length / 100) * 10),
  );
}

export function validateResponse(
  calls: RpcCall[],
  value: unknown,
  batch: boolean,
): void {
  const expected = calls.filter((c) => c.id !== undefined);
  if (!expected.length) return;
  if (batch !== Array.isArray(value))
    throw new ScopeError('invalid_upstream_response', 502, -32000);
  const replies = Array.isArray(value) ? value : [value];
  if (replies.length !== expected.length)
    throw new ScopeError('invalid_upstream_response', 502, -32000);
  const seen = new Set<unknown>();
  for (const item of replies) {
    if (
      !item ||
      typeof item !== 'object' ||
      !('jsonrpc' in item) ||
      item.jsonrpc !== '2.0' ||
      !('id' in item) ||
      !expected.some((c) => c.id === item.id) ||
      seen.has(item.id) ||
      'result' in item === 'error' in item
    )
      throw new ScopeError('invalid_upstream_response', 502, -32000);
    if (
      'error' in item &&
      (!item.error ||
        typeof item.error !== 'object' ||
        !('code' in item.error) ||
        typeof item.error.code !== 'number' ||
        !Number.isInteger(item.error.code) ||
        !('message' in item.error) ||
        typeof item.error.message !== 'string')
    )
      throw new ScopeError('invalid_upstream_response', 502, -32000);
    seen.add(item.id);
  }
}
