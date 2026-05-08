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
  ['signup.html', 'signup.html'],
  ['account.html', 'account.html'],
  ['auth-client.js', 'auth-client.js'],
  ['auth-ui.js', 'auth-ui.js'],
  ['billing-client.js', 'billing-client.js'],
  ['billing.js', 'billing.js'],
  ['extension-bridge.js', 'extension-bridge.js'],
  ['login.js', 'login.js'],
  ['account.js', 'account.js'],
  ['promo-client.js', 'promo-client.js'],
  ['supabase-config.js', 'supabase-config.js'],
  ['privacy-policy.html', 'privacy-policy.html'],
  ['google31938ccf61c6acb.html', 'google31938ccf61c6acb.html'],
  ['assets/login-visual.jpg', 'assets/login-visual.jpg'],
  ['assets/demo-poster.jpg', 'assets/demo-poster.jpg'],
  ['../demo.mp4', 'assets/demo.mp4'],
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
console.log('Landing page files synced to public/.');
