# PageNav Auth and Membership

This folder is the first-pass source of truth for the PageNav membership backend.

## Security boundary

- `publishable` / `anon` keys are safe in the browser.
- `service_role` keys are server-only.
- Do not put `service_role` in `landing-page/*.js`, extension code, or Git-tracked env files.

## Current source of truth

- `profiles`: user profile mirror from `auth.users`
- `entitlements`: membership status and YouTube access
- `extension_installs`: local install identity and trial window
- `extension_connections`: binds an extension install to a signed-in web user

## Recommended runtime flow

1. User installs the extension.
2. Extension creates a local `install_id` and local 3-day trial timer.
3. Trial ends, or user clicks `Upgrade to Pro`.
4. Extension opens the web account page.
5. User signs in with Google through Supabase.
6. Stripe or an admin flow updates `entitlements`.
7. Extension reads the same `entitlements` record and unlocks YouTube when `youtube_access = true`.

## Next backend functions to add

These are not implemented in this pass, but they are the right next server-side pieces:

- `start-extension-connect`
  Creates a short-lived `extension_connections` row and returns a `connect_token`.
- `complete-extension-connect`
  Runs after web login and marks the token as connected to `auth.uid()`.
- `resolve-extension-connect`
  Lets the extension poll connection status and fetch the linked `user_id`.
- `stripe-webhook`
  Verifies Stripe events and updates `entitlements`.

## SQL setup

Run `landing-page/supabase/schema.sql` inside the Supabase SQL Editor for the `pagenav` project.
