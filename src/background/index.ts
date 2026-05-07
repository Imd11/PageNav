import type {
  AccountState,
  AccountSessionState,
  MessageType,
  MessageResponse,
  TranscriptCueData,
  WebSessionPayload,
  YouTubeTranscriptData,
} from '../shared/types';
import { logger } from '../shared/log';
import { storage } from '../shared/storage';
import { ACCOUNT_SYNC_CONFIG, STORAGE_KEYS, SUPABASE_CONFIG } from '../shared/constants';
import {
  normalizeTranscriptLanguageTag,
  shouldCacheTranscriptForRequestedLanguage,
} from '../shared/transcript-language';
import { buildTranscriptServiceBaseUrls } from '../shared/transcript-service';
import { sendPreparedSourceToHostedChat } from './hosted-chat';
import { listNotebookLmNotebooks, sendPreparedSourceToNotebookLm } from './notebooklm';

const TRANSCRIPT_SERVICE_BASE_URLS = buildTranscriptServiceBaseUrls(
  import.meta.env.VITE_TRANSCRIPT_API_BASE_URL
);
const TRANSCRIPT_CACHE_VERSION = 1;
const TRANSCRIPT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TRANSCRIPT_CACHE_MAX_ENTRIES = 40;
const TRANSCRIPT_CACHE_MAX_CHARS = 4_000_000;

type CachedYouTubeTranscriptEntry = {
  version: number;
  videoId: string;
  requestedLanguage: string;
  savedAt: number;
  accessedAt: number;
  data: YouTubeTranscriptData;
};

type CachedYouTubeTranscriptStore = Record<string, CachedYouTubeTranscriptEntry>;

chrome.runtime.onInstalled.addListener((details) => {
  logger.info('Extension installed:', details.reason);
  void storage.ensureInstallState();
});

chrome.commands.onCommand.addListener((command) => {
  void handleCommand(command).catch((error) => {
    logger.error('Command handling error:', error);
  });
});

chrome.runtime.onMessage.addListener(
  (
    message: MessageType,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: MessageResponse) => void
  ) => {
    handleMessage(message)
      .then((response) => sendResponse(response))
      .catch((error) => {
        logger.error('Message handling error:', error);
        sendResponse({ success: false, error: String(error) });
      });
    return true;
  }
);

async function handleMessage(message: MessageType): Promise<MessageResponse> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await storage.getSettings();
      return { success: true, data: settings };
    }

    case 'SET_SETTINGS': {
      await storage.setSettings(message.payload);
      return { success: true };
    }

    case 'GET_SITE_SETTINGS': {
      const siteSettings = await storage.getSiteSettings(message.payload.domain);
      return { success: true, data: siteSettings };
    }

    case 'SET_SITE_SETTINGS': {
      const { domain, ...settings } = message.payload;
      await storage.setSiteSettings(domain, settings);
      return { success: true };
    }

    case 'DOWNLOAD_MARKDOWN': {
      await downloadMarkdownFile(message.payload.markdown, message.payload.fileName);
      return { success: true };
    }

    case 'GET_MEMBERSHIP_STATE': {
      await refreshMembershipFromStoredSession('popup');
      const snapshot = await storage.getMembershipSnapshot();
      return { success: true, data: snapshot };
    }

    case 'SET_ACCOUNT_STATE': {
      const account = await storage.setAccountState(message.payload);
      return { success: true, data: account };
    }

    case 'CLEAR_ACCOUNT_STATE': {
      await storage.clearAccountState();
      return { success: true };
    }

    case 'SYNC_ACCOUNT_FROM_WEB_SESSION': {
      const account = await syncAccountSessionFromWebSession(message.payload);
      return { success: true, data: account };
    }

    case 'GET_NOTEBOOKLM_NOTEBOOKS': {
      const notebooks = await listNotebookLmNotebooks();
      return { success: true, data: { notebooks } };
    }

    case 'SEND_TO_NOTEBOOKLM': {
      const result = await sendPreparedSourceToNotebookLm(message.payload.target, message.payload.source);
      return { success: true, data: result };
    }

    case 'SEND_TO_HOSTED_CHAT': {
      const result = await sendPreparedSourceToHostedChat(message.payload.target, message.payload.source);
      return { success: true, data: result };
    }

    case 'FETCH_TEXT': {
      const response = await fetch(message.payload.url, {
        method: 'GET',
        credentials: 'omit',
      });

      if (!response.ok) {
        throw new Error(`Fetch failed (${response.status} ${response.statusText})`);
      }

      const text = await response.text();
      return { success: true, data: { text } };
    }

    case 'GET_YOUTUBE_TRANSCRIPT': {
      const transcript = await fetchYouTubeTranscript(
        message.payload.videoId,
        message.payload.preferredLanguage
      );
      return { success: true, data: transcript };
    }

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

async function handleCommand(command: string): Promise<void> {
  switch (command) {
    case 'toggle-outline-panel':
      await sendMessageToActiveTab({ type: 'TOGGLE_OUTLINE_PANEL' });
      break;
    default:
      logger.debug(`Unhandled command: ${command}`);
  }
}

async function sendMessageToActiveTab(message: MessageType): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    logger.debug('No active tab available for command message');
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    logger.debug('Unable to reach active tab for command message', error);
  }
}

logger.info('Background service worker started');

async function syncAccountSessionFromWebSession(
  sessionPayload: WebSessionPayload
): Promise<AccountState> {
  if (!sessionPayload.accessToken) {
    throw new Error('Missing access token');
  }

  const persistedSession = await storage.setAccountSessionState({
    accessToken: sessionPayload.accessToken,
    refreshToken: sessionPayload.refreshToken ?? null,
    expiresAt: sessionPayload.expiresAt ?? null,
    userId: sessionPayload.userId ?? null,
  });

  const user = await fetchSupabaseUser(persistedSession.accessToken as string);
  const [profile, entitlement] = await Promise.all([
    fetchSupabaseRow<{
      id: string;
      email: string | null;
      full_name: string | null;
    }>('profiles', user.id, persistedSession.accessToken as string, 'id,email,full_name'),
    fetchSupabaseRow<{
      user_id: string;
      plan: 'free' | 'pro';
      youtube_access: boolean;
      current_period_end: string | null;
    }>(
      'entitlements',
      user.id,
      persistedSession.accessToken as string,
      'user_id,plan,youtube_access,current_period_end'
    ),
  ]);

  const isPro = entitlement?.plan === 'pro';

  return storage.setAccountState({
    userId: user.id,
    email: profile?.email || user.email || null,
    displayName:
      profile?.full_name ||
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      user.email ||
      null,
    plan: entitlement?.plan || 'free',
    youtubeAccess: isPro ? true : (entitlement?.youtube_access ?? false),
    linkedAt: new Date().toISOString(),
    currentPeriodEnd: entitlement?.current_period_end || null,
  });
}

type MembershipRefreshContext = 'popup' | 'youtube' | 'default';

function getMembershipRefreshIntervalMs(context: MembershipRefreshContext): number {
  switch (context) {
    case 'youtube':
      return ACCOUNT_SYNC_CONFIG.YOUTUBE_REFRESH_INTERVAL_MS;
    case 'popup':
      return ACCOUNT_SYNC_CONFIG.POPUP_REFRESH_INTERVAL_MS;
    default:
      return ACCOUNT_SYNC_CONFIG.POPUP_REFRESH_INTERVAL_MS;
  }
}

function isMembershipCacheHardExpired(account: AccountState, now = Date.now()): boolean {
  if (!account.lastSyncedAt) {
    return true;
  }

  const lastSyncedAt = new Date(account.lastSyncedAt).getTime();
  if (!Number.isFinite(lastSyncedAt)) {
    return true;
  }

  return now - lastSyncedAt >= ACCOUNT_SYNC_CONFIG.MEMBERSHIP_MAX_STALE_MS;
}

function isKnownPeriodEnded(account: AccountState, now = Date.now()): boolean {
  if (account.plan !== 'pro' || !account.currentPeriodEnd) {
    return false;
  }

  const currentPeriodEnd = new Date(account.currentPeriodEnd).getTime();
  if (!Number.isFinite(currentPeriodEnd)) {
    return false;
  }

  return now > currentPeriodEnd + ACCOUNT_SYNC_CONFIG.PERIOD_END_GRACE_MS;
}

function hasTrustedProAccess(account: AccountState, now = Date.now()): boolean {
  return account.plan === 'pro' && !isKnownPeriodEnded(account, now);
}

function shouldRefreshMembership(
  account: AccountState,
  session: AccountSessionState,
  context: MembershipRefreshContext
): boolean {
  if (!session.accessToken || !session.userId) {
    return false;
  }

  if (!account.lastSyncedAt || account.userId !== session.userId) {
    return true;
  }

  const now = Date.now();
  const lastSyncedAt = new Date(account.lastSyncedAt).getTime();
  if (!Number.isFinite(lastSyncedAt)) {
    return true;
  }

  if (isMembershipCacheHardExpired(account, now)) {
    return true;
  }

  return now - lastSyncedAt >= getMembershipRefreshIntervalMs(context);
}

async function refreshMembershipFromStoredSession(
  context: MembershipRefreshContext = 'default'
): Promise<void> {
  const [account, session] = await Promise.all([
    storage.getAccountState(),
    storage.getAccountSessionState(),
  ]);

  if (!session.accessToken || !session.userId) {
    return;
  }

  if (!shouldRefreshMembership(account, session, context)) {
    return;
  }

  try {
    const activeSession = await ensureActiveSession(session);
    const [profile, entitlement] = await Promise.all([
      fetchSupabaseRow<{
        id: string;
        email: string | null;
        full_name: string | null;
      }>('profiles', activeSession.userId as string, activeSession.accessToken as string, 'id,email,full_name'),
      fetchSupabaseRow<{
        user_id: string;
        plan: 'free' | 'pro';
        youtube_access: boolean;
        current_period_end: string | null;
      }>(
        'entitlements',
        activeSession.userId as string,
        activeSession.accessToken as string,
        'user_id,plan,youtube_access,current_period_end'
      ),
    ]);

    const isPro = entitlement?.plan === 'pro';

    await storage.setAccountState({
      userId: activeSession.userId,
      email: profile?.email ?? account.email,
      displayName: profile?.full_name ?? account.displayName,
      plan: entitlement?.plan ?? 'free',
      youtubeAccess: isPro ? true : (entitlement?.youtube_access ?? false),
      currentPeriodEnd: entitlement?.current_period_end ?? null,
      linkedAt: account.linkedAt ?? new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Failed to refresh membership from stored session:', error);
  }
}

async function ensureActiveSession(
  session: AccountSessionState
): Promise<AccountSessionState> {
  const expiresAt = session.expiresAt ?? 0;
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const needsRefresh =
    !expiresAt || expiresAt - nowInSeconds <= ACCOUNT_SYNC_CONFIG.TOKEN_REFRESH_BUFFER_SECONDS;

  if (!needsRefresh) {
    return session;
  }

  if (!session.refreshToken) {
    return session;
  }

  return refreshSupabaseSession(session.refreshToken, session.userId);
}

async function refreshSupabaseSession(
  refreshToken: string,
  fallbackUserId: string | null
): Promise<AccountSessionState> {
  const response = await fetch(
    `${SUPABASE_CONFIG.URL}/auth/v1/token?grant_type=refresh_token`,
    {
      method: 'POST',
      headers: {
        apikey: SUPABASE_CONFIG.ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        refresh_token: refreshToken,
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to refresh session (${response.status})`);
  }

  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
    user?: { id?: string };
  };

  return storage.setAccountSessionState({
    accessToken: payload.access_token ?? null,
    refreshToken: payload.refresh_token ?? refreshToken,
    expiresAt: payload.expires_at ?? null,
    userId: payload.user?.id ?? fallbackUserId ?? null,
  });
}

async function fetchSupabaseUser(accessToken: string): Promise<{
  id: string;
  email?: string;
  user_metadata?: Record<string, string>;
}> {
  const response = await fetch(`${SUPABASE_CONFIG.URL}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_CONFIG.ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to read Supabase user (${response.status})`);
  }

  return response.json() as Promise<{
    id: string;
    email?: string;
    user_metadata?: Record<string, string>;
  }>;
}

async function fetchSupabaseRow<T>(
  table: string,
  userId: string,
  accessToken: string,
  select: string
): Promise<T | null> {
  const url = new URL(`${SUPABASE_CONFIG.URL}/rest/v1/${table}`);
  const idColumn = table === 'profiles' ? 'id' : 'user_id';
  url.searchParams.set(idColumn, `eq.${userId}`);
  url.searchParams.set('select', select);

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      apikey: SUPABASE_CONFIG.ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to read ${table} (${response.status})`);
  }

  const rows = (await response.json()) as T[];
  return rows[0] ?? null;
}

async function downloadMarkdownFile(markdown: string, fileName: string): Promise<void> {
  const url = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;

  await chrome.downloads.download({
    url,
    filename: fileName,
    saveAs: false,
    conflictAction: 'uniquify',
  });
}

async function fetchYouTubeTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  await assertYouTubeAccess();

  const cachedTranscript = await getCachedYouTubeTranscript(videoId, preferredLanguage);
  if (cachedTranscript) {
    return cachedTranscript;
  }

  if (TRANSCRIPT_SERVICE_BASE_URLS.length === 0) {
    throw new Error('transcript-service-not-configured');
  }

  const transcript = await fetchRelayTranscript(videoId, preferredLanguage);
  await cacheYouTubeTranscript(videoId, preferredLanguage, transcript);
  return transcript;
}

function normalizeTranscriptCacheLanguage(language: string | undefined): string {
  return normalizeTranscriptLanguageTag(language)?.toLowerCase() || 'auto';
}

function buildTranscriptCacheKey(videoId: string, preferredLanguage?: string): string {
  return `${videoId}:${normalizeTranscriptCacheLanguage(preferredLanguage)}`;
}

function isUsableCachedTranscriptEntry(
  entry: CachedYouTubeTranscriptEntry | undefined,
  videoId: string,
  requestedLanguage: string,
  now = Date.now()
): entry is CachedYouTubeTranscriptEntry {
  return Boolean(
    entry &&
      entry.version === TRANSCRIPT_CACHE_VERSION &&
      entry.videoId === videoId &&
      entry.requestedLanguage === requestedLanguage &&
      now - entry.savedAt < TRANSCRIPT_CACHE_TTL_MS &&
      Array.isArray(entry.data?.cues) &&
      entry.data.cues.length > 0 &&
      shouldCacheTranscriptForRequestedLanguage(requestedLanguage, entry.data)
  );
}

async function readTranscriptCacheStore(): Promise<CachedYouTubeTranscriptStore> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.YOUTUBE_TRANSCRIPT_CACHE);
    const raw = result[STORAGE_KEYS.YOUTUBE_TRANSCRIPT_CACHE];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as CachedYouTubeTranscriptStore;
    }
  } catch (error) {
    logger.warn('Failed to read YouTube transcript cache:', error);
  }

  return {};
}

function pruneTranscriptCacheStore(
  store: CachedYouTubeTranscriptStore,
  now = Date.now()
): CachedYouTubeTranscriptStore {
  const freshEntries = Object.entries(store).filter(([, entry]) =>
    isUsableCachedTranscriptEntry(entry, entry.videoId, entry.requestedLanguage, now)
  );

  freshEntries.sort(([, a], [, b]) => b.accessedAt - a.accessedAt);

  let pruned = Object.fromEntries(
    freshEntries.slice(0, TRANSCRIPT_CACHE_MAX_ENTRIES)
  ) as CachedYouTubeTranscriptStore;

  while (
    Object.keys(pruned).length > 1 &&
    JSON.stringify(pruned).length > TRANSCRIPT_CACHE_MAX_CHARS
  ) {
    const oldestKey = Object.entries(pruned).sort(
      ([, a], [, b]) => a.accessedAt - b.accessedAt
    )[0]?.[0];
    if (!oldestKey) {
      break;
    }
    delete pruned[oldestKey];
  }

  return pruned;
}

async function writeTranscriptCacheStore(store: CachedYouTubeTranscriptStore): Promise<void> {
  try {
    await chrome.storage.local.set({
      [STORAGE_KEYS.YOUTUBE_TRANSCRIPT_CACHE]: store,
    });
  } catch (error) {
    logger.warn('Failed to write YouTube transcript cache:', error);
  }
}

async function getCachedYouTubeTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData | null> {
  const requestedLanguage = normalizeTranscriptCacheLanguage(preferredLanguage);
  const cacheKey = buildTranscriptCacheKey(videoId, preferredLanguage);
  const store = await readTranscriptCacheStore();
  const entry = store[cacheKey];

  if (!isUsableCachedTranscriptEntry(entry, videoId, requestedLanguage)) {
    return null;
  }

  entry.accessedAt = Date.now();
  void writeTranscriptCacheStore(pruneTranscriptCacheStore(store));

  return {
    ...entry.data,
    diagnostics: [...(entry.data.diagnostics || []), 'cache=hit'],
  };
}

async function cacheYouTubeTranscript(
  videoId: string,
  preferredLanguage: string | undefined,
  transcript: YouTubeTranscriptData
): Promise<void> {
  if (!transcript.cues.length) {
    return;
  }

  if (!shouldCacheTranscriptForRequestedLanguage(preferredLanguage, transcript)) {
    logger.warn(
      `Skipping transcript cache write for language mismatch: requested=${preferredLanguage || 'auto'}, actual=${transcript.language || 'unknown'}, fallback=${transcript.fallbackLanguage || 'none'}`
    );
    return;
  }

  const requestedLanguage = normalizeTranscriptCacheLanguage(preferredLanguage);
  const cacheKey = buildTranscriptCacheKey(videoId, preferredLanguage);
  const now = Date.now();
  const store = await readTranscriptCacheStore();

  store[cacheKey] = {
    version: TRANSCRIPT_CACHE_VERSION,
    videoId,
    requestedLanguage,
    savedAt: now,
    accessedAt: now,
    data: {
      ...transcript,
      diagnostics: [...(transcript.diagnostics || []), 'cache=stored'],
    },
  };

  await writeTranscriptCacheStore(pruneTranscriptCacheStore(store, now));
}

async function assertYouTubeAccess(): Promise<void> {
  await refreshMembershipFromStoredSession('youtube');
  const snapshot = await storage.getMembershipSnapshot();

  if (hasTrustedProAccess(snapshot.account)) {
    return;
  }

  if (snapshot.isTrialActive) {
    return;
  }

  if (snapshot.account.userId) {
    throw new Error('youtube-pro-required');
  }

  throw new Error('youtube-trial-ended');
}

async function fetchRelayTranscript(
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  const errors: string[] = [];

  for (const baseUrl of TRANSCRIPT_SERVICE_BASE_URLS) {
    try {
      return await fetchRelayTranscriptFromBaseUrl(baseUrl, videoId, preferredLanguage);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${baseUrl}: ${message}`);
      logger.warn('Transcript service request failed, trying fallback if available:', {
        baseUrl,
        videoId,
        preferredLanguage,
        error: message,
      });
    }
  }

  throw new Error(errors[errors.length - 1] || 'Transcript service request failed');
}

async function fetchRelayTranscriptFromBaseUrl(
  baseUrl: string,
  videoId: string,
  preferredLanguage?: string
): Promise<YouTubeTranscriptData> {
  const url = new URL(`${baseUrl}/api/transcript`);
  url.searchParams.set('videoId', videoId);
  if (preferredLanguage) {
    url.searchParams.set('lang', preferredLanguage);
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
  });

  if (!response.ok) {
    let message = `Transcript service request failed (${response.status} ${response.statusText})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) {
        message = payload.error;
      }
    } catch {
      // Keep the default message when the relay does not return JSON.
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as {
    transcript?: Array<{ text?: string; start?: number; duration?: number }>;
    language?: string;
    fallbackLanguage?: string;
    availableLanguages?: string[];
    source?: string;
  };

  const cues = (payload.transcript || [])
    .map((item) => {
      const text = normalizeCueText(item.text || '');
      if (!text) {
        return null;
      }

      const startTime = Math.max(0, Number(item.start || 0));
      const duration = Math.max(0.1, Number(item.duration || 0) || 3);
      return {
        startTime,
        endTime: startTime + duration,
        text,
      } satisfies TranscriptCueData;
    })
    .filter((cue): cue is TranscriptCueData => Boolean(cue));

  if (cues.length === 0) {
    throw new Error('Transcript service returned no cues');
  }

  return {
    cues,
    source: 'transcript-service',
    language: payload.language,
    fallbackLanguage: payload.fallbackLanguage,
    availableLanguages: payload.availableLanguages,
    diagnostics: [
      `provider=transcript-service`,
      `relay=${baseUrl}`,
      `upstream=${payload.source || 'unknown'}`,
      `language=${payload.language || 'unknown'}`,
      `fallbackLanguage=${payload.fallbackLanguage || 'none'}`,
      `cues=${cues.length}`,
    ],
  };
}

function normalizeCueText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
}
