import { getSession } from './auth-client.js';
import { buildAccountUrl, buildLoginUrl } from './supabase-config.js';

const PENDING_CHECKOUT_KEY = 'pagenav-pending-checkout-plan';

function getPendingPlan() {
  const value = window.localStorage.getItem(PENDING_CHECKOUT_KEY);
  return value === 'monthly' || value === 'yearly' ? value : null;
}

export function setPendingCheckoutPlan(plan) {
  if (plan !== 'monthly' && plan !== 'yearly') {
    return;
  }

  window.localStorage.setItem(PENDING_CHECKOUT_KEY, plan);
}

export function consumePendingCheckoutPlan() {
  const plan = getPendingPlan();
  if (!plan) {
    return null;
  }

  window.localStorage.removeItem(PENDING_CHECKOUT_KEY);
  return plan;
}

export function hasPendingCheckoutPlan() {
  return Boolean(getPendingPlan());
}

async function redirectToCheckout(url) {
  window.location.assign(url);
}

export async function startCheckout(plan) {
  if (plan !== 'monthly' && plan !== 'yearly') {
    throw new Error('Invalid billing plan');
  }

  const session = await getSession();
  if (!session?.access_token) {
    setPendingCheckoutPlan(plan);
    window.location.assign(buildLoginUrl());
    return;
  }

  const response = await fetch('/api/stripe/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ plan }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.url) {
    throw new Error(payload?.error || 'Failed to start checkout');
  }

  consumePendingCheckoutPlan();
  await redirectToCheckout(payload.url);
}

export async function maybeStartPendingCheckout() {
  const plan = consumePendingCheckoutPlan();
  if (!plan) {
    return false;
  }

  await startCheckout(plan);
  return true;
}

export async function openBillingPortal() {
  const session = await getSession();
  if (!session?.access_token) {
    window.location.assign(buildLoginUrl());
    return;
  }

  const response = await fetch('/api/stripe/portal', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.url) {
    throw new Error(payload?.error || 'Failed to open billing portal');
  }

  window.location.assign(payload.url);
}

export function getCheckoutStatus() {
  const params = new URLSearchParams(window.location.search);
  const value = params.get('checkout');
  return value === 'success' || value === 'canceled' ? value : null;
}

export function clearCheckoutStatus() {
  const url = new URL(window.location.href);
  url.searchParams.delete('checkout');
  window.history.replaceState({}, document.title, url.toString());
}

export function goToAccountPage() {
  window.location.assign(buildAccountUrl());
}
