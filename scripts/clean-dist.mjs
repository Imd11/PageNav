import { existsSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, '..');
const distDir = join(projectRoot, 'dist');

if (existsSync(distDir)) {
  rmSync(distDir, { force: true, recursive: true });
  console.log('Removed dist/.');
}
