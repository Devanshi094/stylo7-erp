// Installs / removes the Stylo7 IMS as a Windows service (needs an elevated prompt; use scripts\install-service.ps1).
//   node scripts/service.mjs install | uninstall
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Service } = require('node-windows');

const root = path.resolve(import.meta.dirname, '..');
const script = path.join(root, 'server', 'dist', 'index.js');
const cmd = process.argv[2];

const svc = new Service({
  name: 'Stylo7IMS',
  description: 'Stylo7 inventory management system (API + web UI) with TallyPrime sync.',
  script,
  // production mode (strict), background Tally sync on; secrets stay in app\.env
  env: [{ name: 'NODE_ENV', value: 'production' }, { name: 'TALLY_AUTOSYNC', value: '1' }],
  // restart after a crash: wait 2 s, back off by 50% each time, give up after 10 quick failures in a row
  wait: 2, grow: 0.5, maxRestarts: 10, abortOnError: false,
});

svc.on('install', () => { console.log('Service installed. Starting…'); svc.start(); });
svc.on('alreadyinstalled', () => console.log('Service is already installed.'));
svc.on('start', () => console.log('Service started.'));
svc.on('uninstall', () => console.log('Service removed.'));
svc.on('alreadyuninstalled', () => console.log('Service was not installed.'));
svc.on('invalidinstallation', () => console.log('Installation looks invalid; remove it first (uninstall) and retry.'));
svc.on('error', (e) => console.log('ERROR:', e?.message ?? e));

if (cmd === 'install') {
  if (!fs.existsSync(script)) { console.error(`Missing ${script}. Run: npm run build`); process.exit(1); }
  if (!fs.existsSync(path.join(root, '.env'))) { console.error('Missing .env (copy .env.example and fill it in).'); process.exit(1); }
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) { console.error('Missing web\\dist. Run: npm run build'); process.exit(1); }
  svc.install();
} else if (cmd === 'uninstall') svc.uninstall();
else { console.error('Usage: node scripts/service.mjs install | uninstall'); process.exit(1); }
