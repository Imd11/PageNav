export const SUPABASE_URL = 'https://lceekojskkstfwnvivyv.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable__jOre6SD7KD0qaVEw6mlLQ_ijtGqNNi';

export const AUTH_STORAGE_KEY = 'pagenav-web-auth';

function isLocalDevelopmentHost() {
  return ['localhost', '127.0.0.1'].includes(window.location.hostname);
}

export function buildLoginUrl() {
  const loginPath = isLocalDevelopmentHost() ? '/login.html' : '/login';
  return new URL(loginPath, window.location.origin).toString();
}

export function buildHomeUrl() {
  return new URL('/', window.location.origin).toString();
}

export function buildAccountUrl() {
  return new URL('/account', window.location.origin).toString();
}

export function buildSignupUrl() {
  return new URL('/signup', window.location.origin).toString();
}

export function buildPricingUrl() {
  const homeUrl = new URL(buildHomeUrl());
  homeUrl.hash = 'price';
  return homeUrl.toString();
}
