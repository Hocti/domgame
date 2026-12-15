// pnpm i18n:sync   [--game game2] [--force] [--dry]
//
// extract → translate → import, forwarding every flag to all three (a plain `a && b && c`
// npm script would hand the flags to `c` only). Stops at the first failure, like `&&`.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);

for (const step of ['extract.mjs', 'translate.mjs', 'importCSV.mjs']) {
	execFileSync(process.execPath, [fileURLToPath(new URL(step, import.meta.url)), ...args], { stdio: 'inherit' });
}
