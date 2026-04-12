export const SUPABASE_URL = 'https://lceekojskkstfwnvivyv.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable__jOre6SD7KD0qaVEw6mlLQ_ijtGqNNi';

export const AUTH_STORAGE_KEY = 'pagenav-web-auth';

export function buildLoginUrl() {
  return new URL('./login.html', window.location.href).toString();
}
