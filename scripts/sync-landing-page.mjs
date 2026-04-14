import { copyFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, '..');
const sourceDir = join(projectRoot, 'landing-page');
const publicDir = join(projectRoot, 'public');
const privacySourcePath = join(projectRoot, 'privacy-site', 'index.html');

const filesToCopy = [
  ['index.html', 'index.html'],
  ['login.html', 'login.html'],
  ['signup.html', 'signup.html'],
  ['account.html', 'account.html'],
  ['auth-client.js', 'auth-client.js'],
  ['auth-ui.js', 'auth-ui.js'],
  ['billing-client.js', 'billing-client.js'],
  ['billing.js', 'billing.js'],
  ['extension-bridge.js', 'extension-bridge.js'],
  ['login.js', 'login.js'],
  ['account.js', 'account.js'],
  ['supabase-config.js', 'supabase-config.js'],
  ['assets/login-visual.jpg', 'assets/login-visual.jpg'],
];

mkdirSync(publicDir, { recursive: true });

for (const [sourceName, targetName] of filesToCopy) {
  const sourcePath = join(sourceDir, sourceName);
  const targetPath = join(publicDir, targetName);
  const targetDir = dirname(targetPath);

  if (!existsSync(sourcePath)) {
    throw new Error(`Missing landing page source file: ${sourcePath}`);
  }

  mkdirSync(targetDir, { recursive: true });
  copyFileSync(sourcePath, targetPath);
}

copyFileSync(privacySourcePath, join(publicDir, 'privacy-policy.html'));

console.log('Landing page files synced to public/.');
