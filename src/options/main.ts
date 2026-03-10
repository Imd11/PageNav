// Options 主脚本
import type { PageNavSettings, PageNavTheme } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/constants';

let settings: PageNavSettings = { ...DEFAULT_SETTINGS };

// DOM 元素
const enabledToggle = document.getElementById('enabledToggle') as HTMLDivElement;
const triggerModeSelect = document.getElementById('triggerMode') as HTMLSelectElement;
const panelWidthInput = document.getElementById('panelWidth') as HTMLInputElement;
const themeSelect = document.getElementById('theme') as HTMLSelectElement;
const smoothScrollToggle = document.getElementById('smoothScrollToggle') as HTMLDivElement;
const minHeadingsInput = document.getElementById('minHeadings') as HTMLInputElement;
const autoHideToggle = document.getElementById('autoHideToggle') as HTMLDivElement;
const blacklistTextarea = document.getElementById('blacklist') as HTMLTextAreaElement;
const whitelistModeToggle = document.getElementById('whitelistModeToggle') as HTMLDivElement;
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

  // 触发方式
  triggerModeSelect.value = settings.triggerMode;

  // 面板宽度
  panelWidthInput.value = String(settings.panelWidth);

  // 主题
  themeSelect.value = settings.theme;
  applyOptionsTheme(settings.theme);

  // 平滑滚动
  updateToggle(smoothScrollToggle, settings.smoothScroll);

  // 最小标题数量
  minHeadingsInput.value = String(settings.minHeadings);

  // 自动隐藏
  updateToggle(autoHideToggle, settings.autoHideWhenEmpty);

  // 黑名单
  blacklistTextarea.value = settings.domainBlacklist.join('\n');

  // 白名单模式
  updateToggle(whitelistModeToggle, settings.domainWhitelistMode);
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
    enabled: enabledToggle.classList.contains('active'),
    triggerMode: triggerModeSelect.value as 'hover' | 'click',
    panelWidth: parseInt(panelWidthInput.value, 10) || 300,
    theme: themeSelect.value as PageNavSettings['theme'],
    smoothScroll: smoothScrollToggle.classList.contains('active'),
    minHeadings: parseInt(minHeadingsInput.value, 10) || 2,
    autoHideWhenEmpty: autoHideToggle.classList.contains('active'),
    domainBlacklist: blacklistTextarea.value
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
    domainWhitelistMode: whitelistModeToggle.classList.contains('active'),
  };
}

function applyOptionsTheme(theme: PageNavTheme): void {
  document.body.dataset.theme = theme;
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
  smoothScrollToggle.addEventListener('click', () => handleToggleClick(smoothScrollToggle));
  autoHideToggle.addEventListener('click', () => handleToggleClick(autoHideToggle));
  whitelistModeToggle.addEventListener('click', () => handleToggleClick(whitelistModeToggle));
  themeSelect.addEventListener('change', () => {
    applyOptionsTheme(themeSelect.value as PageNavTheme);
  });

  // 保存按钮
  saveBtn.addEventListener('click', saveSettings);

  // 重置按钮
  resetBtn.addEventListener('click', resetSettings);
}

// 初始化
init();
