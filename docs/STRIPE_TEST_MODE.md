# Stripe Test Mode Setup

This project now includes Stripe test-mode billing routes for:

- `POST /api/stripe/checkout`
- `POST /api/stripe/portal`
- `POST /api/stripe/webhook`

## Required environment variables

Set these in Vercel for the landing-page project:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_MONTHLY`
- `STRIPE_PRICE_YEARLY`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

## Stripe dashboard setup

1. Create one recurring monthly price in Stripe test mode.
2. Create one recurring yearly price in Stripe test mode.
3. Copy those two `price_...` IDs into:
   - `STRIPE_PRICE_MONTHLY`
   - `STRIPE_PRICE_YEARLY`
4. Enable Stripe Customer Portal in test mode.
5. Create a webhook endpoint that points to:
   - `https://pagenav.aixien.com/api/stripe/webhook`

Recommended subscribed events:

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Copy the webhook signing secret into `STRIPE_WEBHOOK_SECRET`.

## Supabase notes

Stripe writes back into `public.entitlements`.

Expected fields:

- `plan`
- `youtube_access`
- `source`
- `current_period_end`
- `stripe_customer_id`
- `stripe_subscription_id`

## Current runtime behavior

- Logged-in users can start Checkout from the pricing cards.
- Logged-out users are sent to login first, then Checkout starts after auth.
- Pro users can open Stripe Customer Portal from `/account`.
- Webhook updates the Supabase entitlement record, which the extension already reads.
