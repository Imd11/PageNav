/**
 * 打包脚本
 * 将构建产物打包为可发布的 Chrome 扩展
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, '..');
const distDir = join(projectRoot, 'dist');
const packageDir = join(projectRoot, 'package');

console.log('Starting package process...');

// 清理旧的 package 目录
try {
  rmSync(packageDir, { recursive: true });
} catch {}

// 创建 package 目录
mkdirSync(packageDir, { recursive: false });

// 复制 dist 目录内容
cpSync(distDir, packageDir, { recursive: true });

// 复制 public 目录中的静态资源
const publicDir = join(projectRoot, 'public');
cpSync(join(publicDir, 'manifest.json'), join(packageDir, 'manifest.json'));

// 复制 assets 目录
mkdirSync(join(packageDir, 'assets'), { recursive: true });
try {
  cpSync(join(publicDir, 'assets'), join(packageDir, 'assets'), { recursive: true });
} catch {
  console.warn('No assets directory found');
}

console.log('Package created at:', packageDir);
console.log('Done!');
