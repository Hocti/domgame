import { app, BrowserWindow, ipcMain } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normaliseRemoteDevUrl } from './remoteDevUrl';

const CONNECT_CHANNEL = 'remote-dev:connect';
const LAST_URL_FILE = 'remote-dev-url.txt';

function lastUrlPath(): string {
	return path.join(app.getPath('userData'), LAST_URL_FILE);
}

function savedUrl(): string {
	try {
		return normaliseRemoteDevUrl(readFileSync(lastUrlPath(), 'utf8')) ?? '';
	} catch {
		return '';
	}
}

function saveUrl(url: string): void {
	try {
		writeFileSync(lastUrlPath(), `${url}\n`, 'utf8');
	} catch {
		// A read-only user-data directory should not prevent a one-off test connection.
	}
}

function escapeHtml(value: string): string {
	return value.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
	);
}

function launcherPage(initialUrl: string): string {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Steam Remote Dev</title>
<style>
  :root { color-scheme: dark; font-family: system-ui, sans-serif; background: #10131a; color: #f3f5f7; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
  main { box-sizing: border-box; width: min(560px, 100%); padding: 36px; }
  h1 { margin: 0 0 8px; font-size: 26px; } p { color: #b8c0cc; line-height: 1.45; }
  label { display: block; margin: 26px 0 8px; font-weight: 650; }
  input { box-sizing: border-box; width: 100%; border: 1px solid #4a5568; border-radius: 7px; padding: 12px; font: inherit; background: #181d27; color: inherit; }
  button { margin-top: 16px; border: 0; border-radius: 7px; padding: 11px 18px; font: inherit; font-weight: 700; background: #5ea9ff; color: #061426; cursor: pointer; }
  #error { min-height: 1.3em; margin: 10px 0 0; color: #ff9d9d; }
</style>
<main>
  <h1>Steam Remote Dev</h1>
  <p>Enter the Vite URL on the development machine. This build opens DevTools and loads that server directly.</p>
  <form id="connect-form">
    <label for="server-url">Vite URL</label>
    <input id="server-url" type="url" required autocomplete="url" spellcheck="false" placeholder="https://192.168.1.160:5173/" value="${escapeHtml(initialUrl)}">
    <button type="submit">Connect</button>
    <p id="error" role="alert"></p>
  </form>
</main>
<script>
  const form = document.querySelector('#connect-form');
  const input = document.querySelector('#server-url');
  const error = document.querySelector('#error');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const url = new URL(input.value.trim());
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
      url.hash = '';
      window.__REMOTE_DEV_LAUNCHER__.connect(url.href);
    } catch {
      error.textContent = 'Enter a complete HTTP or HTTPS URL, for example https://192.168.1.160:5173/.';
    }
  });
  input.focus();
  input.select();
</script>
</html>`;
}

/** Open the packaged test shell's URL prompt, then hand its validated URL to the normal shell window. */
export function openRemoteDevLauncher(args: {
	preload: string;
	onConnect: (url: string) => void;
	onCancel: () => void;
}): BrowserWindow {
	const launcher = new BrowserWindow({
		width: 620,
		height: 390,
		resizable: false,
		show: false,
		backgroundColor: '#10131a',
		autoHideMenuBar: true,
		webPreferences: { preload: args.preload, contextIsolation: true, sandbox: true },
	});

	let connected = false;
	const connect = (event: Electron.IpcMainEvent, raw: unknown): void => {
		if (event.sender.id !== launcher.webContents.id || typeof raw !== 'string') return;
		const url = normaliseRemoteDevUrl(raw);
		if (!url) return;
		connected = true;
		ipcMain.removeListener(CONNECT_CHANNEL, connect);
		saveUrl(url);
		// Create the game first: otherwise closing the only window fires window-all-closed and
		// Electron quits before the normal shell window is made.
		args.onConnect(url);
		launcher.close();
	};
	ipcMain.on(CONNECT_CHANNEL, connect);
	launcher.once('closed', () => {
		ipcMain.removeListener(CONNECT_CHANNEL, connect);
		if (!connected) args.onCancel();
	});
	launcher.once('ready-to-show', () => launcher.show());
	void launcher.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(launcherPage(savedUrl()))}`);
	return launcher;
}
