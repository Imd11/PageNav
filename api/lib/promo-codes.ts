import { createHash } from 'crypto';
import {
  getAuthenticatedUser,
  getSupabaseServiceRoleKey,
  getSupabaseUrl,
} from './stripe-billing.js';

type PromoRedeemResult = {
  success: boolean;
  code: string;
  message: string;
  campaign?: string | null;
  grantDays?: number | null;
  grantedUntil?: string | null;
  currentPeriodEnd?: string | null;
};

type PromoRedeemRpcResult = {
  success?: boolean;
  code?: string;
  campaign?: string | null;
  grant_days?: number | null;
  granted_until?: string | null;
  current_period_end?: string | null;
};

const PROMO_RESULT_MESSAGES: Record<string, string> = {
  redeemed: 'Code redeemed. Your account now has 30 days of Pro access.',
  invalid: 'That code is invalid. Check it and try again.',
  inactive: 'That code is no longer active.',
  expired: 'That code has expired.',
  exhausted: 'That code has already reached its redemption limit.',
  already_redeemed: 'You have already redeemed this code on this account.',
  active_subscription: 'Active paid subscriptions cannot redeem promo codes.',
  unauthorized: 'Sign in before redeeming a code.',
};

export function normalizePromoCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashPromoCode(input: string): string {
  return createHash('sha256').update(normalizePromoCode(input)).digest('hex');
}

function buildPromoMessage(code: string, grantDays: number | null | undefined): string {
  if (code === 'redeemed') {
    const days = Number.isFinite(grantDays) ? Number(grantDays) : 30;
    return `Code redeemed. Your account now has ${days} days of Pro access.`;
  }

  return PROMO_RESULT_MESSAGES[code] || 'Unable to redeem this code right now.';
}

export async function redeemPromoCode(req: any, code: string): Promise<PromoRedeemResult> {
  const user = await getAuthenticatedUser(req);
  const normalizedCode = normalizePromoCode(code || '');

  if (normalizedCode.length < 6) {
    return {
      success: false,
      code: 'invalid',
      message: PROMO_RESULT_MESSAGES.invalid,
    };
  }

  const response = await fetch(`${getSupabaseUrl()}/rest/v1/rpc/redeem_promo_code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: getSupabaseServiceRoleKey(),
      Authorization: `Bearer ${getSupabaseServiceRoleKey()}`,
    },
    body: JSON.stringify({
      redeeming_user_id: user.id,
      raw_code_hash: hashPromoCode(normalizedCode),
      redemption_origin: 'account',
    }),
  });

  const payload = (await response.json().catch(() => null)) as PromoRedeemRpcResult | null;

  if (!response.ok || !payload?.code) {
    throw new Error(`Failed to redeem promo code (${response.status})`);
  }

  return {
    success: Boolean(payload.success),
    code: payload.code,
    message: buildPromoMessage(payload.code, payload.grant_days),
    campaign: payload.campaign ?? null,
    grantDays: payload.grant_days ?? null,
    grantedUntil: payload.granted_until ?? null,
    currentPeriodEnd: payload.current_period_end ?? null,
  };
}

export type { PromoRedeemResult };
