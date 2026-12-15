// `.prop=${}` bindings must re-render the element that receives them.
//
// A lit property binding is a plain assignment — no attribute change, no setter, nothing that
// schedules a render — and lit reuses the same element across renders, so a component fed from a
// parent's replicated state paints stale values until something else happens to re-render it. In
// character select that "something else" was the cursor landing on a swatch, which is why one
// player's name could sit under two colours at once while the other tab showed neither: the
// swatch the cursor had left was never told to render again.
//
// These assign the properties directly, which is exactly what the binding does.
import { describe, it, expect, beforeAll } from 'vitest';
import { UIMaster } from 'domgameui';
import type { RoomRow } from '../src/net/viewModel';
import '../src/components';

const settle = () => new Promise((r) => setTimeout(r, 40));

beforeAll(() => {
	UIMaster._resetForTest();
	const div = document.createElement('div');
	document.body.appendChild(div);
	UIMaster.create(div as HTMLDivElement);
});

type Swatch = HTMLElement & { color: string; labels: string; taken: boolean; requestUpdate(): void };

const caption = (el: Element) => el.querySelectorAll('div')[2]?.textContent?.trim() ?? '';
const dimmed = (el: Element) => (el.querySelector('.app-swatch-box')?.className ?? '').includes('opacity-40');

describe('property-fed components re-render when the property changes', () => {
	it('a swatch repaints its caption and its taken state without the cursor ever touching it', async () => {
		const el = document.createElement('app-colorswatch') as Swatch;
		el.color = '#ff0000';
		el.labels = 'Alice';
		el.taken = true;
		document.body.appendChild(el);
		await settle();
		expect(caption(el)).toBe('Alice');
		// Owned, so not dimmed — see ColorSwatch: greying out the one square that is definitely
		// spoken for is exactly backwards.
		expect(dimmed(el)).toBe(false);

		// Alice moves to another colour. Same element (lit always reuses it), new values, and
		// nothing else — no cursor, no attribute — happens to this element.
		el.labels = '';
		el.taken = true;
		await settle();
		expect(caption(el)).toBe('');
		expect(dimmed(el)).toBe(true); // taken by a CPU seat, claimed by no name

		el.remove();
	});

	it('a room row repaints when its row data changes under a cursor that is elsewhere', async () => {
		const row = (members: number): RoomRow => ({
			id: 'r1',
			name: 'Room',
			hostName: 'Alice',
			mode: 'classic',
			level: 'neon',
			members,
			maxMembers: 4,
			region: 'hk',
			lock: 'none',
			state: 'lobby',
			joinable: true,
			private: false,
			createdAt: 0,
			data: {},
		});
		const el = document.createElement('app-roomrow') as HTMLElement & { room?: RoomRow };
		el.room = row(1);
		document.body.appendChild(el);
		await settle();
		expect(el.textContent).toContain('1/4');

		el.room = row(3); // someone joined while the player is reading the filters
		await settle();
		expect(el.textContent).toContain('3/4');

		el.remove();
	});

	it('assigning the same value again does not schedule a render', async () => {
		const el = document.createElement('app-colorswatch') as Swatch;
		document.body.appendChild(el);
		el.labels = 'Bob';
		await settle();

		let renders = 0;
		const real = el.requestUpdate.bind(el);
		el.requestUpdate = () => {
			renders++;
			real();
		};
		el.labels = 'Bob'; // a parent re-render assigns every binding, changed or not
		expect(renders).toBe(0);
		el.labels = 'Carol';
		expect(renders).toBe(1);

		el.remove();
	});
});
