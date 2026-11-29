import { z } from 'zod';
import {
  credentialSchema,
  settingsSchema,
} from '../../../packages/core/src/index';

export const statusSchema = z.object({
  ok: z.boolean(),
  upstreamConfigured: z.boolean(),
  pricingVersion: z.string(),
  settings: settingsSchema,
});
export const catalogSchema = z.object({
  methods: z.record(z.object({ credits: z.number(), category: z.string() })),
  roles: z.record(z.array(z.string())),
  pricingVersion: z.string(),
});
export type Catalog = z.infer<typeof catalogSchema>;
export const auditSchema = z.array(
  z.object({
    id: z.string(),
    at: z.string(),
    action: z.string(),
    target: z.string(),
  }),
);
export const usageRowSchema = z.object({
  day: z.string(),
  keyId: z.string(),
  method: z.string(),
  reason: z.string(),
  requests: z.number(),
  credits: z.number(),
  success: z.number(),
  failed: z.number(),
  blocked: z.number(),
  gatewayMs: z.number(),
  upstreamMs: z.number(),
});
export const usageSchema = z.object({
  pricingVersion: z.string(),
  periods: z.object({ day: z.string(), month: z.string() }),
  dailyUsed: z.number(),
  monthlyUsed: z.number(),
  dailyBudget: z.number().nullable(),
  monthlyBudget: z.number().nullable(),
  dailyRemaining: z.number().nullable(),
  monthlyRemaining: z.number().nullable(),
  activeCredentials: z.number(),
  totals: z.object({
    requests: z.number(),
    estimatedCredits: z.number(),
    success: z.number(),
    failed: z.number(),
    blocked: z.number(),
    gatewayMs: z.number(),
    upstreamMs: z.number(),
  }),
  breakdown: z.array(usageRowSchema),
});
export type Usage = z.infer<typeof usageSchema>;
export const issuedSchema = z.object({
  key: credentialSchema,
  secret: z.string().regex(/^scope_[0-9a-f]{64}$/),
});
export type Issued = z.infer<typeof issuedSchema>;
export const keysSchema = z.array(credentialSchema);
export async function request<S extends z.ZodTypeAny>(
  token: string,
  path: string,
  schema: S,
  method = 'GET',
  body?: unknown,
): Promise<z.output<S>> {
  const response = await fetch('/api/' + path, {
    method,
    cache: 'no-store',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const result: unknown = await response.json().catch(() => null);
    const error = z
      .object({ error: z.object({ message: z.string() }) })
      .safeParse(result);
    throw new Error(
      error.success
        ? error.data.error.message.replaceAll('_', ' ')
        : `Request failed (${response.status})`,
    );
  }
  return schema.parse(await response.json());
}
export function readableError(error: unknown): string {
  return error instanceof z.ZodError
    ? 'The response or form values did not match the API contract.'
    : error instanceof Error
      ? error.message
      : 'The request failed.';
}
