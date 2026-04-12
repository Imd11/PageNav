import { copyFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, '..');
const sourceDir = join(projectRoot, 'landing-page');
const publicDir = join(projectRoot, 'public');

const filesToCopy = [
  ['index.html', 'index.html'],
  ['login.html', 'login.html'],
  ['auth-client.js', 'auth-client.js'],
  ['auth-ui.js', 'auth-ui.js'],
  ['extension-bridge.js', 'extension-bridge.js'],
  ['login.js', 'login.js'],
  ['supabase-config.js', 'supabase-config.js'],
];

mkdirSync(publicDir, { recursive: true });

for (const [sourceName, targetName] of filesToCopy) {
  const sourcePath = join(sourceDir, sourceName);
  const targetPath = join(publicDir, targetName);

  if (!existsSync(sourcePath)) {
    throw new Error(`Missing landing page source file: ${sourcePath}`);
  }

  copyFileSync(sourcePath, targetPath);
}

console.log('Landing page files synced to public/.');
