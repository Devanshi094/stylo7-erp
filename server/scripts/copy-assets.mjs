// tsc only emits .js; copy the non-TS assets the server reads at runtime
import fs from 'node:fs';
fs.mkdirSync('dist/db', { recursive: true });
fs.mkdirSync('dist/db/migrations', { recursive: true });
for (const f of fs.readdirSync('src/db/migrations')) fs.copyFileSync('src/db/migrations/' + f, 'dist/db/migrations/' + f);
console.log('copied migrations');
