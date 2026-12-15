// Owned component. Edit freely.
import { DguRangeSlider, register, html, clamp } from 'domgameui';
import { audio } from '../audio/AudioBus';

export class Range extends DguRangeSlider {
	static readonly tag = 'app-range';
	private _wasActive = false;
	private _lastVal = NaN;

	//mouse / touch drag=======================================================
	// The base class only knows about ←/→ taps (gamepad + keyboard). A pointer should be
	// able to grab the bar and scrub it, so the track handles pointerdown itself and
	// captures the pointer — the drag then keeps working outside the element's bounds.

	connectedCallback() {
		super.connectedCallback();
		this.addEventListener('pointerdown', this.onPointerDown);
		this.addEventListener('pointermove', this.onPointerMove);
		this.addEventListener('pointerup', this.endDrag);
		this.addEventListener('pointercancel', this.endDrag);
	}

	disconnectedCallback() {
		this.removeEventListener('pointerdown', this.onPointerDown);
		this.removeEventListener('pointermove', this.onPointerMove);
		this.removeEventListener('pointerup', this.endDrag);
		this.removeEventListener('pointercancel', this.endDrag);
		super.disconnectedCallback();
	}

	private dragging = false;

	private scrubTo(clientX: number): void {
		const track = this.querySelector('.range-track') as HTMLElement | null;
		if (!track) return;
		const rect = track.getBoundingClientRect();
		const ratio = clamp((clientX - rect.left) / (rect.width || 1), 0, 1);
		// snap to `each` measured from min — min isn't necessarily a multiple of the step
		const steps = Math.round((ratio * (this.max - this.min)) / this.each);
		this.setVal(this.min + steps * this.each);
	}

	private onPointerDown = (e: PointerEvent) => {
		if (this.lock || this.unselectable) return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		const track = this.querySelector('.range-track');
		if (!track || !(e.target instanceof Node) || !track.contains(e.target)) return;
		e.preventDefault();
		this.dragging = true;
		this.active = true;
		this.setPointerCapture(e.pointerId);
		this.scrubTo(e.clientX);
	};

	private onPointerMove = (e: PointerEvent) => {
		if (this.dragging) this.scrubTo(e.clientX);
	};

	private endDrag = (e: PointerEvent) => {
		if (!this.dragging) return;
		this.dragging = false;
		if (this.hasPointerCapture(e.pointerId)) this.releasePointerCapture(e.pointerId);
	};

	render() {
		const pct = ((this.value - this.min) / (this.max - this.min || 1)) * 100;
		// w-full is load-bearing: register() gives every tag `display: inherit`, so the host
		// picks up the list's `display:flex` and this root becomes a row flex item that would
		// otherwise shrink to its content — collapsing the flex-1 track to zero width.
		return html`<div
			class="flex w-full items-center gap-4 rounded-xl border px-4 py-2.5 transition-all duration-150
				${this.activeAny ? 'dgu-selected bg-accent/15 border-accent/70' : 'bg-white/5 border-white/10 hover:bg-white/[0.08]'}"
		>
			<span class="flex min-w-[9rem] items-center gap-3 ${this.activeAny ? 'text-white' : 'text-white/80'}">
				<span
					class="dgu-caret text-accent text-sm ${this.activeAny ? 'inline-block' : 'invisible'}"
					aria-hidden="true"
					>▶</span
				>
				${this.label ?? ''}${this.content}
			</span>
			<!-- .range-track is the pointer hit area: taller than the bar so it is easy to grab,
			     but exactly as wide, so its rect is what scrubTo() measures against. -->
			<span class="range-track relative flex h-6 flex-1 cursor-pointer touch-none items-center">
				<span class="relative h-2.5 w-full rounded-full bg-white/15">
					<span
						class="absolute inset-y-0 left-0 rounded-full ${this.activeAny ? 'bg-accent' : 'bg-white/70'}"
						style=${`width:${pct}%`}
					></span>
					<span
						class="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
							this.activeAny ? 'border-accent bg-white' : 'border-white/60 bg-white/90'
						}"
						style=${`left:${pct}%`}
					></span>
				</span>
			</span>
			<span class="w-10 text-right font-semibold ${this.activeAny ? 'text-accent' : 'text-white/90'}"
				>${this.value}</span
			>
		</div>`;
	}
	protected updated() {
		if (this.activeAny && !this._wasActive) audio.se('select');
		this._wasActive = this.activeAny;
		if (!Number.isNaN(this._lastVal) && this.value !== this._lastVal) audio.se('hit'); // audition on drag
		this._lastVal = this.value;
	}
}
register(Range);
