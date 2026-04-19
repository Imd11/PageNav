import type {
  NotebookLmNotebookSummary,
  NotebookLmTarget,
  PreparedPageSource,
} from '../shared/types';

const NOTEBOOKLM_ORIGIN = 'https://notebooklm.google.com';
const NOTEBOOKLM_BATCH_URL = `${NOTEBOOKLM_ORIGIN}/_/LabsTailwindUi/data/batchexecute`;
const NOTEBOOKLM_UPLOAD_URL = `${NOTEBOOKLM_ORIGIN}/upload/_/`;

const LIST_NOTEBOOKS_RPC_ID = 'wXbhsf';
const CREATE_NOTEBOOK_RPC_ID = 'CCqFvf';
const REGISTER_UPLOAD_SOURCE_RPC_ID = 'o4cbdc';
const POLL_NOTEBOOK_SOURCES_RPC_ID = 'rLM1Ne';

interface NotebookLmContext {
  actionToken: string;
  authUser: string | null;
  buildToken: string;
}

type UploadAttempt = {
  fileName: string;
  mimeType: string;
  content: string;
};

type UploadScriptResult = {
  success: boolean;
  error?: string;
  shouldRetryAsPlainText?: boolean;
  verified?: boolean;
};

export async function listNotebookLmNotebooks(): Promise<NotebookLmNotebookSummary[]> {
  const context = await getNotebookLmContext();
  return fetchNotebookLmNotebookList(context);
}

export async function sendPreparedSourceToNotebookLm(
  target: NotebookLmTarget,
  source: PreparedPageSource
): Promise<{ notebookId: string; notebookUrl: string }> {
  const context = await getNotebookLmContext();
  const notebookId =
    target.mode === 'existing'
      ? target.notebookId
      : await createNotebookLmNotebook(context, target.notebookTitle?.trim() || source.title);
  const notebookUrl = buildNotebookLmNotebookUrl(notebookId, context.authUser);
  const tabPromise = openNotebookLmTab(notebookUrl);
  let apiError: Error | null = null;

  try {
    await uploadSourceToNotebookLmApi(context, notebookId, source);
  } catch (error) {
    apiError = error instanceof Error ? error : new Error(String(error));
    const tabId = await tabPromise;
    try {
      await uploadSourceToNotebookLmTab(tabId, source);
    } catch (fallbackError) {
      const fallbackMessage =
        fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      const apiMessage = apiError.message;
      throw new Error(`NotebookLM upload failed. API path: ${apiMessage}. UI fallback: ${fallbackMessage}`);
    }
  }

  const tabId = await tabPromise;
  await chrome.tabs.update(tabId, { active: true });

  return {
    notebookId,
    notebookUrl,
  };
}

async function getNotebookLmContext(): Promise<NotebookLmContext> {
  const homepageUrl = buildNotebookLmNotebookUrl('', null).replace(/\/notebook\/$/, '/');
  let response: Response;

  try {
    response = await fetch(homepageUrl, {
      credentials: 'include',
      redirect: 'error',
    });
  } catch {
    throw new Error('Please sign in to NotebookLM before sending this page.');
  }

  if (!response.ok) {
    throw new Error('Please sign in to NotebookLM before sending this page.');
  }

  const html = await response.text();
  const buildToken = extractNotebookLmToken('cfb2h', html);
  const actionToken = extractNotebookLmToken('SNlM0e', html);

  if (!buildToken || !actionToken) {
    throw new Error('NotebookLM authorization tokens were not found.');
  }

  return {
    actionToken,
    authUser: '0',
    buildToken,
  };
}

async function fetchNotebookLmNotebookList(
  context: NotebookLmContext
): Promise<NotebookLmNotebookSummary[]> {
  const text = await postNotebookLmBatchExecute({
    context,
    payload: [null, 1, null, [2]],
    rpcId: LIST_NOTEBOOKS_RPC_ID,
    sourcePath: '/',
  });

  const outerPayload = parseBatchExecuteEnvelope(text);
  const innerJson = outerPayload?.[0]?.[2];
  const rawNotebooks = safeJsonParse<unknown[][]>(innerJson)?.[0];

  if (!Array.isArray(rawNotebooks)) {
    return [];
  }

  return rawNotebooks
    .filter((entry): entry is unknown[] => Array.isArray(entry) && entry.length >= 3)
    .filter((entry) => {
      const status = entry[5];
      return !(Array.isArray(status) && status[0] === 3);
    })
    .map((entry) => {
      const name = typeof entry[0] === 'string' && entry[0].trim() ? entry[0].trim() : 'Untitled notebook';
      const sourceList = Array.isArray(entry[1]) ? entry[1] : [];
      const id = typeof entry[2] === 'string' ? entry[2] : '';
      const emoji = typeof entry[3] === 'string' && entry[3] ? entry[3] : '📔';

      return {
        id,
        name,
        sources: sourceList.length,
        emoji,
      };
    })
    .filter((entry) => entry.id)
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function createNotebookLmNotebook(
  context: NotebookLmContext,
  title: string
): Promise<string> {
  const text = await postNotebookLmBatchExecute({
    context,
    payload: [title],
    rpcId: CREATE_NOTEBOOK_RPC_ID,
    sourcePath: '/',
  });
  const matches =
    text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) || [];

  if (!matches[0]) {
    throw new Error('NotebookLM did not return a notebook id.');
  }

  return matches[0];
}

async function postNotebookLmBatchExecute({
  context,
  payload,
  rpcId,
  sourcePath,
}: {
  context: NotebookLmContext;
  payload: unknown;
  rpcId: string;
  sourcePath: string;
}): Promise<string> {
  const params = new URLSearchParams();
  params.append('rpcids', rpcId);
  params.append('source-path', sourcePath);
  params.append('bl', context.buildToken);
  params.append('_reqid', String(Math.floor(Math.random() * 900000) + 100000));
  params.append('rt', 'c');

  if (context.authUser) {
    params.append('authuser', context.authUser);
  }

  const response = await fetch(`${NOTEBOOKLM_BATCH_URL}?${params.toString()}`, {
    body: new URLSearchParams({
      'f.req': JSON.stringify([[[rpcId, JSON.stringify(payload), null, 'generic']]]),
      at: context.actionToken,
    }).toString(),
    credentials: 'include',
    headers: new Headers({
      'Content-Type': 'application/x-www-form-urlencoded',
    }),
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`NotebookLM request failed (${response.status} ${response.statusText}).`);
  }

  return response.text();
}

function parseBatchExecuteEnvelope(text: string): unknown[][] {
  const payloadLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('[['));

  if (!payloadLine) {
    throw new Error('NotebookLM returned an unexpected response payload.');
  }

  return safeJsonParse<unknown[][]>(payloadLine) || [];
}

function safeJsonParse<T>(input: unknown): T | null {
  if (typeof input !== 'string' || !input.trim()) {
    return null;
  }

  try {
    return JSON.parse(input) as T;
  } catch {
    return null;
  }
}

function extractNotebookLmToken(name: string, html: string): string | null {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`"${escapedName}"\\s*:\\s*"([^"]+)"`),
    new RegExp(`'${escapedName}'\\s*:\\s*'([^']+)'`),
    new RegExp(`${escapedName}[^\\n]{0,80}?"([^"]+)"`),
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

function buildNotebookLmNotebookUrl(notebookId: string, authUser: string | null): string {
  const baseUrl = notebookId
    ? `${NOTEBOOKLM_ORIGIN}/notebook/${notebookId}`
    : `${NOTEBOOKLM_ORIGIN}/`;

  if (!authUser) {
    return baseUrl;
  }

  const url = new URL(baseUrl);
  url.searchParams.set('authuser', authUser);
  return url.toString();
}

async function openNotebookLmTab(url: string): Promise<number> {
  const existingTabs = await chrome.tabs.query({ url: `${NOTEBOOKLM_ORIGIN}/*` });
  const reusableTab = existingTabs.find((tab) => tab.id && !tab.active);
  const tab = reusableTab?.id
    ? await chrome.tabs.update(reusableTab.id, {
        active: false,
        url,
      })
    : await chrome.tabs.create({
        active: false,
        url,
      });

  if (!tab.id) {
    throw new Error('Unable to open NotebookLM.');
  }

  await waitForNotebookLmReady(tab.id, url);
  return tab.id;
}

async function waitForNotebookLmReady(tabId: number, url: string): Promise<void> {
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    const currentTab = await chrome.tabs.get(tabId);
    if (currentTab.url?.startsWith(url)) {
      try {
        const executionResults = await chrome.scripting.executeScript({
          func: () => document.readyState !== 'loading' && !!document.body,
          target: { tabId },
        });
        if (executionResults[0]?.result) {
          return;
        }
      } catch {
        // The page is still navigating; keep polling until the DOM becomes interactive.
      }
    }

    await delay(150);
  }

  throw new Error('NotebookLM did not become ready in time.');
}

async function uploadSourceToNotebookLmTab(
  tabId: number,
  source: PreparedPageSource
): Promise<void> {
  const markdownAttempt = buildMarkdownUploadAttempt(source);
  const markdownResult = await executeUploadAttempt(tabId, markdownAttempt);
  if (markdownResult?.success) {
    return;
  }

  if (markdownResult?.shouldRetryAsPlainText) {
    const plainTextResult = await executeUploadAttempt(tabId, buildPlainTextUploadAttempt(source));
    if (plainTextResult?.success) {
      return;
    }

    throw new Error(plainTextResult?.error || markdownResult.error || 'NotebookLM upload failed.');
  }

  throw new Error(markdownResult?.error || 'NotebookLM upload failed.');
}

async function uploadSourceToNotebookLmApi(
  context: NotebookLmContext,
  notebookId: string,
  source: PreparedPageSource
): Promise<void> {
  const attempts = [buildPlainTextUploadAttempt(source), buildMarkdownUploadAttempt(source)];
  const errors: string[] = [];

  for (const attempt of attempts) {
    try {
      await uploadSourceAttemptToNotebookLmApi(context, notebookId, attempt);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${attempt.fileName}: ${message}`);
    }
  }

  throw new Error(errors.join(' | ') || 'NotebookLM API upload failed.');
}

async function uploadSourceAttemptToNotebookLmApi(
  context: NotebookLmContext,
  notebookId: string,
  attempt: UploadAttempt
): Promise<void> {
  const sourceId = await registerNotebookLmUploadSource(context, notebookId, attempt.fileName);
  const uploadUrl = await startNotebookLmResumableUpload(context, notebookId, sourceId, attempt);

  await finalizeNotebookLmResumableUpload(context, uploadUrl, attempt);
  await waitForNotebookLmSourceReady(context, notebookId, sourceId, attempt.fileName);
}

async function registerNotebookLmUploadSource(
  context: NotebookLmContext,
  notebookId: string,
  fileName: string
): Promise<string> {
  const text = await postNotebookLmBatchExecute({
    context,
    payload: [[[fileName]], notebookId, [2], [1, null, null, null, null, null, null, null, null, null, [1]]],
    rpcId: REGISTER_UPLOAD_SOURCE_RPC_ID,
    sourcePath: buildNotebookLmSourcePath(notebookId),
  });
  const outerPayload = parseBatchExecuteEnvelope(text);
  const innerJson = outerPayload?.[0]?.[2];
  const rawPayload = safeJsonParse<unknown>(innerJson);
  const record = findNotebookLmSourceRecord(rawPayload, fileName);

  if (!record) {
    throw new Error('NotebookLM did not register an upload source.');
  }

  return record.id;
}

async function startNotebookLmResumableUpload(
  context: NotebookLmContext,
  notebookId: string,
  sourceId: string,
  attempt: UploadAttempt
): Promise<string> {
  const authUser = getNotebookLmAuthUser(context);
  const contentLength = new TextEncoder().encode(attempt.content).byteLength;
  const response = await fetch(`${NOTEBOOKLM_UPLOAD_URL}?authuser=${encodeURIComponent(authUser)}`, {
    body: JSON.stringify({
      PROJECT_ID: notebookId,
      SOURCE_ID: sourceId,
      SOURCE_NAME: attempt.fileName,
    }),
    credentials: 'include',
    headers: new Headers({
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'x-goog-authuser': authUser,
      'x-goog-upload-command': 'start',
      'x-goog-upload-header-content-length': String(contentLength),
      'x-goog-upload-protocol': 'resumable',
    }),
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`NotebookLM upload init failed (${response.status} ${response.statusText}).`);
  }

  const uploadUrl =
    response.headers.get('x-goog-upload-url') || response.headers.get('x-goog-upload-control-url');

  if (!uploadUrl) {
    throw new Error('NotebookLM did not return a resumable upload url.');
  }

  return uploadUrl;
}

async function finalizeNotebookLmResumableUpload(
  context: NotebookLmContext,
  uploadUrl: string,
  attempt: UploadAttempt
): Promise<void> {
  const authUser = getNotebookLmAuthUser(context);
  const response = await fetch(uploadUrl, {
    body: attempt.content,
    credentials: 'include',
    headers: new Headers({
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      'x-goog-authuser': authUser,
      'x-goog-upload-command': 'upload, finalize',
      'x-goog-upload-offset': '0',
    }),
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`NotebookLM upload finalize failed (${response.status} ${response.statusText}).`);
  }

  const uploadStatus = response.headers.get('x-goog-upload-status');
  if (uploadStatus && uploadStatus !== 'final') {
    throw new Error(`NotebookLM upload did not finalize (status: ${uploadStatus}).`);
  }
}

async function waitForNotebookLmSourceReady(
  context: NotebookLmContext,
  notebookId: string,
  sourceId: string,
  fileName: string
): Promise<void> {
  const deadline = Date.now() + 30000;

  while (Date.now() < deadline) {
    const text = await postNotebookLmBatchExecute({
      context,
      payload: [notebookId, null, [2], null, 1],
      rpcId: POLL_NOTEBOOK_SOURCES_RPC_ID,
      sourcePath: buildNotebookLmSourcePath(notebookId),
    });
    const outerPayload = parseBatchExecuteEnvelope(text);
    const innerJson = outerPayload?.[0]?.[2];
    const rawPayload = safeJsonParse<unknown>(innerJson);
    const record = findNotebookLmSourceRecord(rawPayload, fileName, sourceId);

    if (record?.statusCode === 2) {
      return;
    }

    await delay(800);
  }

  throw new Error('NotebookLM source processing timed out.');
}

type NotebookLmSourceRecord = {
  id: string;
  fileName: string;
  statusCode: number | null;
};

function findNotebookLmSourceRecord(
  payload: unknown,
  fileName: string,
  sourceId?: string
): NotebookLmSourceRecord | null {
  if (!Array.isArray(payload)) {
    return null;
  }

  for (const item of payload) {
    const directRecord = parseNotebookLmSourceRecord(item);
    if (
      directRecord &&
      directRecord.fileName === fileName &&
      (!sourceId || directRecord.id === sourceId)
    ) {
      return directRecord;
    }

    const nestedRecord = findNotebookLmSourceRecord(item, fileName, sourceId);
    if (nestedRecord) {
      return nestedRecord;
    }
  }

  return null;
}

function parseNotebookLmSourceRecord(value: unknown): NotebookLmSourceRecord | null {
  if (!Array.isArray(value) || value.length < 3) {
    return null;
  }

  const sourceIdContainer = value[0];
  const rawFileName = value[1];

  if (
    !Array.isArray(sourceIdContainer) ||
    typeof sourceIdContainer[0] !== 'string' ||
    typeof rawFileName !== 'string'
  ) {
    return null;
  }

  const statusCandidate = value[3];
  const statusCode =
    Array.isArray(statusCandidate) && typeof statusCandidate[1] === 'number'
      ? statusCandidate[1]
      : null;

  return {
    fileName: rawFileName,
    id: sourceIdContainer[0],
    statusCode,
  };
}

function getNotebookLmAuthUser(context: NotebookLmContext): string {
  return context.authUser?.trim() || '0';
}

function buildNotebookLmSourcePath(notebookId: string): string {
  return `/notebook/${notebookId}`;
}

async function executeUploadAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceInNotebookPage,
    target: { tabId },
  });

  return executionResults[0]?.result as UploadScriptResult | undefined;
}

function buildMarkdownUploadAttempt(source: PreparedPageSource): UploadAttempt {
  const normalizedName = source.fileName.endsWith('.md') ? source.fileName : `${source.fileName}.md`;
  return {
    content: source.markdown,
    fileName: normalizedName,
    mimeType: 'text/markdown',
  };
}

function buildPlainTextUploadAttempt(source: PreparedPageSource): UploadAttempt {
  const normalizedName = source.fileName.endsWith('.md') ? source.fileName : `${source.fileName}.md`;
  return {
    content: source.textContent || source.markdown,
    fileName: normalizedName.replace(/\.md$/i, '.txt'),
    mimeType: 'text/plain',
  };
}

async function uploadPreparedSourceInNotebookPage(attempt: UploadAttempt): Promise<UploadScriptResult> {
  try {
    const addSourceTerms = [
    'add source',
    'add sources',
    'source',
    'attach',
    'new source',
    '添加来源',
    '新增来源',
    'ソースを追加',
    'quelle',
    'ajouter',
  ];
  const uploadFileTerms = [
    'upload file',
    'upload files',
    'upload source',
    'file upload',
    'upload',
    'files',
    'documents',
    'document',
    '文档',
    '文件',
    '上传文件',
    '上傳文件',
    '上传文档',
    '上傳文檔',
    '上传',
    '上傳',
    'ファイル',
    'datei',
    'téléverser',
  ];
  const verificationTerms = [
    attempt.fileName.toLowerCase(),
    attempt.fileName.replace(/\.[^.]+$/, '').toLowerCase(),
  ].filter(Boolean);
  const closeTerms = ['close', '关闭', '關閉', 'cerrar', 'schließen'];
  const uploadFailureTerms = [
    'upload failed',
    'failed to upload',
    'couldn’t upload',
    "couldn't upload",
    'not supported',
    'unsupported',
    'invalid file',
    'problem uploading',
    '上传失败',
    '无法上传',
    '不支持',
    '檔案無法上傳',
  ];
  const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const collectDeepElements = (root: ParentNode): Element[] => {
    const elements = Array.from(root.querySelectorAll('*'));
    const shadowElements = elements.flatMap((element) =>
      element.shadowRoot ? collectDeepElements(element.shadowRoot) : []
    );
    return [...elements, ...shadowElements];
  };

  const describeElement = (element: Element): string =>
    [
      element.textContent || '',
      element.getAttribute('aria-label') || '',
      element.getAttribute('title') || '',
      element.getAttribute('data-tooltip') || '',
      element.getAttribute('data-test-id') || '',
    ]
      .join(' ')
      .toLowerCase();

  const normalizeText = (value: string | null | undefined): string =>
    (value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const isElementVisible = (element: Element): boolean => {
    if (!(element instanceof HTMLElement)) {
      return false;
    }

    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const getDialogRoots = (): ParentNode[] => {
    const dialogs = collectDeepElements(document).filter((element) => {
      if (!(element instanceof HTMLElement)) {
        return false;
      }

      return (
        element.getAttribute('role') === 'dialog' ||
        element.getAttribute('aria-modal') === 'true' ||
        element.tagName === 'DIALOG'
      );
    });

    return dialogs.filter(isElementVisible).length > 0
      ? dialogs.filter(isElementVisible)
      : dialogs.length > 0
        ? dialogs
        : [document];
  };

  const getTopDialogRoot = (): ParentNode | null => {
    const dialogs = getDialogRoots().filter((root): root is HTMLElement => root instanceof HTMLElement);
    return dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;
  };

  const waitFor = async <T>(
    readValue: () => T | null,
    timeoutMs: number,
    intervalMs = 100
  ): Promise<T | null> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = readValue();
      if (value) {
        return value;
      }
      await delay(intervalMs);
    }
    return null;
  };

  const findUploadInput = (root: ParentNode = document): HTMLInputElement | null => {
    const inputs = collectDeepElements(root).filter(
      (element): element is HTMLInputElement =>
        element instanceof HTMLInputElement && element.type === 'file' && !element.disabled
    );

    return (
      inputs.find((input) => {
        const accept = (input.getAttribute('accept') || '').toLowerCase();
        return !accept || /markdown|text|txt|doc|pdf|application\//.test(accept);
      }) || inputs[0] || null
    );
  };

  const getPageText = (): string => document.body?.innerText?.toLowerCase() || '';

  const getSourceListSnapshot = (): { checkboxCount: number; verificationHits: number } => {
    const checkboxCount = collectDeepElements(document).filter((element) => {
      if (!isElementVisible(element)) {
        return false;
      }
      return (
        (element instanceof HTMLInputElement && element.type === 'checkbox') ||
        element.getAttribute('role') === 'checkbox'
      );
    }).length;

    return {
      checkboxCount,
      verificationHits: countVerificationHits(),
    };
  };

  const countOccurrences = (haystack: string, needle: string): number => {
    if (!needle) {
      return 0;
    }
    let count = 0;
    let index = haystack.indexOf(needle);
    while (index !== -1) {
      count += 1;
      index = haystack.indexOf(needle, index + needle.length);
    }
    return count;
  };

  const getClickableTarget = (element: Element, boundaryRoot: ParentNode): HTMLElement | null => {
    let current: HTMLElement | null = element instanceof HTMLElement ? element : null;
    const stopAt = boundaryRoot instanceof HTMLElement ? boundaryRoot.parentElement : null;

    while (current && current !== stopAt) {
      if (!isElementVisible(current)) {
        current = current.parentElement;
        continue;
      }

      if (current.hasAttribute('disabled') || current.getAttribute('aria-disabled') === 'true') {
        current = current.parentElement;
        continue;
      }

      const role = normalizeText(current.getAttribute('role'));
      const tabIndex = current.getAttribute('tabindex');
      const hasClickHandler =
        typeof (current as HTMLElement & { onclick?: unknown }).onclick === 'function' ||
        current.hasAttribute('jsaction') ||
        current.hasAttribute('data-action') ||
        current.hasAttribute('ng-click');
      const isSemanticallyInteractive =
        current instanceof HTMLButtonElement ||
        current instanceof HTMLAnchorElement ||
        current instanceof HTMLLabelElement ||
        role === 'button' ||
        role === 'menuitem' ||
        role === 'option' ||
        role === 'link' ||
        role === 'tab' ||
        tabIndex === '0' ||
        tabIndex === '-1' ||
        hasClickHandler ||
        window.getComputedStyle(current).cursor === 'pointer';

      if (isSemanticallyInteractive) {
        return current;
      }

      current = current.parentElement;
    }

    return null;
  };

  const findClickableByTerms = (
    terms: string[],
    options: {
      exact?: boolean;
      preferDialogs?: boolean;
      root?: ParentNode | null;
    } = {}
  ): HTMLElement | null => {
    const roots = options.root
      ? [options.root]
      : options.preferDialogs
        ? getDialogRoots()
        : [document, ...getDialogRoots()];

    for (const root of roots) {
      const candidates = collectDeepElements(root).filter((element) => {
        if (!(element instanceof HTMLElement)) {
          return false;
        }

        if (!isElementVisible(element)) {
          return false;
        }

        if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') {
          return false;
        }

        const descriptor = normalizeText(describeElement(element));
        if (
          !terms.some((term) => {
            const normalizedTerm = normalizeText(term);
            return options.exact ? descriptor === normalizedTerm : descriptor.includes(normalizedTerm);
          })
        ) {
          return false;
        }

        return !!getClickableTarget(element, root);
      });

      for (const candidate of candidates) {
        const clickableTarget = getClickableTarget(candidate, root);
        if (clickableTarget) {
          return clickableTarget;
        }
      }
    }

    return null;
  };

    const clickElement = (element: HTMLElement | null): boolean => {
      if (!element) {
        return false;
      }

      const rect = element.getBoundingClientRect();
      const clientX = rect.left + Math.max(1, Math.min(rect.width - 1, rect.width / 2 || 1));
      const clientY = rect.top + Math.max(1, Math.min(rect.height - 1, rect.height / 2 || 1));
      const eventInit: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        composed: true,
        view: window,
      };

      element.focus?.();
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new MouseEvent('mousedown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
      element.dispatchEvent(new MouseEvent('mouseup', eventInit));
      element.dispatchEvent(new MouseEvent('click', eventInit));
      return true;
    };

  const openAddSourceDialog = async (): Promise<ParentNode | null> => {
    const existingDialog = getTopDialogRoot();
    if (existingDialog) {
      return existingDialog;
    }

    const addSourceButton =
      findClickableByTerms(addSourceTerms, { exact: true }) ||
      findClickableByTerms(addSourceTerms);

    if (!clickElement(addSourceButton)) {
      return null;
    }

    return waitFor(getTopDialogRoot, 1800, 100);
  };

  const openUploadFileInputStructured = async (): Promise<HTMLInputElement | null> => {
    let input = findUploadInput();
    if (input) {
      return input;
    }

    const dialogRoot = await openAddSourceDialog();
    if (!dialogRoot) {
      return null;
    }

    input = findUploadInput(dialogRoot);
    if (input) {
      return input;
    }

    const uploadFileButton =
      findClickableByTerms(uploadFileTerms, { exact: true, root: dialogRoot }) ||
      findClickableByTerms(uploadFileTerms, { root: dialogRoot });

    if (!clickElement(uploadFileButton)) {
      return null;
    }

    return waitFor(() => findUploadInput(dialogRoot), 2200, 100);
  };

  const advanceLegacyUploadFlow = async (): Promise<HTMLInputElement | null> => {
    let input = findUploadInput();
    if (input) {
      return input;
    }

    clickElement(findClickableByTerms(addSourceTerms));
    input = await waitFor(findUploadInput, 1200);
    if (input) {
      return input;
    }

    clickElement(
      findClickableByTerms(uploadFileTerms, { preferDialogs: true }) || findClickableByTerms(uploadFileTerms)
    );
    return waitFor(findUploadInput, 1500);
  };

  const assignFile = (input: HTMLInputElement) => {
    const file = new File([attempt.content], attempt.fileName, {
      type: attempt.mimeType,
      lastModified: Date.now(),
    });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const countVerificationHits = (): number => {
    const pageText = getPageText();
    return verificationTerms.reduce((count, term) => count + countOccurrences(pageText, term), 0);
  };

  const getUploadFailureMessage = (): string | null => {
    const pageText = getPageText();
    const term = uploadFailureTerms.find((candidate) => pageText.includes(candidate));
    if (!term) {
      return null;
    }
    return `NotebookLM rejected the uploaded source (${attempt.fileName}).`;
  };

  const closeUploadModalIfOpen = (): void => {
    clickElement(findClickableByTerms(closeTerms, { preferDialogs: true }));
  };

  const waitForUploadOutcome = async (
    baselineSnapshot: { checkboxCount: number; verificationHits: number },
    timeoutMs: number
  ): Promise<UploadScriptResult> =>
    new Promise((resolve) => {
      let settled = false;
      let intervalId = 0;
      let timeoutId = 0;
      let observer: MutationObserver | null = null;

      const finish = (result: UploadScriptResult) => {
        if (settled) {
          return;
        }
        settled = true;
        if (observer) {
          observer.disconnect();
        }
        if (intervalId) {
          window.clearInterval(intervalId);
        }
        if (timeoutId) {
          window.clearTimeout(timeoutId);
        }
        resolve(result);
      };

      const evaluate = () => {
        const failureMessage = getUploadFailureMessage();
        if (failureMessage) {
          finish({
            error: failureMessage,
            shouldRetryAsPlainText: attempt.mimeType === 'text/markdown',
            success: false,
            verified: false,
          });
          return;
        }

        const currentSnapshot = getSourceListSnapshot();
        if (
          currentSnapshot.verificationHits > baselineSnapshot.verificationHits ||
          currentSnapshot.checkboxCount > baselineSnapshot.checkboxCount
        ) {
          finish({ success: true, verified: true });
        }
      };

      observer = new MutationObserver(evaluate);
      observer.observe(document.body, {
        characterData: true,
        childList: true,
        subtree: true,
      });

      intervalId = window.setInterval(evaluate, 200);
      timeoutId = window.setTimeout(() => {
        finish({
          error: `NotebookLM did not confirm the uploaded source (${attempt.fileName}).`,
          success: false,
          verified: false,
        });
      }, timeoutMs);

      evaluate();
    });

  const attemptUpload = async (
    resolver: () => Promise<HTMLInputElement | null>,
    timeoutMs: number
  ): Promise<UploadScriptResult> => {
    const input = await resolver();
    if (!input) {
      return {
        success: false,
        error: 'NotebookLM upload input was not found.',
      };
    }

    const baselineSnapshot = getSourceListSnapshot();
    assignFile(input);
    return waitForUploadOutcome(baselineSnapshot, timeoutMs);
  };

    const structuredResult = await attemptUpload(openUploadFileInputStructured, 9000);
    if (structuredResult.success || structuredResult.shouldRetryAsPlainText) {
      return structuredResult;
    }

    closeUploadModalIfOpen();
    const legacyResult = await attemptUpload(advanceLegacyUploadFlow, 9000);
    if (legacyResult.success || legacyResult.shouldRetryAsPlainText) {
      return legacyResult;
    }

    if (structuredResult.error && legacyResult.error && structuredResult.error !== legacyResult.error) {
      return {
        success: false,
        error: `${structuredResult.error} ${legacyResult.error}`,
      };
    }

    return legacyResult.error ? legacyResult : structuredResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `NotebookLM upload automation crashed: ${message}`,
    };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
