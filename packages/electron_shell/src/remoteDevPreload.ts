// The Remote Dev launcher has one, intentionally tiny, bridge. Its page is local static HTML;
// the entered URL is validated again in the main process before it can replace that page.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('__REMOTE_DEV_LAUNCHER__', {
	connect: (url: string) => ipcRenderer.send('remote-dev:connect', url),
});
