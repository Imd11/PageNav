/**
 * 打包脚本
 * 将构建产物整理为可发布的浏览器扩展，并输出可直接上传的 zip。
 */

import { execSync } from 'child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, '..');
const distDir = join(projectRoot, 'dist');
const publicDir = join(projectRoot, 'public');
const manifestPath = join(publicDir, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const target = process.argv[2] || 'chrome';

if (!['chrome', 'edge'].includes(target)) {
  throw new Error(`Unsupported package target: ${target}`);
}

const packageDirName = target === 'edge' ? 'package-edge' : 'package';
const packageDir = join(projectRoot, packageDirName);
const zipFileName =
  target === 'edge'
    ? `PageNav-${manifest.version}-edge.zip`
    : `PageNav-${manifest.version}.zip`;
const zipPath = join(projectRoot, zipFileName);

console.log(`Starting ${target} package process for v${manifest.version}...`);

rmSync(packageDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });

mkdirSync(packageDir, { recursive: true });

cpSync(distDir, packageDir, { recursive: true });
cpSync(manifestPath, join(packageDir, 'manifest.json'));

try {
  cpSync(join(publicDir, 'assets'), join(packageDir, 'assets'), { recursive: true });
} catch {
  console.warn('No assets directory found');
}

try {
  cpSync(join(publicDir, '_locales'), join(packageDir, '_locales'), { recursive: true });
} catch {
  console.warn('No _locales directory found');
}

execSync(`zip -qr "${zipPath}" .`, {
  cwd: packageDir,
  stdio: 'inherit'
});

console.log('Package directory created at:', packageDir);
console.log('Zip created at:', zipPath);
console.log('Done!');
