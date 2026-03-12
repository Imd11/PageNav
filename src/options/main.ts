// Options 主脚本
import type { PageNavSettings, PageNavTheme } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';

let settings: PageNavSettings = { ...DEFAULT_SETTINGS };

// DOM 元素
const enabledToggle = document.getElementById('enabledToggle') as HTMLDivElement;
const ruleModeGroup = document.getElementById('ruleMode') as HTMLDivElement;
const ruleModeButtons = Array.from(
  ruleModeGroup.querySelectorAll<HTMLButtonElement>('.segment')
);
const ruleModeHint = document.getElementById('ruleModeHint') as HTMLSpanElement;
const blacklistTextarea = document.getElementById('blacklist') as HTMLTextAreaElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement;
const toast = document.getElementById('toast') as HTMLDivElement;

/**
 * 初始化
 */
async function init(): Promise<void> {
  // 加载设置
  await loadSettings();

  // 渲染到表单
  renderSettings();

  // 绑定事件
  bindEvents();
}

/**
 * 加载设置
 */
async function loadSettings(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
    if (response.success && response.data) {
      settings = { ...DEFAULT_SETTINGS, ...response.data };
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
}

/**
 * 渲染设置到表单
 */
function renderSettings(): void {
  // 启用状态
  updateToggle(enabledToggle, settings.enabled);

  // 设置页沿用当前主题
  applyOptionsTheme(settings.theme);

  // 规则模式
  setRuleMode(settings.domainWhitelistMode ? 'whitelist' : 'blacklist');
  updateRuleModeCopy();

  // 站点列表
  blacklistTextarea.value = settings.domainBlacklist.join('\n');
}

/**
 * 更新切换按钮状态
 */
function updateToggle(el: HTMLDivElement, active: boolean): void {
  if (active) {
    el.classList.add('active');
  } else {
    el.classList.remove('active');
  }
}

/**
 * 切换按钮点击处理
 */
function handleToggleClick(el: HTMLDivElement): boolean {
  const isActive = el.classList.contains('active');
  updateToggle(el, !isActive);
  return !isActive;
}

/**
 * 从表单收集设置
 */
function collectSettings(): PageNavSettings {
  return {
    ...settings,
    enabled: enabledToggle.classList.contains('active'),
    domainBlacklist: blacklistTextarea.value
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
    domainWhitelistMode: getRuleMode() === 'whitelist',
  };
}

function applyOptionsTheme(theme: PageNavTheme): void {
  document.body.dataset.theme = theme;
}

function updateRuleModeCopy(): void {
  if (getRuleMode() === 'whitelist') {
    ruleModeHint.textContent = '只有列表中的网站会显示 PageNav。';
    return;
  }

  ruleModeHint.textContent = '列表中的网站不会显示 PageNav。';
}

function getRuleMode(): 'blacklist' | 'whitelist' {
  const activeButton = ruleModeButtons.find((button) => button.classList.contains('active'));
  return activeButton?.dataset.value === 'whitelist' ? 'whitelist' : 'blacklist';
}

function setRuleMode(mode: 'blacklist' | 'whitelist'): void {
  ruleModeButtons.forEach((button) => {
    if (button.dataset.value === mode) {
      button.classList.add('active');
    } else {
      button.classList.remove('active');
    }
  });
}

/**
 * 保存设置
 */
async function saveSettings(): Promise<void> {
  try {
    const newSettings = collectSettings();
    await chrome.runtime.sendMessage({
      type: 'SET_SETTINGS',
      payload: newSettings,
    });
    settings = newSettings;
    showToast('设置已保存');
  } catch (e) {
    console.error('Failed to save settings:', e);
    showToast('保存失败');
  }
}

/**
 * 重置设置
 */
async function resetSettings(): Promise<void> {
  settings = { ...DEFAULT_SETTINGS };
  renderSettings();
  await saveSettings();
  showToast('已重置为默认设置');
}

/**
 * 显示提示
 */
function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => {
    toast.classList.remove('show');
  }, 2000);
}

/**
 * 绑定事件
 */
function bindEvents(): void {
  // 切换按钮
  enabledToggle.addEventListener('click', () => handleToggleClick(enabledToggle));
  ruleModeButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.value === 'whitelist' ? 'whitelist' : 'blacklist';
      setRuleMode(mode);
      updateRuleModeCopy();
    });
  });

  // 保存按钮
  saveBtn.addEventListener('click', saveSettings);

  // 重置按钮
  resetBtn.addEventListener('click', resetSettings);
}

// 初始化
init();
