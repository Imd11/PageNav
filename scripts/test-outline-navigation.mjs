import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  const page = join(temporary, 'test.html');
  await writeFile(page, `<!doctype html><meta charset="utf-8"><style>body,h2{margin:0}</style><body><script>${code.replace(/<\/script/gi, '<\\/script')}</script>`);

  const results = await new Promise((resolve, reject) => {
    const child = spawn(browser, [
      '--headless', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-component-update',
      `--user-data-dir=${join(temporary, 'profile')}`,
      '--dump-dom', pathToFileURL(page).href,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let parsed;
    let parseError;
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Chrome timed out. ${stderr.slice(-2000)}`));
    }, 30000);
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/<pre id="pagenav-test-results">([^<]*)<\/pre>/);
      if (!match || parsed || parseError) return;
      try {
        parsed = JSON.parse(decodeURIComponent(match[1]));
      } catch (error) {
        parseError = error;
      }
      child.kill('SIGTERM');
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('close', () => {
      clearTimeout(timeout);
      if (parseError) reject(parseError);
      else if (parsed) resolve(parsed);
      else reject(new Error(`Chrome returned no test results. ${stderr.slice(-2000)}`));
    });
  });
  for (const result of results) {
    console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.name}${result.error ? `: ${result.error}` : ''}`);
  }
  assert.equal(results.filter(result => !result.pass).length, 0, 'Outline navigation regression');
  console.log(`${results.length} browser checks passed.`);
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
