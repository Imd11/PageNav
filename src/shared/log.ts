const isDev = typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';

/**
 * 日志工具
 * 开发环境输出详细日志，生产环境默认关闭
 */
export const logger = {
  debug(...args: unknown[]): void {
    if (isDev) {
      console.debug('[PageNav]', ...args);
    }
  },

  info(...args: unknown[]): void {
    if (isDev) {
      console.info('[PageNav]', ...args);
    }
  },

  warn(...args: unknown[]): void {
    console.warn('[PageNav]', ...args);
  },

  error(...args: unknown[]): void {
    console.error('[PageNav]', ...args);
  },
};

export default logger;
