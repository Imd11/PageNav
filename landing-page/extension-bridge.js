export async function syncExtensionAccount(sessionOrToken) {
  const accessToken =
    typeof sessionOrToken === 'string' ? sessionOrToken : sessionOrToken?.access_token;

  if (!accessToken || typeof accessToken !== 'string') {
    return false;
  }

  const payload = {
    source: 'pagenav-web',
    type: 'PAGENAV_SYNC_ACCOUNT',
    accessToken,
    refreshToken:
      typeof sessionOrToken === 'string' ? null : sessionOrToken?.refresh_token ?? null,
    expiresAt: typeof sessionOrToken === 'string' ? null : sessionOrToken?.expires_at ?? null,
    userId: typeof sessionOrToken === 'string' ? null : sessionOrToken?.user?.id ?? null,
  };

  window.postMessage(payload, window.location.origin);
  window.setTimeout(() => window.postMessage(payload, window.location.origin), 300);
  window.setTimeout(() => window.postMessage(payload, window.location.origin), 1200);

  return true;
}

export function clearExtensionAccount() {
  window.postMessage(
    {
      source: 'pagenav-web',
      type: 'PAGENAV_CLEAR_ACCOUNT',
    },
    window.location.origin
  );
}
