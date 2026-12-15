import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The installed `netlobby` package folder, wherever the workspace keeps it — its dev server runs from there. */
export const NETLOBBY_DIR = realpathSync(fileURLToPath(new URL('../node_modules/@domgame-netkit/netlobby', import.meta.url)));
