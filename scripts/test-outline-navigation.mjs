import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exercise the real analyzer and tracker in a browser, without new dependencies.
const browser = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find(existsSync);
assert.ok(browser, 'Install Chrome/Chromium or set CHROME_BIN to its executable.');
const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'pagenav-outline-test-'));
let server;

try {
  const result = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(root, 'tests/outline-navigation.browser.ts'),
        name: 'OutlineNavigationTest',
        formats: ['iife'],
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(item => item.output);
  const code = outputs.filter(item => item.type === 'chunk').map(item => item.code).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><style>body,h2{margin:0}</style><body><script>${code.replace(/<\/script/gi, '<\\/script')}</script>`;
  // A local HTTP origin lets the real History API exercise SPA pathname and
  // query routes; file: documents prohibit rewriting their pathname.
  server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const testUrl = `http://127.0.0.1:${server.address().port}/test.html`;

  // dump-dom can exit before async navigation tests finish. Use the browser's
  // completion promise and real compositor time instead of a fixed sleep.
  const profile = join(temporary, 'profile');
  const child = spawn(browser, [
    '--headless', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let launchError;
  child.on('error', error => { launchError = error; });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  let socket;
  const pending = new Map();
  let nextId = 0;
  let timeout;
  try {
    const deadline = Date.now() + 10000;
    let port;
    while (!port && Date.now() < deadline) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw new Error(`Chrome exited: ${stderr}`);
      try {
        port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
      } catch { /* Chrome is still starting. */ }
      if (!port) await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(port, `Chrome did not expose its test endpoint. ${stderr}`);
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = tabs.find(tab => tab.type === 'page');
    assert.ok(target, 'Chrome must have a test page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(JSON.stringify(message.error)));
      else request.resolve(message.result);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const loaded = new Promise(resolve => {
      const listener = event => {
        if (JSON.parse(event.data).method !== 'Page.loadEventFired') return;
        socket.removeEventListener('message', listener);
        resolve();
      };
      socket.addEventListener('message', listener);
    });
    const completed = (async () => {
      await send('Page.navigate', { url: testUrl });
      await loaded;
      const response = await send('Runtime.evaluate', {
        expression: 'window.pageNavTestResults', awaitPromise: true, returnByValue: true,
      });
      assert.ok(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
      assert.ok(Array.isArray(response.result?.value), 'Browser must return completed test results');
      return response.result.value;
    })();
    const expired = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`Chrome tests timed out. ${stderr}`)), 120000);
    });
    const results = await Promise.race([completed, expired]);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const reduced = await send('Runtime.evaluate', {
      expression: 'window.pageNavReducedMotionResults()', awaitPromise: true, returnByValue: true,
    });
    assert.ok(!reduced.exceptionDetails, JSON.stringify(reduced.exceptionDetails));
    results.push(...reduced.result.value);
    for (const result of results) {
      console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.name}${result.error ? `: ${result.error}` : ''}`);
    }
    assert.equal(results.filter(result => !result.pass).length, 0, 'Outline navigation regression');
    console.log(`${results.length} browser checks passed.`);
  } finally {
    clearTimeout(timeout);
    socket?.close();
    for (const request of pending.values()) request.reject(new Error('Test browser closed'));
    pending.clear();
    if (child.exitCode === null) {
      const stopped = new Promise(resolve => child.once('close', resolve));
      child.kill('SIGTERM');
      await stopped;
    }
  }
} finally {
  server?.closeAllConnections();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
