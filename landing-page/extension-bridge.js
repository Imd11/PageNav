export async function syncExtensionAccount(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') {
    return false;
  }

  const payload = {
    source: 'pagenav-web',
    type: 'PAGENAV_SYNC_ACCOUNT',
    accessToken,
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
