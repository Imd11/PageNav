import Stripe from 'stripe';

type BillingPlanKey = 'monthly' | 'yearly';

type SupabaseUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, string>;
};

type EntitlementRecord = {
  user_id: string;
  plan: 'free' | 'pro';
  youtube_access: boolean;
  source: 'default' | 'trial' | 'manual' | 'stripe' | 'promo';
  trial_ends_at: string | null;
  current_period_end: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
};

const PLAN_PRICE_ENV: Record<BillingPlanKey, string> = {
  monthly: 'STRIPE_PRICE_MONTHLY',
  yearly: 'STRIPE_PRICE_YEARLY',
};

let stripeClient: Stripe | null = null;

function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function getStripe(): Stripe {
  if (stripeClient) {
    return stripeClient;
  }

  stripeClient = new Stripe(getRequiredEnv('STRIPE_SECRET_KEY'));
  return stripeClient;
}

export function getWebhookSecret(): string {
  return getRequiredEnv('STRIPE_WEBHOOK_SECRET');
}

export function getPriceId(plan: BillingPlanKey): string {
  return getRequiredEnv(PLAN_PRICE_ENV[plan]);
}

export function getSupabaseUrl(): string {
  return getRequiredEnv('SUPABASE_URL');
}

export function getSupabaseServiceRoleKey(): string {
  return getRequiredEnv('SUPABASE_SERVICE_ROLE_KEY');
}

function getRequestOrigin(req: any): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || 'https';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;

  if (!host) {
    throw new Error('Missing request host');
  }

  return `${proto}://${host}`;
}

export function buildSuccessUrl(req: any): string {
  const url = new URL('/account', getRequestOrigin(req));
  url.searchParams.set('checkout', 'success');
  return url.toString();
}

export function buildCancelUrl(req: any): string {
  const url = new URL('/account', getRequestOrigin(req));
  url.searchParams.set('checkout', 'canceled');
  return url.toString();
}

export async function getAuthenticatedUser(req: any): Promise<SupabaseUser> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw new Error('Missing bearer token');
  }

  const accessToken = authHeader.slice('Bearer '.length).trim();
  if (!accessToken) {
    throw new Error('Missing bearer token');
  }

  const response = await fetch(`${getSupabaseUrl()}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: getSupabaseServiceRoleKey(),
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to verify session (${response.status})`);
  }

  return response.json() as Promise<SupabaseUser>;
}

export async function fetchEntitlementByUserId(userId: string): Promise<EntitlementRecord | null> {
  const url = new URL(`${getSupabaseUrl()}/rest/v1/entitlements`);
  url.searchParams.set('user_id', `eq.${userId}`);
  url.searchParams.set(
    'select',
    'user_id,plan,youtube_access,source,trial_ends_at,current_period_end,stripe_customer_id,stripe_subscription_id'
  );

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      apikey: getSupabaseServiceRoleKey(),
      Authorization: `Bearer ${getSupabaseServiceRoleKey()}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to load entitlements (${response.status})`);
  }

  const rows = (await response.json()) as EntitlementRecord[];
  return rows[0] ?? null;
}

export async function fetchEntitlementBySubscriptionId(
  stripeSubscriptionId: string
): Promise<EntitlementRecord | null> {
  const url = new URL(`${getSupabaseUrl()}/rest/v1/entitlements`);
  url.searchParams.set('stripe_subscription_id', `eq.${stripeSubscriptionId}`);
  url.searchParams.set(
    'select',
    'user_id,plan,youtube_access,source,trial_ends_at,current_period_end,stripe_customer_id,stripe_subscription_id'
  );

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      apikey: getSupabaseServiceRoleKey(),
      Authorization: `Bearer ${getSupabaseServiceRoleKey()}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to load entitlements by subscription (${response.status})`);
  }

  const rows = (await response.json()) as EntitlementRecord[];
  return rows[0] ?? null;
}

export async function updateEntitlement(
  userId: string,
  patch: Partial<EntitlementRecord>
): Promise<void> {
  const url = new URL(`${getSupabaseUrl()}/rest/v1/entitlements`);
  url.searchParams.set('user_id', `eq.${userId}`);

  const response = await fetch(url.toString(), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      apikey: getSupabaseServiceRoleKey(),
      Authorization: `Bearer ${getSupabaseServiceRoleKey()}`,
    },
    body: JSON.stringify(patch),
  });

  if (!response.ok) {
    throw new Error(`Failed to update entitlements (${response.status})`);
  }
}

export async function createCheckoutSession(options: {
  req: any;
  user: SupabaseUser;
  plan: BillingPlanKey;
}): Promise<Stripe.Checkout.Session> {
  const { req, user, plan } = options;
  const stripe = getStripe();
  const entitlement = await fetchEntitlementByUserId(user.id);
  const priceId = getPriceId(plan);
  const customerId = entitlement?.stripe_customer_id || undefined;

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    allow_promotion_codes: true,
    billing_address_collection: 'auto',
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    customer: customerId,
    customer_email: customerId ? undefined : user.email,
    client_reference_id: user.id,
    success_url: buildSuccessUrl(req),
    cancel_url: buildCancelUrl(req),
    metadata: {
      userId: user.id,
      plan,
    },
    subscription_data: {
      metadata: {
        userId: user.id,
        plan,
      },
    },
  });

  return session;
}

export async function createPortalSession(options: {
  req: any;
  user: SupabaseUser;
}): Promise<Stripe.BillingPortal.Session> {
  const { req, user } = options;
  const stripe = getStripe();
  const entitlement = await fetchEntitlementByUserId(user.id);

  if (!entitlement?.stripe_customer_id) {
    throw new Error('No Stripe customer is linked to this account');
  }

  return stripe.billingPortal.sessions.create({
    customer: entitlement.stripe_customer_id,
    return_url: new URL('/account', getRequestOrigin(req)).toString(),
  });
}

export async function readRawBody(req: any): Promise<Buffer> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

function isSubscriptionActive(status: Stripe.Subscription.Status): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

function getSubscriptionPeriodEnd(subscription: Stripe.Subscription): string | null {
  const currentPeriodEnd = subscription.items.data[0]?.current_period_end;
  if (!currentPeriodEnd) {
    return null;
  }

  return new Date(currentPeriodEnd * 1000).toISOString();
}

export async function syncEntitlementFromSubscription(
  subscription: Stripe.Subscription
): Promise<void> {
  const metadataUserId = subscription.metadata?.userId;
  const existing =
    (subscription.id && (await fetchEntitlementBySubscriptionId(subscription.id))) || null;
  const userId = metadataUserId || existing?.user_id;

  if (!userId) {
    throw new Error(`Unable to resolve user for subscription ${subscription.id}`);
  }

  await updateEntitlement(userId, {
    plan: isSubscriptionActive(subscription.status) ? 'pro' : 'free',
    youtube_access: isSubscriptionActive(subscription.status),
    source: 'stripe',
    current_period_end: getSubscriptionPeriodEnd(subscription),
    stripe_customer_id:
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id || null,
    stripe_subscription_id: subscription.id,
  });
}

export async function markEntitlementCanceled(subscription: Stripe.Subscription): Promise<void> {
  const existing = await fetchEntitlementBySubscriptionId(subscription.id);
  const userId = subscription.metadata?.userId || existing?.user_id;

  if (!userId) {
    throw new Error(`Unable to resolve canceled subscription ${subscription.id}`);
  }

  await updateEntitlement(userId, {
    plan: 'free',
    youtube_access: false,
    source: 'stripe',
    current_period_end: getSubscriptionPeriodEnd(subscription),
    stripe_customer_id:
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id || null,
    stripe_subscription_id: subscription.id,
  });
}

export type { BillingPlanKey, EntitlementRecord, SupabaseUser };
