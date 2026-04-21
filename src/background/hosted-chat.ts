import type { HostedChatTarget, PreparedPageSource } from '../shared/types';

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

type HostedChatProtocolResult = {
  success: boolean;
  url?: string;
  error?: string;
};

type HostedChatPageConfig = {
  attachTerms: string[];
  composerTerms: string[];
  fileMenuTerms: string[];
  failureTerms: string[];
  productName: string;
  signInTerms: string[];
};

type HostedChatConfig = {
  allowedOrigins: string[];
  page: HostedChatPageConfig;
  popupAllowedOrigins?: string[];
  popupUrlPatterns?: string[];
  productName: string;
  startUrl: string;
  urlPatterns: string[];
};

const HOSTED_CHAT_CONFIG: Record<HostedChatTarget, HostedChatConfig> = {
  chatgpt: {
    allowedOrigins: ['https://chatgpt.com', 'https://chat.openai.com'],
    page: {
      attachTerms: [
        'attach',
        'attach files',
        'add photos & files',
        'add photos and files',
        'upload from your computer',
        'upload files',
        'upload file',
        'plus',
        '附件',
        '附加文件',
        '上传文件',
        '添加文件',
      ],
      composerTerms: ['ask anything', 'message chatgpt', '给 chatgpt 发送消息', '询问任何问题'],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'couldn’t upload',
        "couldn't upload",
        'unsupported file',
        'error uploading',
        '上传失败',
        '不支持',
      ],
      fileMenuTerms: [
        'upload from computer',
        'upload file',
        'upload files',
        'browse files',
        'files',
        'documents',
        '从电脑上传',
        '从计算机上传',
        '上传文件',
      ],
      productName: 'ChatGPT',
      signInTerms: ['log in', 'sign up', 'continue with google', '登录', '登入'],
    },
    productName: 'ChatGPT',
    startUrl: 'https://chatgpt.com/',
    urlPatterns: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  },
  claude: {
    allowedOrigins: ['https://claude.ai'],
    page: {
      attachTerms: [
        'attach',
        'attach file',
        'attach files',
        'upload file',
        'upload files',
        'plus',
        '添加文件',
        '上传文件',
      ],
      composerTerms: [
        'talk to claude',
        'message claude',
        'ask anything',
        '询问 claude',
        '给 claude 发送消息',
        '向 claude 发送消息',
      ],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'unsupported',
        'not supported',
        'too large',
        '上传失败',
        '不支持',
        '文件过大',
      ],
      fileMenuTerms: [
        'upload file',
        'upload files',
        'from computer',
        'device',
        'browse files',
        '上传文件',
        '从设备上传',
        '从电脑上传',
      ],
      productName: 'Claude',
      signInTerms: ['sign in', 'log in', 'continue with google', 'continue with email', '登录', '登入'],
    },
    productName: 'Claude',
    startUrl: 'https://claude.ai/new',
    urlPatterns: ['https://claude.ai/*'],
  },
  grok: {
    allowedOrigins: ['https://grok.com'],
    page: {
      attachTerms: [
        'attach',
        'attach file',
        'attach files',
        'upload file',
        'upload files',
        'plus',
        'add files',
        '添加文件',
        '上传文件',
      ],
      composerTerms: [
        'ask anything',
        'ask grok',
        'message grok',
        'talk to grok',
        'what do you want',
        '向 grok 提问',
        '给 grok 发送消息',
      ],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'unsupported',
        'not supported',
        'too large',
        '上传失败',
        '不支持',
        '文件过大',
      ],
      fileMenuTerms: [
        'upload file',
        'upload files',
        'browse files',
        'from computer',
        'device',
        '上传文件',
        '从设备上传',
        '从电脑上传',
      ],
      productName: 'Grok',
      signInTerms: ['sign in', 'log in', 'continue with google', 'continue with x', '登录', '登入'],
    },
    productName: 'Grok',
    startUrl: 'https://grok.com/',
    urlPatterns: ['https://grok.com/*'],
  },
  gemini: {
    allowedOrigins: ['https://gemini.google.com'],
    page: {
      attachTerms: [
        'add files',
        'upload file',
        'upload files',
        'plus',
        'insert assets',
        'attachments',
        '附件',
        '上传文件',
        '添加文件',
      ],
      composerTerms: [
        'ask gemini',
        'enter a prompt here',
        '问问 gemini',
        '问问gemini',
        '输入提示',
        '向 gemini 提问',
      ],
      failureTerms: [
        'upload failed',
        'failed to upload',
        'unsupported',
        'not supported',
        'too large',
        '上传失败',
        '不支持',
        '文件过大',
      ],
      fileMenuTerms: [
        'upload from computer',
        'upload file',
        'upload files',
        'browse',
        'computer',
        'device',
        '从计算机上传',
        '从设备上传',
        '上传文件',
      ],
      productName: 'Gemini',
      signInTerms: ['sign in', 'log in', '登录', '登入'],
    },
    popupAllowedOrigins: ['https://one.google.com', 'https://accounts.google.com'],
    popupUrlPatterns: ['https://one.google.com/*', 'https://accounts.google.com/*'],
    productName: 'Gemini',
    startUrl: 'https://gemini.google.com/app',
    urlPatterns: ['https://gemini.google.com/*'],
  },
};

export async function sendPreparedSourceToHostedChat(
  target: HostedChatTarget,
  source: PreparedPageSource
): Promise<{ url: string }> {
  const config = HOSTED_CHAT_CONFIG[target];
  const tabId = await openHostedChatTab(config);
  const attempts = [buildMarkdownUploadAttempt(source), buildPlainTextUploadAttempt(source)];
  const errors: string[] = [];
  let knownPopupTabIds = await getHostedChatPopupTabIds(config);

  if (target === 'chatgpt') {
    for (const attempt of attempts) {
      const protocolResult = await executeChatGptProtocolAttempt(tabId, attempt);
      if (protocolResult.success && protocolResult.url) {
        await chrome.tabs.update(tabId, { active: true, url: protocolResult.url });
        return { url: protocolResult.url };
      }

      if (protocolResult.error) {
        errors.push(protocolResult.error);
      }
    }
  }

  if (target === 'gemini') {
    for (const attempt of attempts) {
      const fallbackResult = await executeGeminiFallbackAttempt(tabId, attempt);
      if (fallbackResult?.success) {
        await chrome.tabs.update(tabId, { active: true });
        const currentTab = await chrome.tabs.get(tabId);
        return { url: currentTab.url || config.startUrl };
      }

      if (fallbackResult?.error) {
        errors.push(fallbackResult.error);
      }

      const protocolResult = await executeGeminiProtocolAttempt(tabId, attempt);
      if (protocolResult.success && protocolResult.url) {
        await chrome.tabs.update(tabId, { active: true, url: protocolResult.url });
        return { url: protocolResult.url };
      }

      if (protocolResult.error) {
        errors.push(protocolResult.error);
      }
    }

    throw new Error(
      errors.join(' | ') ||
        'Gemini protocol upload failed before the file could be attached to a conversation.'
    );
  }

  if (target === 'claude') {
    for (const attempt of attempts) {
      const fallbackResult = await executeClaudeFallbackAttempt(tabId, attempt);
      if (fallbackResult?.success) {
        await chrome.tabs.update(tabId, { active: true });
        const currentTab = await chrome.tabs.get(tabId);
        return { url: currentTab.url || config.startUrl };
      }

      if (fallbackResult?.error) {
        errors.push(fallbackResult.error);
      }
    }

    throw new Error(
      errors.join(' | ') || 'Claude page upload failed before the file could be attached to a conversation.'
    );
  }

  if (target === 'grok') {
    for (const attempt of attempts) {
      const fallbackResult = await executeGrokFallbackAttempt(tabId, attempt);
      if (fallbackResult?.success) {
        await chrome.tabs.update(tabId, { active: true });
        const currentTab = await chrome.tabs.get(tabId);
        return { url: currentTab.url || config.startUrl };
      }

      if (fallbackResult?.error) {
        errors.push(fallbackResult.error);
      }
    }

    throw new Error(
      errors.join(' | ') || 'Grok page upload failed before the file could be attached to a conversation.'
    );
  }

  for (const attempt of attempts) {
    const result = await executeUploadAttempt(tabId, config.page, attempt);
    if (result?.success) {
      await chrome.tabs.update(tabId, { active: true });
      const currentTab = await chrome.tabs.get(tabId);
      return { url: currentTab.url || config.startUrl };
    }

    if (shouldTryPopupUpload(config, result)) {
      const popupResult = await handleHostedChatPopupFlow(tabId, config, attempt, knownPopupTabIds);
      knownPopupTabIds = await getHostedChatPopupTabIds(config);

      if (popupResult?.success) {
        await chrome.tabs.update(tabId, { active: true });
        const currentTab = await chrome.tabs.get(tabId);
        return { url: currentTab.url || config.startUrl };
      }

      if (popupResult?.error) {
        errors.push(popupResult.error);
        continue;
      }
    }

    errors.push(result?.error || `${config.productName} did not accept ${attempt.fileName}.`);
  }

  throw new Error(errors.join(' | ') || `Failed to send this page to ${config.productName}.`);
}

function shouldTryPopupUpload(
  config: HostedChatConfig,
  result: UploadScriptResult | undefined
): boolean {
  if (!config.popupUrlPatterns?.length) {
    return false;
  }

  return !!result?.error && /upload input was not found/i.test(result.error);
}

async function handleHostedChatPopupFlow(
  mainTabId: number,
  config: HostedChatConfig,
  attempt: UploadAttempt,
  knownPopupTabIds: number[]
): Promise<UploadScriptResult | undefined> {
  const popupTab = await waitForHostedChatPopupTab(config, knownPopupTabIds);
  if (popupTab?.id) {
    try {
      await waitForHostedChatReady(popupTab.id, config.popupAllowedOrigins || config.allowedOrigins);
      const popupResult = await executeUploadAttempt(popupTab.id, config.page, attempt);
      if (popupResult?.success) {
        return popupResult;
      }

      const retryMainResult = await executeUploadAttempt(mainTabId, config.page, attempt);
      if (retryMainResult?.success) {
        return retryMainResult;
      }

      if (popupResult?.error && retryMainResult?.error) {
        return {
          success: false,
          error: `${popupResult.error} | ${retryMainResult.error}`,
        };
      }

      return retryMainResult?.error ? retryMainResult : popupResult;
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : `Failed to complete ${config.productName} popup upload flow.`,
      };
    }
  }

  return undefined;
}

async function waitForHostedChatPopupTab(
  config: HostedChatConfig,
  knownPopupTabIds: number[]
): Promise<chrome.tabs.Tab | null> {
  if (!config.popupUrlPatterns?.length) {
    return null;
  }

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const popupTabs = await getHostedChatPopupTabs(config);
    const freshPopup =
      popupTabs.find((tab) => typeof tab.id === 'number' && !knownPopupTabIds.includes(tab.id)) ||
      popupTabs[0] ||
      null;

    if (freshPopup?.id) {
      return freshPopup;
    }

    await delay(150);
  }

  return null;
}

async function getHostedChatPopupTabIds(config: HostedChatConfig): Promise<number[]> {
  const popupTabs = await getHostedChatPopupTabs(config);
  return popupTabs
    .map((tab) => tab.id)
    .filter((id): id is number => typeof id === 'number');
}

async function getHostedChatPopupTabs(config: HostedChatConfig): Promise<chrome.tabs.Tab[]> {
  if (!config.popupUrlPatterns?.length) {
    return [];
  }

  return chrome.tabs.query({ url: config.popupUrlPatterns });
}

async function openHostedChatTab(config: HostedChatConfig): Promise<number> {
  const tab = await chrome.tabs.create({
    active: false,
    url: config.startUrl,
  });

  if (!tab.id) {
    throw new Error(`Unable to open ${config.productName}.`);
  }

  await waitForHostedChatReady(tab.id, config.allowedOrigins);
  return tab.id;
}

async function waitForHostedChatReady(tabId: number, allowedOrigins: string[]): Promise<void> {
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    const currentTab = await chrome.tabs.get(tabId);
    if (allowedOrigins.some((origin) => currentTab.url?.startsWith(origin))) {
      try {
        const executionResults = await chrome.scripting.executeScript({
          func: () => document.readyState !== 'loading' && !!document.body,
          target: { tabId },
        });
        if (executionResults[0]?.result) {
          return;
        }
      } catch {
        // The page is still navigating; continue polling.
      }
    }

    await delay(150);
  }

  throw new Error('The target chat page did not become ready in time.');
}

async function executeUploadAttempt(
  tabId: number,
  config: HostedChatPageConfig,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [config, attempt],
    func: uploadPreparedSourceInHostedChatPage,
    target: { tabId },
  });

  return executionResults[0]?.result as UploadScriptResult | undefined;
}

async function executeChatGptProtocolAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<HostedChatProtocolResult> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceToChatGptViaProtocolInPage,
    target: { tabId },
    world: 'MAIN',
  });

  return (
    (executionResults[0]?.result as HostedChatProtocolResult | undefined) || {
      success: false,
      error: `ChatGPT protocol upload did not return a result for ${attempt.fileName}.`,
    }
  );
}

async function executeGeminiProtocolAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<HostedChatProtocolResult> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceToGeminiViaProtocolInPage,
    target: { tabId },
    world: 'MAIN',
  });

  return (
    (executionResults[0]?.result as HostedChatProtocolResult | undefined) || {
      success: false,
      error: `Gemini protocol upload did not return a result for ${attempt.fileName}.`,
    }
  );
}

async function executeGeminiFallbackAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceToGeminiViaPageFallbackInPage,
    target: { tabId },
    world: 'MAIN',
  });

  return executionResults[0]?.result as UploadScriptResult | undefined;
}

async function executeClaudeFallbackAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceToClaudeViaPageFallbackInPage,
    target: { tabId },
    world: 'MAIN',
  });

  return executionResults[0]?.result as UploadScriptResult | undefined;
}

async function executeGrokFallbackAttempt(
  tabId: number,
  attempt: UploadAttempt
): Promise<UploadScriptResult | undefined> {
  const executionResults = await chrome.scripting.executeScript({
    args: [attempt],
    func: uploadPreparedSourceToGrokViaPageFallbackInPage,
    target: { tabId },
    world: 'MAIN',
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

async function uploadPreparedSourceToChatGptViaProtocolInPage(
  attempt: UploadAttempt
): Promise<HostedChatProtocolResult> {
  try {
    const createUuid = (): string =>
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
        const random = Math.floor(Math.random() * 16);
        const value = token === 'x' ? random : (random & 0x3) | 0x8;
        return value.toString(16);
      });

    const getStoredValue = (storageArea: Storage, key: string): string | null => {
      try {
        return storageArea.getItem(key);
      } catch {
        return null;
      }
    };

    const setStoredValue = (storageArea: Storage, key: string, value: string) => {
      try {
        storageArea.setItem(key, value);
      } catch {
        // Ignore storage write failures and use the in-memory value for this request chain.
      }
    };

    const getOrCreateStoredValue = (key: string, storageArea: Storage): string => {
      const existingValue = getStoredValue(storageArea, key);
      if (existingValue) {
        return existingValue;
      }

      const newValue = createUuid();
      setStoredValue(storageArea, key, newValue);
      return newValue;
    };

    const decodeSseJsonLines = (payload: string): Array<Record<string, unknown>> =>
      payload
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice('data: '.length))
        .filter((line) => line && line !== '[DONE]' && line !== '"v1"')
        .flatMap((line) => {
          try {
            return [JSON.parse(line) as Record<string, unknown>];
          } catch {
            return [];
          }
        });

    const expectJson = async <T>(response: Response, message: string): Promise<T> => {
      if (!response.ok) {
        throw new Error(`${message} (${response.status} ${response.statusText}).`);
      }

      return (await response.json()) as T;
    };

    const expectText = async (response: Response, message: string): Promise<string> => {
      if (!response.ok) {
        throw new Error(`${message} (${response.status} ${response.statusText}).`);
      }

      return response.text();
    };

    const sessionId = getOrCreateStoredValue('oai/session_id', window.sessionStorage);
    const deviceId = getOrCreateStoredValue('oai/apps/uuid', window.localStorage);
    const turnTraceId = createUuid();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const timezoneOffsetMin = -new Date().getTimezoneOffset();
    const baseHeaders: HeadersInit = {
      accept: '*/*',
      'content-type': 'application/json',
      'oai-device-id': deviceId,
      'oai-language': navigator.language || 'en-US',
      'oai-session-id': sessionId,
    };

    const initResponse = await fetch('/backend-api/conversation/init', {
      body: JSON.stringify({
        gizmo_id: null,
        requested_default_model: null,
        conversation_id: null,
        timezone_offset_min: timezoneOffsetMin,
      }),
      credentials: 'include',
      headers: baseHeaders,
      method: 'POST',
    });
    const initPayload = await expectJson<{ default_model_slug?: string }>(
      initResponse,
      'ChatGPT conversation init failed'
    );
    const model = initPayload.default_model_slug || 'gpt-5-4-thinking';

    const preparePayload = {
      action: 'next',
      fork_from_shared_post: false,
      parent_message_id: 'client-created-root',
      model,
      client_prepare_state: 'none',
      timezone_offset_min: timezoneOffsetMin,
      timezone,
      conversation_mode: { kind: 'primary_assistant' },
      system_hints: [] as string[],
      attachment_mime_types: [attempt.mimeType],
      supports_buffering: true,
      supported_encodings: ['v1'],
      client_contextual_info: { app_name: 'chatgpt.com' },
      thinking_effort: 'extended',
    };

    const prepareHeaders: HeadersInit = {
      ...baseHeaders,
      'x-oai-turn-trace-id': turnTraceId,
    };
    const prepareResponse = await fetch('/backend-api/f/conversation/prepare', {
      body: JSON.stringify(preparePayload),
      credentials: 'include',
      headers: prepareHeaders,
      method: 'POST',
    });
    await expectJson(prepareResponse, 'ChatGPT upload prepare failed');

    const fileSize = new TextEncoder().encode(attempt.content).byteLength;
    const createFileResponse = await fetch('/backend-api/files', {
      body: JSON.stringify({
        file_name: attempt.fileName,
        file_size: fileSize,
        use_case: 'my_files',
        timezone_offset_min: timezoneOffsetMin,
        reset_rate_limits: false,
        store_in_library: true,
        library_persistence_mode: 'opportunistic',
      }),
      credentials: 'include',
      headers: baseHeaders,
      method: 'POST',
    });
    const createFilePayload = await expectJson<{
      file_id?: string;
      upload_url?: string;
    }>(createFileResponse, 'ChatGPT file creation failed');

    if (!createFilePayload.file_id || !createFilePayload.upload_url) {
      throw new Error('ChatGPT did not return a file id or upload url.');
    }

    const uploadResponse = await fetch(createFilePayload.upload_url, {
      body: attempt.content,
      credentials: 'include',
      headers: {
        'content-type': attempt.mimeType,
      },
      method: 'PUT',
    });
    if (!uploadResponse.ok) {
      throw new Error(
        `ChatGPT blob upload failed (${uploadResponse.status} ${uploadResponse.statusText}).`
      );
    }

    const processResponse = await fetch('/backend-api/files/process_upload_stream', {
      body: JSON.stringify({
        file_id: createFilePayload.file_id,
        use_case: 'my_files',
        index_for_retrieval: true,
        file_name: attempt.fileName,
        library_persistence_mode: 'opportunistic',
        metadata: { store_in_library: true },
      }),
      credentials: 'include',
      headers: baseHeaders,
      method: 'POST',
    });
    const processPayload = await expectText(processResponse, 'ChatGPT file processing failed');
    const processEvents = decodeSseJsonLines(processPayload);
    const completedIndexingEvent = processEvents.find(
      (event) => event.event === 'file.indexing.completed'
    );
    const processingCompletedEvent = processEvents.find(
      (event) => event.event === 'file.processing.completed'
    );

    if (!processingCompletedEvent) {
      throw new Error('ChatGPT did not report a completed file processing event.');
    }

    const indexingExtra =
      completedIndexingEvent && typeof completedIndexingEvent.extra === 'object'
        ? (completedIndexingEvent.extra as Record<string, unknown>)
        : null;
    const libraryFileId =
      indexingExtra && typeof indexingExtra.metadata_object_id === 'string'
        ? indexingExtra.metadata_object_id
        : null;
    const libraryFileName =
      indexingExtra && typeof indexingExtra.library_file_name === 'string'
        ? indexingExtra.library_file_name
        : attempt.fileName;

    if (!libraryFileId) {
      throw new Error('ChatGPT did not return a library file id for the uploaded file.');
    }

    const successPrepareResponse = await fetch('/backend-api/f/conversation/prepare', {
      body: JSON.stringify({
        ...preparePayload,
        client_prepare_state: 'success',
      }),
      credentials: 'include',
      headers: prepareHeaders,
      method: 'POST',
    });
    await expectJson(successPrepareResponse, 'ChatGPT final prepare failed');

    const createTime = Date.now() / 1000;
    const conversationResponse = await fetch('/backend-api/f/conversation', {
      body: JSON.stringify({
        action: 'next',
        messages: [
          {
            id: createUuid(),
            author: { role: 'user' },
            create_time: createTime,
            content: {
              content_type: 'text',
              parts: [''],
            },
            metadata: {
              attachments: [
                {
                  id: createFilePayload.file_id,
                  size: fileSize,
                  name: libraryFileName,
                  mime_type: attempt.mimeType,
                  source: 'library',
                  library_file_id: libraryFileId,
                  is_big_paste: false,
                },
              ],
              developer_mode_connector_ids: [],
              selected_sources: [],
              selected_github_repos: [],
              selected_all_github_repos: false,
              serialization_metadata: {
                custom_symbol_offsets: [],
              },
            },
          },
        ],
        parent_message_id: 'client-created-root',
        model,
        client_prepare_state: 'success',
        timezone_offset_min: timezoneOffsetMin,
        timezone,
        conversation_mode: { kind: 'primary_assistant' },
        enable_message_followups: true,
        system_hints: [],
        supports_buffering: true,
        supported_encodings: ['v1'],
        client_contextual_info: {
          is_dark_mode: window.matchMedia('(prefers-color-scheme: dark)').matches,
          time_since_loaded: Math.max(0, Math.round(performance.now() / 1000)),
          page_height: window.innerHeight,
          page_width: window.innerWidth,
          pixel_ratio: window.devicePixelRatio || 1,
          screen_height: window.screen.height,
          screen_width: window.screen.width,
          app_name: 'chatgpt.com',
        },
        paragen_cot_summary_display_override: 'allow',
        force_parallel_switch: 'auto',
        thinking_effort: 'extended',
      }),
      credentials: 'include',
      headers: {
        ...prepareHeaders,
        accept: 'text/event-stream',
      },
      method: 'POST',
    });
    const conversationPayload = await expectText(
      conversationResponse,
      'ChatGPT conversation creation failed'
    );
    const conversationEvents = decodeSseJsonLines(conversationPayload);
    const conversationId = conversationEvents.find(
      (event) => typeof event.conversation_id === 'string'
    )?.conversation_id;

    if (typeof conversationId !== 'string' || !conversationId) {
      throw new Error('ChatGPT did not return a conversation id after sending the uploaded file.');
    }

    return {
      success: true,
      url: `${window.location.origin}/c/${conversationId}`,
    };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `ChatGPT protocol upload failed: ${error.message}`
          : 'ChatGPT protocol upload failed.',
    };
  }
}

async function uploadPreparedSourceToGeminiViaProtocolInPage(
  attempt: UploadAttempt
): Promise<HostedChatProtocolResult> {
  try {
    const GEMINI_UPLOAD_PUSH_ID = 'feeds/mcudyrk2a4khkz';
    const GEMINI_UPLOAD_CLIENT_PCTX = 'CgcSBWjK7pYx';
    const GEMINI_UPLOAD_TENANT_ID = 'bard-storage';
    const GEMINI_BROWSER_VALIDATION = 'jb22yUkoV3Npo3n6tSAI1eU+2lE=';
    const GEMINI_CLIENT_DATA = 'CKmdygEIlKHLAQiGoM0BGLGKzwEY9bTPAQ==';

    const createUpperUuid = (): string =>
      'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
        .replace(/[xy]/g, (token) => {
          const random = Math.floor(Math.random() * 16);
          const value = token === 'x' ? random : (random & 0x3) | 0x8;
          return value.toString(16);
        })
        .toUpperCase();
    const buildRequestId = (): number => Math.floor(Date.now() % 1_000_000) + 100_000;

    const parseFirstMatch = (patterns: RegExp[], text: string): string | null => {
      for (const pattern of patterns) {
        const match = pattern.exec(text);
        if (match?.[1]) {
          return match[1];
        }
      }
      return null;
    };

    const collectTextBlobs = async (): Promise<string[]> => {
      const blobs: string[] = [];
      blobs.push(document.documentElement.outerHTML);
      blobs.push(...Array.from(document.scripts, (script) => script.textContent || ''));

      try {
        const htmlResponse = await fetch(window.location.pathname || '/app', {
          credentials: 'include',
          method: 'GET',
        });
        if (htmlResponse.ok) {
          blobs.push(await htmlResponse.text());
        }
      } catch {
        // Ignore HTML fetch failures and continue with the rendered DOM.
      }

      for (const storageArea of [window.localStorage, window.sessionStorage]) {
        try {
          for (let index = 0; index < storageArea.length; index += 1) {
            const key = storageArea.key(index);
            if (!key) {
              continue;
            }
            const value = storageArea.getItem(key);
            if (value) {
              blobs.push(`${key}=${value}`);
            }
          }
        } catch {
          // Ignore storage access failures.
        }
      }

      try {
        const globalData = (window as Window & { WIZ_global_data?: unknown }).WIZ_global_data;
        if (globalData) {
          blobs.push(JSON.stringify(globalData));
        }
      } catch {
        // Ignore serialization failures.
      }

      return blobs.filter(Boolean);
    };

    const getTextVariants = (text: string): string[] => {
      const variants = new Set<string>([text]);
      const unicodeUnescaped = text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16))
      );
      variants.add(unicodeUnescaped);

      for (const candidate of Array.from(variants)) {
        if (!candidate.includes('%')) {
          continue;
        }
        try {
          variants.add(decodeURIComponent(candidate));
        } catch {
          // Ignore malformed percent-encoding.
        }
      }

      return Array.from(variants);
    };

    const findValueByPatternInVariants = (texts: string[], pattern: RegExp): string | null => {
      for (const text of texts) {
        for (const variant of getTextVariants(text)) {
          const match = pattern.exec(variant);
          if (match?.[0]) {
            return match[0];
          }
        }
      }
      return null;
    };

    const findValueByPatternInWindowState = (
      pattern: RegExp,
      maxObjects: number = 1_500
    ): string | null => {
      const queue: unknown[] = [window];
      const visited = new Set<object>();
      let inspected = 0;

      while (queue.length > 0 && inspected < maxObjects) {
        const current = queue.shift();
        if (!current || (typeof current !== 'object' && typeof current !== 'function')) {
          continue;
        }

        const currentObject = current as object;
        if (visited.has(currentObject)) {
          continue;
        }
        visited.add(currentObject);
        inspected += 1;

        if (
          typeof Node !== 'undefined' &&
          currentObject instanceof Node &&
          !(currentObject instanceof HTMLScriptElement)
        ) {
          continue;
        }

        let descriptors: Record<string, PropertyDescriptor>;
        try {
          descriptors = Object.getOwnPropertyDescriptors(currentObject);
        } catch {
          continue;
        }

        for (const descriptor of Object.values(descriptors)) {
          if (!('value' in descriptor)) {
            continue;
          }

          const value = descriptor.value;
          if (typeof value === 'string') {
            for (const variant of getTextVariants(value)) {
              const match = pattern.exec(variant);
              if (match?.[0]) {
                return match[0];
              }
            }
            continue;
          }

          if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
            continue;
          }

          if (visited.has(value as object)) {
            continue;
          }

          queue.push(value);
        }
      }

      return null;
    };

    const createGeminiBrowserHeaders = (): Record<string, string> => {
      const browserYear = String(new Date().getFullYear());
      return {
        'x-browser-channel': 'stable',
        'x-browser-copyright': `Copyright ${browserYear} Google LLC. All Rights reserved.`,
        'x-browser-validation': GEMINI_BROWSER_VALIDATION,
        'x-browser-year': browserYear,
        'x-client-data': GEMINI_CLIENT_DATA,
      };
    };

    const waitForGeminiProtocolState = async (): Promise<{
      antiAbuseToken: string;
      fileSessionHash: string;
    }> => {
      const antiPattern = /![A-Za-z0-9_-]{500,}/;
      const fileSessionHashPattern = /\b[a-f0-9]{32}\b/i;
      const deadline = Date.now() + 8_000;
      let lastAntiAbuseToken: string | null = null;
      let lastFileSessionHash: string | null = null;

      while (Date.now() < deadline) {
        const texts = await collectTextBlobs();
        lastAntiAbuseToken =
          findValueByPatternInVariants(texts, antiPattern) ||
          findValueByPatternInWindowState(antiPattern);
        lastFileSessionHash =
          findValueByPatternInVariants(texts, fileSessionHashPattern) ||
          findValueByPatternInWindowState(fileSessionHashPattern);

        if (lastAntiAbuseToken && lastFileSessionHash) {
          return {
            antiAbuseToken: lastAntiAbuseToken,
            fileSessionHash: lastFileSessionHash,
          };
        }

        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }

      const missing: string[] = [];
      if (!lastAntiAbuseToken) {
        missing.push('anti-abuse token');
      }
      if (!lastFileSessionHash) {
        missing.push('file session hash');
      }

      throw new Error(
        `Gemini protocol state tokens were not found on the page (${missing.join(', ')}).`
      );
    };

    const getGeminiPageConfig = async (): Promise<{
      actionToken: string;
      buildToken: string;
      extSessionId: string | null;
      fileSessionHash: string | null;
      fsid: string;
      locale: string;
    }> => {
      const texts = await collectTextBlobs();
      const batchexecuteUrl =
        performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .find((url) => /\/_\/BardChatUi\/data\/(?:batchexecute|assistant\.lamda\.BardFrontendService\/StreamGenerate)/.test(url)) ||
        '';

      const actionToken =
        parseFirstMatch(
          [
            /["']SNlM0e["']\s*:\s*["']([^"']+)["']/,
            /[?&]at=([^&]+)/,
          ],
          texts.join('\n')
        ) || '';
      const buildToken =
        parseFirstMatch(
          [
            /["']cfb2h["']\s*:\s*["']([^"']+)["']/,
            /[?&]bl=([^&]+)/,
          ],
          `${texts.join('\n')}\n${batchexecuteUrl}`
        ) || '';
      const fsid =
        parseFirstMatch([/[?&]f\.sid=([^&]+)/], batchexecuteUrl) ||
        parseFirstMatch([/["']f\.sid["']\s*:\s*["']?([^"',\s}]+)["']?/], texts.join('\n')) ||
        '';

      if (!actionToken || !buildToken || !fsid) {
        throw new Error('Gemini protocol tokens were not found on the page.');
      }

      const extSessionId =
        findValueByPatternInVariants(texts, /\b[a-f0-9]{16}\b/i) ||
        findValueByPatternInWindowState(/\b[a-f0-9]{16}\b/i);
      const fileSessionHash =
        findValueByPatternInVariants(texts, /\b[a-f0-9]{32}\b/i) ||
        findValueByPatternInWindowState(/\b[a-f0-9]{32}\b/i);
      const locale = document.documentElement.lang || navigator.language || 'en-US';

      return {
        actionToken,
        buildToken,
        extSessionId,
        fileSessionHash,
        fsid,
        locale,
      };
    };

    const createUploadSession = async (contentLength: number): Promise<string> => {
      const response = await fetch('https://push.clients6.google.com/upload/', {
        body: `File name: ${attempt.fileName}`,
        credentials: 'include',
        headers: {
          ...createGeminiBrowserHeaders(),
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'push-id': GEMINI_UPLOAD_PUSH_ID,
          'x-client-pctx': GEMINI_UPLOAD_CLIENT_PCTX,
          'x-goog-upload-command': 'start',
          'x-goog-upload-header-content-length': String(contentLength),
          'x-goog-upload-protocol': 'resumable',
          'x-tenant-id': GEMINI_UPLOAD_TENANT_ID,
        },
        method: 'POST',
      });

      if (!response.ok) {
        throw new Error(`Gemini upload init failed (${response.status} ${response.statusText}).`);
      }

      const uploadUrl =
        response.headers.get('x-goog-upload-url') ||
        response.headers.get('x-goog-upload-control-url');
      if (!uploadUrl) {
        throw new Error('Gemini did not return a resumable upload url.');
      }

      return uploadUrl;
    };

    const finalizeUpload = async (uploadUrl: string): Promise<string> => {
      const response = await fetch(uploadUrl, {
        body: attempt.content,
        credentials: 'include',
        headers: {
          ...createGeminiBrowserHeaders(),
          'content-type': 'application/x-www-form-urlencoded;charset=utf-8',
          'push-id': GEMINI_UPLOAD_PUSH_ID,
          'x-client-pctx': GEMINI_UPLOAD_CLIENT_PCTX,
          'x-goog-upload-command': 'upload, finalize',
          'x-goog-upload-offset': '0',
          'x-tenant-id': GEMINI_UPLOAD_TENANT_ID,
        },
        method: 'POST',
      });

      if (!response.ok) {
        throw new Error(
          `Gemini upload finalize failed (${response.status} ${response.statusText}).`
        );
      }

      const resourcePath = (await response.text()).trim();
      if (!resourcePath.startsWith('/')) {
        throw new Error('Gemini did not return a contribution resource path.');
      }

      return resourcePath;
    };

    const contentLength = new TextEncoder().encode(attempt.content).byteLength;
    const { actionToken, buildToken, extSessionId, fileSessionHash, fsid, locale } =
      await getGeminiPageConfig();
    const uploadUrl = await createUploadSession(contentLength);
    const resourcePath = await finalizeUpload(uploadUrl);
    const requestUuid = createUpperUuid();
    const protocolState = await waitForGeminiProtocolState();
    const resolvedFileSessionHash = fileSessionHash || protocolState.fileSessionHash;

    const requestPayload = [
      [
        '',
        0,
        null,
        [
          [
            [resourcePath, 3, null, attempt.mimeType],
            attempt.fileName,
            null,
            null,
            null,
            null,
            null,
            null,
            [0],
          ],
        ],
        null,
        null,
        0,
      ],
      [locale],
      ['', '', '', null, null, null, null, null, null, ''],
      protocolState.antiAbuseToken,
      resolvedFileSessionHash,
      null,
      [0],
      1,
      null,
      null,
      1,
      0,
      null,
      null,
      null,
      null,
      null,
      [[0]],
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      1,
      null,
      null,
      [4],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      [1],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      null,
      null,
      null,
      null,
      null,
      requestUuid,
      null,
      [],
      null,
      null,
      null,
      null,
      null,
      null,
      1,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      5,
    ];

    const params = new URLSearchParams();
    params.set('bl', buildToken);
    params.set('f.sid', fsid);
    params.set('hl', locale);
    params.set('_reqid', String(buildRequestId()));
    params.set('rt', 'c');

    const formData = new URLSearchParams();
    formData.set('f.req', JSON.stringify([null, JSON.stringify(requestPayload)]));
    formData.set('at', actionToken);

    const streamResponse = await fetch(
      `/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?${params.toString()}`,
      {
        body: formData.toString(),
        credentials: 'include',
        headers: {
          ...createGeminiBrowserHeaders(),
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'x-same-domain': '1',
          ...(extSessionId
            ? {
                'x-goog-ext-525001261-jspb': JSON.stringify([
                  1,
                  null,
                  null,
                  null,
                  extSessionId,
                  null,
                  null,
                  0,
                  [4],
                  null,
                  null,
                  1,
                  null,
                  null,
                  5,
                ]),
              }
            : {}),
          'x-goog-ext-525005358-jspb': JSON.stringify([requestUuid, 1]),
          'x-goog-ext-73010989-jspb': '[0]',
          'x-goog-ext-73010990-jspb': '[0]',
        },
        method: 'POST',
      }
    );

    if (!streamResponse.ok) {
      throw new Error(
        `Gemini StreamGenerate failed (${streamResponse.status} ${streamResponse.statusText}).`
      );
    }

    const streamText = await streamResponse.text();
    const conversationMatch = /"c_([a-f0-9]+)"/i.exec(streamText);
    if (!conversationMatch?.[1]) {
      throw new Error('Gemini did not return a conversation id after uploading the file.');
    }

    return {
      success: true,
      url: `${window.location.origin}/app/${conversationMatch[1]}`,
    };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `Gemini protocol upload failed: ${error.message}`
          : 'Gemini protocol upload failed.',
    };
  }
}

async function uploadPreparedSourceInHostedChatPage(
  config: HostedChatPageConfig,
  attempt: UploadAttempt
): Promise<UploadScriptResult> {
  try {
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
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

    const normalizeText = (value: string | null | undefined): string =>
      (value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const describeElement = (element: Element): string =>
      normalizeText(
        [
          element.textContent || '',
          element.getAttribute('aria-label') || '',
          element.getAttribute('title') || '',
          element.getAttribute('data-testid') || '',
          element.getAttribute('placeholder') || '',
        ].join(' ')
      );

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

    const acceptSupportsDocuments = (accept: string): boolean => {
      const normalized = accept.toLowerCase().trim();
      if (!normalized) {
        return true;
      }

      const tokens = normalized
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

      if (tokens.length === 0) {
        return true;
      }

      const supportsDocument = tokens.some((token) =>
        /(^text\/)|(^application\/)|(\.txt$)|(\.md$)|(\.markdown$)|(\.pdf$)|(\.docx?$)/.test(token)
      );
      const imageOnly = tokens.every((token) => token.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/.test(token));
      return supportsDocument || !imageOnly;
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

    const findClickableByTerms = (terms: string[], root: ParentNode = document): HTMLElement | null => {
      const candidates = collectDeepElements(root).filter((element) => {
        if (!(element instanceof HTMLElement)) {
          return false;
        }

        if (!isElementVisible(element)) {
          return false;
        }

        const descriptor = describeElement(element);
        return terms.some((term) => descriptor.includes(normalizeText(term)));
      });

      for (const candidate of candidates) {
        const clickableTarget = getClickableTarget(candidate, root);
        if (clickableTarget) {
          return clickableTarget;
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
          element instanceof HTMLInputElement &&
          element.type === 'file' &&
          !element.disabled &&
          acceptSupportsDocuments(element.getAttribute('accept') || '')
      );

      return inputs[0] || null;
    };

    const findComposerInput = (): HTMLElement | null => {
      const directCandidates = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          ((element instanceof HTMLTextAreaElement && !element.disabled) ||
            element.getAttribute('contenteditable') === 'true' ||
            element.getAttribute('role') === 'textbox')
      );

      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const scoredCandidates = directCandidates
        .map((element) => {
          const descriptor = describeElement(element);
          const rect = element.getBoundingClientRect();
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          const horizontalDistance = viewportWidth
            ? Math.abs(centerX - viewportWidth / 2) / viewportWidth
            : 0;
          const verticalPreference = viewportHeight
            ? Math.max(0, 1 - Math.abs(centerY - viewportHeight * 0.68) / viewportHeight)
            : 0;
          const termMatches = config.composerTerms.filter((term) =>
            descriptor.includes(normalizeText(term))
          ).length;

          let score = termMatches * 100;
          if (descriptor.includes(config.productName.toLowerCase())) {
            score += 40;
          }
          if (element instanceof HTMLTextAreaElement) {
            score += 24;
          }
          if (element.getAttribute('contenteditable') === 'true') {
            score += 18;
          }
          if (element.closest('form')) {
            score += 20;
          }
          if (rect.width >= 320) {
            score += 16;
          }
          if (rect.height >= 40) {
            score += 8;
          }
          score += Math.round(verticalPreference * 30);
          score += Math.round((1 - Math.min(horizontalDistance, 1)) * 20);

          return { element, score };
        })
        .sort((left, right) => right.score - left.score);

      return scoredCandidates[0]?.element || null;
    };

    const getComposerRoot = (): ParentNode | null => {
      const composer = findComposerInput();
      if (!composer) {
        return null;
      }

      return (
        composer.closest('form') ||
        composer.closest('[data-testid*="composer"]') ||
        composer.closest('[class*="composer"]') ||
        composer.parentElement ||
        null
      );
    };

    const findAttachButtonNearComposer = (): HTMLElement | null => {
      const composer = findComposerInput();
      const composerRoot = getComposerRoot();
      if (!composer || !composerRoot) {
        return null;
      }

      const composerRect = composer.getBoundingClientRect();
      const clickableCandidates = collectDeepElements(composerRoot).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          !element.hasAttribute('disabled') &&
          getClickableTarget(element, composerRoot) !== null
      );
      const scoredCandidates = clickableCandidates
        .map((element) => {
          const clickableTarget = getClickableTarget(element, composerRoot);
          if (!clickableTarget) {
            return null;
          }

          const descriptor = describeElement(element);
          const rect = element.getBoundingClientRect();
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          const hasGraphic = !!element.querySelector('svg, img');
          const termMatches = config.attachTerms.filter((term) =>
            descriptor.includes(normalizeText(term))
          ).length;
          const horizontalDelta = composerRect.left - centerX;
          const verticalDistance = Math.abs(centerY - (composerRect.top + composerRect.height / 2));

          let score = termMatches * 100;
          if (hasGraphic) {
            score += 20;
          }
          if (centerX <= composerRect.left + 80) {
            score += 28;
          } else if (horizontalDelta > 0) {
            score += 14;
          } else {
            score -= 18;
          }
          if (verticalDistance <= Math.max(composerRect.height, 56)) {
            score += 24;
          } else if (verticalDistance <= 120) {
            score += 10;
          } else {
            score -= 16;
          }
          if (rect.width <= 64 && rect.height <= 64) {
            score += 12;
          }
          if (descriptor.length > 36) {
            score -= 12;
          }

          return { element: clickableTarget, score };
        })
        .filter((candidate): candidate is { element: HTMLElement; score: number } => !!candidate)
        .sort((left, right) => right.score - left.score);

      return scoredCandidates[0]?.element || null;
    };

    const openUploadInput = async (): Promise<HTMLInputElement | null> => {
      const directInput = findUploadInput();
      if (directInput) {
        return directInput;
      }

      await waitFor(() => findComposerInput(), 12000, 150);

      clickElement(findAttachButtonNearComposer() || findClickableByTerms(config.attachTerms));
      const afterAttachClick = await waitFor(() => findUploadInput(), 1500, 100);
      if (afterAttachClick) {
        return afterAttachClick;
      }

      clickElement(findClickableByTerms(config.fileMenuTerms, getComposerRoot() || document) || findClickableByTerms(config.fileMenuTerms));
      return waitFor(() => findUploadInput(), 1800, 100);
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

    const getPageSnapshot = (): string =>
      collectDeepElements(document)
        .map((element) => describeElement(element))
        .join(' ');

    const countVerificationHits = (): number => {
      const snapshot = getPageSnapshot();
      return verificationTerms.reduce((count, term) => count + countOccurrences(snapshot, term), 0);
    };

    const getFailureMessage = (): string | null => {
      const snapshot = getPageSnapshot();
      const failureTerm = config.failureTerms.find((term) => snapshot.includes(normalizeText(term)));
      if (failureTerm) {
        return `${config.productName} rejected the uploaded file (${attempt.fileName}).`;
      }

      return null;
    };

    const getSignInMessage = (): string | null => {
      if (findComposerInput()) {
        return null;
      }

      const pathname = window.location.pathname.toLowerCase();
      if (/login|signin|signup|auth/.test(pathname)) {
        return `Please sign in to ${config.productName} before sending this page.`;
      }

      const snapshot = getPageSnapshot();
      const signInTerm = config.signInTerms.find((term) => snapshot.includes(normalizeText(term)));
      if (!signInTerm) {
        return null;
      }

      return `Please sign in to ${config.productName} before sending this page.`;
    };

    const waitForUploadOutcome = async (
      baselineVerificationHits: number,
      input: HTMLInputElement,
      timeoutMs: number
    ): Promise<UploadScriptResult> =>
      new Promise((resolve) => {
        const startedAt = Date.now();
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
          const signInMessage = getSignInMessage();
          if (signInMessage) {
            finish({ error: signInMessage, success: false, verified: false });
            return;
          }

          const failureMessage = getFailureMessage();
          if (failureMessage) {
            finish({ error: failureMessage, success: false, verified: false });
            return;
          }

          if (countVerificationHits() > baselineVerificationHits) {
            finish({ success: true, verified: true });
            return;
          }

          const assignedName = input.files?.[0]?.name;
          if (
            assignedName &&
            assignedName === attempt.fileName &&
            Date.now() - startedAt >= 1200
          ) {
            finish({ success: true, verified: false });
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
            error: `${config.productName} did not confirm the uploaded file (${attempt.fileName}).`,
            success: false,
            verified: false,
          });
        }, timeoutMs);

        evaluate();
      });

    const input = await openUploadInput();
    if (!input) {
      throw new Error(
        getSignInMessage() ||
          `${config.productName} upload input was not found. Open ${config.productName} and confirm file uploads are available.`
      );
    }

    const baselineVerificationHits = countVerificationHits();
    assignFile(input);
    return waitForUploadOutcome(baselineVerificationHits, input, 9000);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `${config.productName} upload automation crashed: ${message}`,
    };
  }
}

async function uploadPreparedSourceToGeminiViaPageFallbackInPage(
  attempt: UploadAttempt
): Promise<UploadScriptResult> {
  try {
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const excludedUploaderTestIds = new Set(['uploader-photos-button', 'notebooks-import-button']);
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

    const normalizeText = (value: string | null | undefined): string =>
      (value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const describeElement = (element: Element): string =>
      normalizeText(
        [
          element.textContent || '',
          element.getAttribute('aria-label') || '',
          element.getAttribute('title') || '',
          element.getAttribute('data-testid') || '',
          element.getAttribute('data-test-id') || '',
          element.getAttribute('placeholder') || '',
        ].join(' ')
      );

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

    const acceptSupportsDocuments = (accept: string): boolean => {
      const normalized = accept.toLowerCase().trim();
      if (!normalized) {
        return true;
      }

      const tokens = normalized
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

      if (tokens.length === 0) {
        return true;
      }

      const supportsDocument = tokens.some((token) =>
        /(^text\/)|(^application\/)|(\.txt$)|(\.md$)|(\.markdown$)|(\.pdf$)|(\.docx?$)/.test(
          token
        )
      );
      const imageOnly = tokens.every(
        (token) =>
          token.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/.test(token)
      );
      return supportsDocument || !imageOnly;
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

    const getUploadInputs = (root: ParentNode = document): HTMLInputElement[] =>
      collectDeepElements(root).filter(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement &&
          element.type === 'file' &&
          !element.disabled &&
          acceptSupportsDocuments(element.getAttribute('accept') || '')
      );

    const findUploadInput = (root: ParentNode = document): HTMLInputElement | null =>
      getUploadInputs(root)[0] || null;

    const getAssignedFileNames = (): string[] =>
      getUploadInputs(document)
        .map((input) => input.files?.[0]?.name || '')
        .filter(Boolean);

    const countPreviewElements = (): number =>
      document.querySelectorAll(
        'file-preview-chip, uploader-file-preview-container, [data-test-id*="file-preview"]'
      ).length;

    const countVerificationHits = (): number => {
      const snapshot = normalizeText(document.body?.innerText || '');
      return verificationTerms.reduce((count, term) => {
        if (!term) {
          return count;
        }

        let hits = 0;
        let index = snapshot.indexOf(term);
        while (index !== -1) {
          hits += 1;
          index = snapshot.indexOf(term, index + term.length);
        }
        return count + hits;
      }, 0);
    };

    const getCurrentState = () => ({
      assignedNames: getAssignedFileNames(),
      previewCount: countPreviewElements(),
      verificationHits: countVerificationHits(),
    });

    const findComposerInput = (): HTMLElement | null => {
      const candidates = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          ((element instanceof HTMLTextAreaElement && !element.disabled) ||
            element.getAttribute('contenteditable') === 'true' ||
            element.getAttribute('role') === 'textbox')
      );

      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      return (
        candidates
          .map((element) => {
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const horizontalDistance = viewportWidth
              ? Math.abs(centerX - viewportWidth / 2) / viewportWidth
              : 0;
            const verticalPreference = viewportHeight
              ? Math.max(0, 1 - Math.abs(centerY - viewportHeight * 0.68) / viewportHeight)
              : 0;

            let score = 0;
            if (element instanceof HTMLTextAreaElement) {
              score += 24;
            }
            if (element.getAttribute('contenteditable') === 'true') {
              score += 18;
            }
            if (element.closest('form')) {
              score += 24;
            }
            if (rect.width >= 320) {
              score += 22;
            }
            if (rect.height >= 40) {
              score += 12;
            }
            if (rect.top >= viewportHeight * 0.45) {
              score += 18;
            }
            score += Math.round(verticalPreference * 40);
            score += Math.round((1 - Math.min(horizontalDistance, 1)) * 20);

            return { element, score };
          })
          .sort((left, right) => right.score - left.score)[0]?.element || null
      );
    };

    const getComposerRoot = (): ParentNode | null => {
      const composer = findComposerInput();
      if (!composer) {
        return null;
      }

      return (
        composer.closest('form') ||
        composer.closest('[data-testid*="composer"]') ||
        composer.closest('[class*="composer"]') ||
        composer.parentElement ||
        null
      );
    };

    const findAttachButtonNearComposer = (): HTMLElement | null => {
      const composer = findComposerInput();
      const composerRoot = getComposerRoot();
      if (!composer || !composerRoot) {
        return null;
      }

      const composerRect = composer.getBoundingClientRect();
      const clickableCandidates = collectDeepElements(composerRoot).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          !element.hasAttribute('disabled') &&
          getClickableTarget(element, composerRoot) !== null &&
          element !== composer
      );

      return (
        clickableCandidates
          .map((element) => {
            const clickableTarget = getClickableTarget(element, composerRoot);
            if (!clickableTarget || clickableTarget === composer) {
              return null;
            }

            const rect = clickableTarget.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const horizontalDelta = composerRect.left - centerX;
            const verticalDistance = Math.abs(centerY - (composerRect.top + composerRect.height / 2));
            const descriptor = describeElement(clickableTarget);

            let score = 0;
            if (centerX <= composerRect.left + 80) {
              score += 40;
            } else if (horizontalDelta > 0) {
              score += 14;
            } else {
              score -= 40;
            }
            if (verticalDistance <= Math.max(composerRect.height, 56)) {
              score += 28;
            } else if (verticalDistance <= 120) {
              score += 10;
            } else {
              score -= 24;
            }
            if (rect.width <= 56 && rect.height <= 56) {
              score += 20;
            }
            if (clickableTarget.querySelector('svg, img')) {
              score += 16;
            }
            if (
              clickableTarget instanceof HTMLAnchorElement ||
              clickableTarget.hasAttribute('href') ||
              clickableTarget.closest('header, nav')
            ) {
              score -= 120;
            }
            if (descriptor.length > 24) {
              score -= 12;
            }

            return { element: clickableTarget, score };
          })
          .filter((candidate): candidate is { element: HTMLElement; score: number } => !!candidate)
          .sort((left, right) => right.score - left.score)[0]?.element || null
      );
    };

    const findLocalUploadAction = (trigger: HTMLElement): HTMLElement | null => {
      const triggerRect = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const composerRoot = getComposerRoot();
      const roots = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          !composerRoot?.contains(element) &&
          (element.getAttribute('role') === 'dialog' ||
            element.getAttribute('role') === 'menu' ||
            element.getAttribute('role') === 'listbox' ||
            element.getAttribute('aria-modal') === 'true')
      );
      const searchRoots = roots.length > 0 ? roots : [document];

      const candidates = searchRoots.flatMap((root) =>
        collectDeepElements(root)
          .filter((element): element is HTMLElement => element instanceof HTMLElement && isElementVisible(element))
          .map((element) => {
            const clickableTarget = getClickableTarget(element, root);
            if (!clickableTarget || clickableTarget === trigger) {
              return null;
            }

            if (composerRoot?.contains(clickableTarget) || clickableTarget.closest('header, nav')) {
              return null;
            }

            const testId =
              clickableTarget.getAttribute('data-test-id') ||
              element.getAttribute('data-test-id') ||
              clickableTarget.getAttribute('data-testid') ||
              element.getAttribute('data-testid') ||
              '';
            if (
              excludedUploaderTestIds.has(testId) ||
              clickableTarget.closest('[data-test-id="uploader-photos-button"]') ||
              clickableTarget.closest('[data-test-id="notebooks-import-button"]')
            ) {
              return null;
            }

            if (
              clickableTarget instanceof HTMLAnchorElement ||
              clickableTarget.hasAttribute('href') ||
              clickableTarget.closest('a[href]')
            ) {
              return null;
            }

            const rect = clickableTarget.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const horizontalDistance = Math.abs(centerX - (triggerRect.left + triggerRect.width / 2));
            const verticalDistance = Math.abs(centerY - (triggerRect.top + triggerRect.height / 2));
            const hasEmbeddedInput = !!clickableTarget.querySelector('input[type="file"]');

            let score = 0;
            if (hasEmbeddedInput) {
              score += 200;
            }
            if (rect.width >= 100 && rect.width <= 340) {
              score += 32;
            }
            if (rect.height >= 28 && rect.height <= 96) {
              score += 16;
            }
            if (rect.top >= viewportHeight * 0.25) {
              score += 12;
            }
            if (rect.right <= viewportWidth * 0.8) {
              score += 8;
            }
            score += Math.max(0, 80 - Math.round(horizontalDistance));
            score += Math.max(0, 140 - Math.round(verticalDistance));

            return { element: clickableTarget, score };
          })
          .filter((candidate): candidate is { element: HTMLElement; score: number } => !!candidate)
      );

      candidates.sort((left, right) => right.score - left.score);
      return candidates[0]?.element || null;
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

    const focusComposer = (target: HTMLElement): void => {
      target.focus();

      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        const valueLength = target.value.length;
        target.setSelectionRange(valueLength, valueLength);
        return;
      }

      if (target.getAttribute('contenteditable') === 'true') {
        const selection = window.getSelection();
        if (!selection) {
          return;
        }

        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };

    const dispatchFilePaste = (target: HTMLElement): boolean => {
      const file = new File([attempt.content], attempt.fileName, {
        type: attempt.mimeType,
        lastModified: Date.now(),
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);

      focusComposer(target);

      const beforeInputEvent = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        data: null,
        inputType: 'insertFromPaste',
      });
      target.dispatchEvent(beforeInputEvent);

      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      });

      if (!pasteEvent.clipboardData) {
        Object.defineProperty(pasteEvent, 'clipboardData', {
          configurable: true,
          value: transfer,
        });
      }

      return target.dispatchEvent(pasteEvent);
    };

    const dispatchFileDrop = (target: HTMLElement): boolean => {
      const file = new File([attempt.content], attempt.fileName, {
        type: attempt.mimeType,
        lastModified: Date.now(),
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);

      const rect = target.getBoundingClientRect();
      const clientX = rect.left + Math.max(1, Math.min(rect.width - 1, rect.width / 2 || 1));
      const clientY = rect.top + Math.max(1, Math.min(rect.height - 1, rect.height / 2 || 1));
      const eventInit: DragEventInit = {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        composed: true,
        dataTransfer: transfer,
      };

      target.dispatchEvent(new DragEvent('dragenter', eventInit));
      target.dispatchEvent(new DragEvent('dragover', eventInit));
      target.dispatchEvent(new DragEvent('drop', eventInit));
      return true;
    };

    const waitForUploadOutcome = async (
      baselineState: {
        assignedNames: string[];
        previewCount: number;
        verificationHits: number;
      },
      timeoutMs: number
    ): Promise<UploadScriptResult> =>
      new Promise((resolve) => {
        const startedAt = Date.now();
        let settled = false;
        let intervalId = 0;
        let timeoutId = 0;
        let observer: MutationObserver | null = null;

        const finish = (result: UploadScriptResult) => {
          if (settled) {
            return;
          }

          settled = true;
          observer?.disconnect();
          if (intervalId) {
            window.clearInterval(intervalId);
          }
          if (timeoutId) {
            window.clearTimeout(timeoutId);
          }
          resolve(result);
        };

        const evaluate = () => {
          if (window.location.hostname !== 'gemini.google.com') {
            finish({
              error: 'Gemini page fallback navigated away from gemini.google.com before upload completed.',
              success: false,
              verified: false,
            });
            return;
          }

          const currentState = getCurrentState();
          if (currentState.previewCount > baselineState.previewCount) {
            finish({ success: true, verified: true });
            return;
          }

          if (currentState.verificationHits > baselineState.verificationHits) {
            finish({ success: true, verified: true });
            return;
          }

          const hasAssignedFile = currentState.assignedNames.includes(attempt.fileName);
          if (hasAssignedFile && Date.now() - startedAt >= 1200) {
            finish({ success: true, verified: false });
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
            error: `Gemini did not confirm the uploaded file (${attempt.fileName}).`,
            success: false,
            verified: false,
          });
        }, timeoutMs);

        evaluate();
      });

    const initialInput = findUploadInput();
    if (initialInput) {
      const baselineState = getCurrentState();
      assignFile(initialInput);
      return waitForUploadOutcome(baselineState, 9000);
    }

    const composer = await waitFor(() => findComposerInput(), 8000, 150);
    if (!composer) {
      throw new Error('Gemini composer was not found.');
    }

    const pasteBaselineState = getCurrentState();
    dispatchFilePaste(composer);
    const pasteResult = await waitForUploadOutcome(pasteBaselineState, 2200);
    if (pasteResult.success) {
      return pasteResult;
    }

    const composerRoot = getComposerRoot();
    if (composerRoot instanceof HTMLElement && composerRoot !== composer) {
      const secondaryPasteBaselineState = getCurrentState();
      dispatchFilePaste(composerRoot);
      const secondaryPasteResult = await waitForUploadOutcome(secondaryPasteBaselineState, 1800);
      if (secondaryPasteResult.success) {
        return secondaryPasteResult;
      }
    }

    const dropBaselineState = getCurrentState();
    dispatchFileDrop((composerRoot as HTMLElement | null) || composer);
    const dropResult = await waitForUploadOutcome(dropBaselineState, 1800);
    if (dropResult.success) {
      return dropResult;
    }

    const attachButton = await waitFor(() => findAttachButtonNearComposer(), 3000, 100);
    if (!attachButton) {
      throw new Error('Gemini upload button was not found near the composer.');
    }

    clickElement(attachButton);

    const directAfterAttachClick = await waitFor(() => findUploadInput(), 1200, 100);
    if (directAfterAttachClick) {
      const baselineState = getCurrentState();
      assignFile(directAfterAttachClick);
      return waitForUploadOutcome(baselineState, 9000);
    }

    const localUploadAction = await waitFor(() => findLocalUploadAction(attachButton), 1800, 100);
    if (!localUploadAction) {
      throw new Error('Gemini local upload action was not found after opening the uploader menu.');
    }

    clickElement(localUploadAction);

    const inputAfterAction =
      (await waitFor(() => findUploadInput(localUploadAction), 600, 100)) ||
      (await waitFor(() => findUploadInput(), 1800, 100));
    if (!inputAfterAction) {
      throw new Error('Gemini upload input was not found after opening the local upload action.');
    }

    const baselineState = getCurrentState();
    assignFile(inputAfterAction);
    return waitForUploadOutcome(baselineState, 9000);
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `Gemini page fallback failed: ${error.message}`
          : 'Gemini page fallback failed.',
    };
  }
}

async function uploadPreparedSourceToClaudeViaPageFallbackInPage(
  attempt: UploadAttempt
): Promise<UploadScriptResult> {
  try {
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const composerTerms = [
      'talk to claude',
      'message claude',
      'ask anything',
      '与 claude 对话',
      '给 claude 发送消息',
      '向 claude 发送消息',
      '输入消息',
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

    const normalizeText = (value: string | null | undefined): string =>
      (value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const describeElement = (element: Element): string =>
      normalizeText(
        [
          element.textContent || '',
          element.getAttribute('aria-label') || '',
          element.getAttribute('title') || '',
          element.getAttribute('data-testid') || '',
          element.getAttribute('data-test-id') || '',
          element.getAttribute('placeholder') || '',
        ].join(' ')
      );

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

    const acceptSupportsDocuments = (accept: string): boolean => {
      const normalized = accept.toLowerCase().trim();
      if (!normalized) {
        return true;
      }

      const tokens = normalized
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

      if (tokens.length === 0) {
        return true;
      }

      const supportsDocument = tokens.some((token) =>
        /(^text\/)|(^application\/)|(\.txt$)|(\.md$)|(\.markdown$)|(\.pdf$)|(\.docx?$)/.test(
          token
        )
      );
      const imageOnly = tokens.every(
        (token) =>
          token.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/.test(token)
      );
      return supportsDocument || !imageOnly;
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

    const getUploadInputs = (root: ParentNode = document): HTMLInputElement[] =>
      collectDeepElements(root).filter(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement &&
          element.type === 'file' &&
          !element.disabled &&
          acceptSupportsDocuments(element.getAttribute('accept') || '')
      );

    const findUploadInput = (root: ParentNode = document): HTMLInputElement | null =>
      getUploadInputs(root)[0] || null;

    const getAssignedFileNames = (): string[] =>
      getUploadInputs(document)
        .map((input) => input.files?.[0]?.name || '')
        .filter(Boolean);

    const countPreviewElements = (): number =>
      document.querySelectorAll(
        '[data-testid*="attachment"], [data-testid*="file"], [data-test-id*="attachment"], [data-test-id*="file"], [class*="attachment"], [class*="file-preview"], [class*="uploaded"]'
      ).length;

    const countVerificationHits = (): number => {
      const snapshot = normalizeText(document.body?.innerText || '');
      return verificationTerms.reduce((count, term) => {
        if (!term) {
          return count;
        }

        let hits = 0;
        let index = snapshot.indexOf(term);
        while (index !== -1) {
          hits += 1;
          index = snapshot.indexOf(term, index + term.length);
        }
        return count + hits;
      }, 0);
    };

    const getCurrentState = () => ({
      assignedNames: getAssignedFileNames(),
      previewCount: countPreviewElements(),
      verificationHits: countVerificationHits(),
    });

    const findComposerInput = (): HTMLElement | null => {
      const candidates = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          ((element instanceof HTMLTextAreaElement && !element.disabled) ||
            (element instanceof HTMLInputElement && !element.disabled) ||
            element.getAttribute('contenteditable') === 'true' ||
            element.getAttribute('role') === 'textbox')
      );

      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      return (
        candidates
          .map((element) => {
            const descriptor = describeElement(element);
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const horizontalDistance = viewportWidth
              ? Math.abs(centerX - viewportWidth / 2) / viewportWidth
              : 0;
            const verticalPreference = viewportHeight
              ? Math.max(0, 1 - Math.abs(centerY - viewportHeight * 0.7) / viewportHeight)
              : 0;

            let score = composerTerms.filter((term) => descriptor.includes(term)).length * 100;
            if (element instanceof HTMLTextAreaElement) {
              score += 24;
            }
            if (element instanceof HTMLInputElement) {
              score += 12;
            }
            if (element.getAttribute('contenteditable') === 'true') {
              score += 18;
            }
            if (element.closest('form')) {
              score += 24;
            }
            if (rect.width >= 320) {
              score += 22;
            }
            if (rect.height >= 40) {
              score += 12;
            }
            if (rect.top >= viewportHeight * 0.45) {
              score += 18;
            }
            score += Math.round(verticalPreference * 40);
            score += Math.round((1 - Math.min(horizontalDistance, 1)) * 20);

            return { element, score };
          })
          .sort((left, right) => right.score - left.score)[0]?.element || null
      );
    };

    const getComposerRoot = (): ParentNode | null => {
      const composer = findComposerInput();
      if (!composer) {
        return null;
      }

      return (
        composer.closest('form') ||
        composer.closest('[data-testid*="composer"]') ||
        composer.closest('[class*="composer"]') ||
        composer.parentElement ||
        null
      );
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

    const focusComposer = (target: HTMLElement): void => {
      target.focus();

      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        const valueLength = target.value.length;
        target.setSelectionRange(valueLength, valueLength);
        return;
      }

      if (target.getAttribute('contenteditable') === 'true') {
        const selection = window.getSelection();
        if (!selection) {
          return;
        }

        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };

    const dispatchFilePaste = (target: HTMLElement): boolean => {
      const file = new File([attempt.content], attempt.fileName, {
        type: attempt.mimeType,
        lastModified: Date.now(),
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);

      focusComposer(target);

      const beforeInputEvent = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        data: null,
        inputType: 'insertFromPaste',
      });
      target.dispatchEvent(beforeInputEvent);

      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      });

      if (!pasteEvent.clipboardData) {
        Object.defineProperty(pasteEvent, 'clipboardData', {
          configurable: true,
          value: transfer,
        });
      }

      return target.dispatchEvent(pasteEvent);
    };

    const waitForUploadOutcome = async (
      baselineState: {
        assignedNames: string[];
        previewCount: number;
        verificationHits: number;
      },
      timeoutMs: number
    ): Promise<UploadScriptResult> =>
      new Promise((resolve) => {
        const startedAt = Date.now();
        let settled = false;
        let intervalId = 0;
        let timeoutId = 0;
        let observer: MutationObserver | null = null;

        const finish = (result: UploadScriptResult) => {
          if (settled) {
            return;
          }

          settled = true;
          observer?.disconnect();
          if (intervalId) {
            window.clearInterval(intervalId);
          }
          if (timeoutId) {
            window.clearTimeout(timeoutId);
          }
          resolve(result);
        };

        const evaluate = () => {
          if (!/(^|\.)claude\.ai$/i.test(window.location.hostname)) {
            finish({
              error: 'Claude page fallback navigated away from claude.ai before upload completed.',
              success: false,
              verified: false,
            });
            return;
          }

          const currentState = getCurrentState();
          if (currentState.previewCount > baselineState.previewCount) {
            finish({ success: true, verified: true });
            return;
          }

          if (currentState.verificationHits > baselineState.verificationHits) {
            finish({ success: true, verified: true });
            return;
          }

          const hasAssignedFile = currentState.assignedNames.includes(attempt.fileName);
          if (hasAssignedFile && Date.now() - startedAt >= 1200) {
            finish({ success: true, verified: false });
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
            error: `Claude did not confirm the uploaded file (${attempt.fileName}).`,
            success: false,
            verified: false,
          });
        }, timeoutMs);

        evaluate();
      });

    const composer = await waitFor(() => findComposerInput(), 8000, 150);
    if (!composer) {
      throw new Error('Claude composer was not found.');
    }

    const pasteBaselineState = getCurrentState();
    dispatchFilePaste(composer);
    const pasteResult = await waitForUploadOutcome(pasteBaselineState, 2200);
    if (pasteResult.success) {
      return pasteResult;
    }

    const composerRoot = getComposerRoot();
    if (composerRoot instanceof HTMLElement && composerRoot !== composer) {
      const secondaryPasteBaselineState = getCurrentState();
      dispatchFilePaste(composerRoot);
      const secondaryPasteResult = await waitForUploadOutcome(secondaryPasteBaselineState, 1800);
      if (secondaryPasteResult.success) {
        return secondaryPasteResult;
      }
    }

    const uploadInput = await waitFor(() => findUploadInput(), 1200, 100);
    if (uploadInput) {
      const baselineState = getCurrentState();
      assignFile(uploadInput);
      return waitForUploadOutcome(baselineState, 9000);
    }

    throw new Error(`Claude did not accept the pasted file (${attempt.fileName}).`);
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `Claude page fallback failed: ${error.message}`
          : 'Claude page fallback failed.',
    };
  }
}

async function uploadPreparedSourceToGrokViaPageFallbackInPage(
  attempt: UploadAttempt
): Promise<UploadScriptResult> {
  try {
    const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    const composerTerms = [
      'ask anything',
      'ask grok',
      'message grok',
      'talk to grok',
      'what do you want',
      '向 grok 提问',
      '给 grok 发送消息',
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

    const normalizeText = (value: string | null | undefined): string =>
      (value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const describeElement = (element: Element): string =>
      normalizeText(
        [
          element.textContent || '',
          element.getAttribute('aria-label') || '',
          element.getAttribute('title') || '',
          element.getAttribute('data-testid') || '',
          element.getAttribute('data-test-id') || '',
          element.getAttribute('placeholder') || '',
        ].join(' ')
      );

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

    const acceptSupportsDocuments = (accept: string): boolean => {
      const normalized = accept.toLowerCase().trim();
      if (!normalized) {
        return true;
      }

      const tokens = normalized
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

      if (tokens.length === 0) {
        return true;
      }

      const supportsDocument = tokens.some((token) =>
        /(^text\/)|(^application\/)|(\.txt$)|(\.md$)|(\.markdown$)|(\.pdf$)|(\.docx?$)/.test(
          token
        )
      );
      const imageOnly = tokens.every(
        (token) =>
          token.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|heic)$/.test(token)
      );
      return supportsDocument || !imageOnly;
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

    const getUploadInputs = (root: ParentNode = document): HTMLInputElement[] =>
      collectDeepElements(root).filter(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement &&
          element.type === 'file' &&
          !element.disabled &&
          acceptSupportsDocuments(element.getAttribute('accept') || '')
      );

    const findUploadInput = (root: ParentNode = document): HTMLInputElement | null =>
      getUploadInputs(root)[0] || null;

    const getAssignedFileNames = (): string[] =>
      getUploadInputs(document)
        .map((input) => input.files?.[0]?.name || '')
        .filter(Boolean);

    const countPreviewElements = (): number =>
      document.querySelectorAll(
        '[data-testid*="attachment"], [data-testid*="file"], [data-test-id*="attachment"], [data-test-id*="file"], [class*="attachment"], [class*="file-preview"], [class*="uploaded"]'
      ).length;

    const countVerificationHits = (): number => {
      const snapshot = normalizeText(document.body?.innerText || '');
      return verificationTerms.reduce((count, term) => {
        if (!term) {
          return count;
        }

        let hits = 0;
        let index = snapshot.indexOf(term);
        while (index !== -1) {
          hits += 1;
          index = snapshot.indexOf(term, index + term.length);
        }
        return count + hits;
      }, 0);
    };

    const getCurrentState = () => ({
      assignedNames: getAssignedFileNames(),
      previewCount: countPreviewElements(),
      verificationHits: countVerificationHits(),
    });

    const findComposerInput = (): HTMLElement | null => {
      const candidates = collectDeepElements(document).filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement &&
          isElementVisible(element) &&
          ((element instanceof HTMLTextAreaElement && !element.disabled) ||
            (element instanceof HTMLInputElement && !element.disabled) ||
            element.getAttribute('contenteditable') === 'true' ||
            element.getAttribute('role') === 'textbox')
      );

      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      return (
        candidates
          .map((element) => {
            const descriptor = describeElement(element);
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const horizontalDistance = viewportWidth
              ? Math.abs(centerX - viewportWidth / 2) / viewportWidth
              : 0;
            const verticalPreference = viewportHeight
              ? Math.max(0, 1 - Math.abs(centerY - viewportHeight * 0.7) / viewportHeight)
              : 0;

            let score = composerTerms.filter((term) => descriptor.includes(term)).length * 100;
            if (element instanceof HTMLTextAreaElement) {
              score += 24;
            }
            if (element instanceof HTMLInputElement) {
              score += 12;
            }
            if (element.getAttribute('contenteditable') === 'true') {
              score += 18;
            }
            if (element.closest('form')) {
              score += 24;
            }
            if (rect.width >= 320) {
              score += 22;
            }
            if (rect.height >= 40) {
              score += 12;
            }
            if (rect.top >= viewportHeight * 0.45) {
              score += 18;
            }
            score += Math.round(verticalPreference * 40);
            score += Math.round((1 - Math.min(horizontalDistance, 1)) * 20);

            return { element, score };
          })
          .sort((left, right) => right.score - left.score)[0]?.element || null
      );
    };

    const getComposerRoot = (): ParentNode | null => {
      const composer = findComposerInput();
      if (!composer) {
        return null;
      }

      return (
        composer.closest('form') ||
        composer.closest('[data-testid*="composer"]') ||
        composer.closest('[class*="composer"]') ||
        composer.parentElement ||
        null
      );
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

    const focusComposer = (target: HTMLElement): void => {
      target.focus();

      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        const valueLength = target.value.length;
        target.setSelectionRange(valueLength, valueLength);
        return;
      }

      if (target.getAttribute('contenteditable') === 'true') {
        const selection = window.getSelection();
        if (!selection) {
          return;
        }

        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    };

    const dispatchFilePaste = (target: HTMLElement): boolean => {
      const file = new File([attempt.content], attempt.fileName, {
        type: attempt.mimeType,
        lastModified: Date.now(),
      });
      const transfer = new DataTransfer();
      transfer.items.add(file);

      focusComposer(target);

      const beforeInputEvent = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        data: null,
        inputType: 'insertFromPaste',
      });
      target.dispatchEvent(beforeInputEvent);

      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      });

      if (!pasteEvent.clipboardData) {
        Object.defineProperty(pasteEvent, 'clipboardData', {
          configurable: true,
          value: transfer,
        });
      }

      return target.dispatchEvent(pasteEvent);
    };

    const waitForUploadOutcome = async (
      baselineState: {
        assignedNames: string[];
        previewCount: number;
        verificationHits: number;
      },
      timeoutMs: number
    ): Promise<UploadScriptResult> =>
      new Promise((resolve) => {
        const startedAt = Date.now();
        let settled = false;
        let intervalId = 0;
        let timeoutId = 0;
        let observer: MutationObserver | null = null;

        const finish = (result: UploadScriptResult) => {
          if (settled) {
            return;
          }

          settled = true;
          observer?.disconnect();
          if (intervalId) {
            window.clearInterval(intervalId);
          }
          if (timeoutId) {
            window.clearTimeout(timeoutId);
          }
          resolve(result);
        };

        const evaluate = () => {
          if (!/(^|\.)grok\.com$/i.test(window.location.hostname)) {
            finish({
              error: 'Grok page fallback navigated away from grok.com before upload completed.',
              success: false,
              verified: false,
            });
            return;
          }

          const currentState = getCurrentState();
          if (currentState.previewCount > baselineState.previewCount) {
            finish({ success: true, verified: true });
            return;
          }

          if (currentState.verificationHits > baselineState.verificationHits) {
            finish({ success: true, verified: true });
            return;
          }

          const hasAssignedFile = currentState.assignedNames.includes(attempt.fileName);
          if (hasAssignedFile && Date.now() - startedAt >= 1200) {
            finish({ success: true, verified: false });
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
            error: `Grok did not confirm the uploaded file (${attempt.fileName}).`,
            success: false,
            verified: false,
          });
        }, timeoutMs);

        evaluate();
      });

    const composer = await waitFor(() => findComposerInput(), 8000, 150);
    if (!composer) {
      throw new Error('Grok composer was not found.');
    }

    const pasteBaselineState = getCurrentState();
    dispatchFilePaste(composer);
    const pasteResult = await waitForUploadOutcome(pasteBaselineState, 2200);
    if (pasteResult.success) {
      return pasteResult;
    }

    const composerRoot = getComposerRoot();
    if (composerRoot instanceof HTMLElement && composerRoot !== composer) {
      const secondaryPasteBaselineState = getCurrentState();
      dispatchFilePaste(composerRoot);
      const secondaryPasteResult = await waitForUploadOutcome(secondaryPasteBaselineState, 1800);
      if (secondaryPasteResult.success) {
        return secondaryPasteResult;
      }
    }

    const uploadInput = await waitFor(() => findUploadInput(), 1200, 100);
    if (uploadInput) {
      const baselineState = getCurrentState();
      assignFile(uploadInput);
      return waitForUploadOutcome(baselineState, 9000);
    }

    throw new Error(`Grok did not accept the pasted file (${attempt.fileName}).`);
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `Grok page fallback failed: ${error.message}`
          : 'Grok page fallback failed.',
    };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
