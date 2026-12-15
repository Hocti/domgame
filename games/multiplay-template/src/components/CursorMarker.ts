// A display-only label for a remote cursor on an expanded choice. It deliberately has no input
// role: its parent owns navigation, and the marker is only the replicated presentation of it.
import { DguElement, register, html } from 'domgameui';
import { reactive } from './reactive';

export class CursorMarker extends DguElement {
	static readonly tag = 'app-cursor-marker';
	declare labels: string;

	render() {
		return this.labels
			? html`<span
					class="app-cursor-marker pointer-events-none whitespace-nowrap rounded-md border border-accent/70 bg-black/80 px-1.5 py-0.5 text-[0.6rem] font-bold leading-none text-accent"
				>
					${this.labels}
				</span>`
			: null;
	}
}
reactive(CursorMarker, { labels: '' });
register(CursorMarker);

const PULSE_CSS = `
@keyframes app-cursor-marker-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.14); } }
.app-cursor-marker { animation: app-cursor-marker-breathe 900ms ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .app-cursor-marker { animation: none; } }
`;
if (typeof document !== 'undefined' && !document.getElementById('app-cursor-marker-css')) {
	const style = document.createElement('style');
	style.id = 'app-cursor-marker-css';
	style.textContent = PULSE_CSS;
	document.head.appendChild(style);
}
