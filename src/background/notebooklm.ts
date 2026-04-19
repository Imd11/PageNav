import type {
  NotebookLmNotebookSummary,
  NotebookLmTarget,
  PreparedPageSource,
} from '../shared/types';

const NOTEBOOKLM_ORIGIN = 'https://notebooklm.google.com';
const NOTEBOOKLM_BATCH_URL = `${NOTEBOOKLM_ORIGIN}/_/LabsTailwindUi/data/batchexecute`;

const LIST_NOTEBOOKS_RPC_ID = 'wXbhsf';
const CREATE_NOTEBOOK_RPC_ID = 'CCqFvf';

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
  const tabId = await openNotebookLmTab(notebookUrl);

  await uploadSourceToNotebookLmTab(tabId, source);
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
    authUser: null,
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

  await waitForTabLoad(tab.id, url);
  return tab.id;
}

async function waitForTabLoad(tabId: number, url: string): Promise<void> {
  const currentTab = await chrome.tabs.get(tabId);
  if (currentTab.status === 'complete' && currentTab.url?.startsWith(url)) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('NotebookLM tab did not finish loading.'));
    }, 30000);

    const listener = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      updatedTab: chrome.tabs.Tab
    ) => {
      if (updatedTabId !== tabId) {
        return;
      }

      if (changeInfo.status === 'complete' && updatedTab.url?.startsWith(url)) {
        clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function uploadSourceToNotebookLmTab(
  tabId: number,
  source: PreparedPageSource
): Promise<void> {
  const attempts = buildUploadAttempts(source);
  let lastError = 'NotebookLM upload failed.';

  for (const attempt of attempts) {
    const executionResults = await chrome.scripting.executeScript({
      args: [attempt],
      func: uploadPreparedSourceInNotebookPage,
      target: { tabId },
    });
    const result = executionResults[0]?.result as UploadScriptResult | undefined;

    if (result?.success) {
      return;
    }

    lastError = result?.error || lastError;
  }

  throw new Error(lastError);
}

function buildUploadAttempts(source: PreparedPageSource): UploadAttempt[] {
  const normalizedName = source.fileName.endsWith('.md') ? source.fileName : `${source.fileName}.md`;
  const plainTextName = normalizedName.replace(/\.md$/i, '.txt');

  return [
    {
      content: source.markdown,
      fileName: normalizedName,
      mimeType: 'text/markdown',
    },
    {
      content: source.textContent || source.markdown,
      fileName: plainTextName,
      mimeType: 'text/plain',
    },
  ];
}

async function uploadPreparedSourceInNotebookPage(attempt: UploadAttempt): Promise<UploadScriptResult> {
  const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
  const addSourceTerms = [
    'add source',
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

    return dialogs.length > 0 ? dialogs : [document];
  };

  const findUploadInput = (): HTMLInputElement | null => {
    const inputs = collectDeepElements(document).filter(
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

  const findClickableByTerms = (terms: string[], preferDialogs = false): HTMLElement | null => {
    const roots = preferDialogs ? getDialogRoots() : [document, ...getDialogRoots()];

    for (const root of roots) {
      const candidates = collectDeepElements(root).filter((element) => {
        if (!(element instanceof HTMLElement)) {
          return false;
        }

        if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') {
          return false;
        }

        if (
          !(
            element instanceof HTMLButtonElement ||
            element.getAttribute('role') === 'button' ||
            element.tagName === 'LABEL'
          )
        ) {
          return false;
        }

        const descriptor = describeElement(element);
        return terms.some((term) => descriptor.includes(term));
      });

      if (candidates[0] instanceof HTMLElement) {
        return candidates[0];
      }
    }

    return null;
  };

  const clickElement = (element: HTMLElement | null): boolean => {
    if (!element) {
      return false;
    }

    element.click();
    return true;
  };

  const advanceUploadFlow = async (): Promise<HTMLInputElement | null> => {
    let input = findUploadInput();
    if (input) {
      return input;
    }

    clickElement(findClickableByTerms(addSourceTerms));
    await delay(500);

    input = findUploadInput();
    if (input) {
      return input;
    }

    clickElement(findClickableByTerms(uploadFileTerms, true) || findClickableByTerms(uploadFileTerms));
    await delay(700);

    input = findUploadInput();
    if (input) {
      return input;
    }

    clickElement(findClickableByTerms(addSourceTerms));
    await delay(400);
    clickElement(findClickableByTerms(uploadFileTerms, true) || findClickableByTerms(uploadFileTerms));
    await delay(700);
    return findUploadInput();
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

  const findVerificationHit = (): boolean => {
    const pageText = document.body?.innerText?.toLowerCase() || '';
    return verificationTerms.some((term) => term && pageText.includes(term));
  };

  const closeUploadModalIfOpen = (): void => {
    const closeTerms = ['close', '关闭', '關閉', 'cerrar', 'schließen'];
    clickElement(findClickableByTerms(closeTerms, true));
  };

  for (let attemptIndex = 0; attemptIndex < 8; attemptIndex += 1) {
    let input = await advanceUploadFlow();
    if (!input) {
      await delay(500);
      input = await advanceUploadFlow();
    }

    if (!input) {
      continue;
    }

    assignFile(input);

    for (let poll = 0; poll < 25; poll += 1) {
      if (findVerificationHit()) {
        return { success: true, verified: true };
      }
      await delay(800);
    }

    closeUploadModalIfOpen();
    return {
      success: false,
      error: `NotebookLM did not confirm the uploaded source (${attempt.fileName}).`,
      verified: false,
    };
  }

  return {
    success: false,
    error: 'NotebookLM upload input was not found.',
  };
}
