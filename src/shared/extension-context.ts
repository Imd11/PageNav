const EXTENSION_CONTEXT_INVALIDATED = 'Extension context invalidated';

export function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

export function isExtensionContextError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(EXTENSION_CONTEXT_INVALIDATED);
}

export async function safeRuntimeSendMessage<TResponse>(message: unknown): Promise<TResponse> {
  if (!isExtensionContextValid()) {
    throw new Error(EXTENSION_CONTEXT_INVALIDATED);
  }

  return chrome.runtime.sendMessage(message) as Promise<TResponse>;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  let timeoutId: number | null = null;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
}
