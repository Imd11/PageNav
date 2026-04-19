import { getSession } from './auth-client.js';
import { buildLoginUrl } from './supabase-config.js';

export async function redeemCode(code) {
  const session = await getSession();
  if (!session?.access_token) {
    window.location.assign(buildLoginUrl());
    return null;
  }

  const response = await fetch('/api/promo/redeem', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ code }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error(payload?.message || payload?.error || 'Failed to redeem promo code');
  }

  return payload;
}
