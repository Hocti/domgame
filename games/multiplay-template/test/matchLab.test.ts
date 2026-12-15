// @vitest-environment node
//
// The real Pong simulation through `@hocti/netplay/lab`: whole matches on virtual time, every
// machine running the real `MatchSession` + `MatchRunner` + `PongGame`, over `netlobby`'s
// impairment engine as a datagram link. `libs/netkit/netplay/test/lab.test.ts` proves the protocol with a
// neutral game; this proves the things only the real one can get wrong — a `restore` that leaves
// something behind, a CPU brain or a random draw that does not survive a re-simulation, a one-shot
// event presented twice.
//
// The players are not scripts: each seat steers at the ball **it is shown**, speculative frames
// included, the way a hand does. So a misprediction changes what the next input is, exactly as it
// does in play.
import { describe, expect, it } from 'vitest';
import { Impairer, PRESETS, Rng, VirtualClock, type LinkImpair } from '@domgame-netkit/netlobby';
import { MatchLab, type LabReport } from '@domgame-netkit/netplay/lab';
import { PongGame } from '../src/game/PongGame';
import { pongMatchGame } from '../src/game/matchGame';
import { Ev, type MatchConfig, type PongInput, type PongState } from '../src/game/types';

type Seat = { machine: number; team: 'left' | 'right' };

function config(seed: string, seats: readonly Seat[], cpuSeats: number): MatchConfig {
	const players: MatchConfig['players'] = seats.map((seat, index) => ({
		controllerIndex: -1,
		color: '#fff',
		team: seat.team,
		charId: index % 3,
		cpu: false,
		paddleLenLevel: 2,
	}));
	for (let i = 0; i < cpuSeats; i++)
		players.push({
			controllerIndex: -1,
			color: '#00f',
			team: i % 2 ? 'right' : 'left',
			charId: 2,
			cpu: true,
			cpuLevel: 3,
		});
	return {
		seed,
		targetScore: 99, // nothing ends early and stops the comparison
		timeLimitSec: 0,
		fieldColor: '#101010',
		ballSpeed: 3,
		paddleSpeed: 3,
		paddleLen: 3,
		ballAccel: 3,
		lineBias: 3,
		players,
	} as MatchConfig;
}

type Options = {
	seed: string;
	impair: LinkImpair;
	seats: readonly Seat[];
	cpuSeats?: number;
	tuning: { inputDelay: number; rollbackFrames: number };
};

function match(options: Options) {
	const clock = new VirtualClock({ auto: false });
	const impairer = new Impairer(clock, new Rng(options.seed), options.impair);
	const machines = Math.max(...options.seats.map((seat) => seat.machine)) + 1;
	/** Goals each machine was handed by `present`, and the score its newest confirmed frame shows. */
	const goals = new Map<string, { presented: number; scored: number }>();
	// eslint-disable-next-line prefer-const -- the players read the lab they are part of
	let lab: MatchLab<MatchConfig, PongState, PongInput>;
	lab = new MatchLab<MatchConfig, PongState, PongInput>({
		game: pongMatchGame,
		createSim: (cfg) => new PongGame(cfg, 3),
		config: config(options.seed, options.seats, options.cpuSeats ?? 0),
		machines: Array.from({ length: machines }, (_, index) => ({
			id: `m${index}`,
			seats: options.seats.filter((seat) => seat.machine === index).length,
			phaseMs: index * 6.1,
			input: (seat, tick) => steer(lab.machine(`m${index}`).sim!.fullState!, seat, tick),
		})),
		clock,
		wire: impairer,
		tuning: options.tuning,
		// How far a remote paddle or the ball sat, as first drawn, from where it really was.
		error: (shown, confirmed) =>
			Math.max(
				Math.hypot(shown.ball.x - confirmed.ball.x, shown.ball.y - confirmed.ball.y),
				...shown.paddles.map((paddle, seat) =>
					Math.hypot(paddle.x - confirmed.paddles[seat]!.x, paddle.y - confirmed.paddles[seat]!.y)
				)
			),
		presented: (machine, confirmed) => {
			const seen = goals.get(machine)?.presented ?? 0;
			goals.set(machine, {
				presented: seen + confirmed.events.filter((event) => event.k === Ev.score).length,
				scored: confirmed.scores[0] + confirmed.scores[1],
			});
		},
	});
	return { lab, clock, impairer, goals };
}

/** A hand: chase the ball it can see, dash now and then, never hold perfectly still — and look
 *  away for a moment every few seconds, or nobody would ever score. */
function steer(state: PongState, seat: number, tick: number): PongInput {
	const paddle = state.paddles[seat]!;
	if ((tick + seat * 211) % 420 < 150) return { ax: 0, ay: 0, dash: false, brake: false };
	const dy = state.ball.y - paddle.y;
	const dx = state.ball.x - paddle.x;
	const wobble = (tick + seat * 17) % 90 < 6;
	return {
		ax: wobble ? ((tick >> 2) % 9) - 4 : Math.abs(dx) < 2 ? 0 : dx > 0 ? 2 : -2,
		ay: Math.abs(dy) < 0.5 ? 0 : dy > 0 ? 4 : -4,
		dash: (tick + seat * 31) % 140 === 0,
		brake: (tick + seat * 13) % 200 === 0,
	};
}

function sound(report: LabReport): LabReport {
	expect(report.divergences).toEqual([]);
	for (const machine of report.machines) {
		expect(machine.presentGaps, `${machine.id} skipped confirmed frames`).toBe(0);
		expect(machine.presentRepeats, `${machine.id} presented a frame twice`).toBe(0);
		expect(machine.desyncReports, `${machine.id} reported a desync`).toBe(0);
		expect(machine.stuckReports, `${machine.id} went stuck`).toBe(0);
		expect(machine.checkpointsRejected, `${machine.id} rejected a checkpoint`).toBe(0);
	}
	return report;
}

const DUEL: Seat[] = [
	{ machine: 0, team: 'left' },
	{ machine: 1, team: 'right' },
];
/** Two on the host's sofa, one each on two more machines, and a CPU nobody sends input for. */
const PARTY: Seat[] = [
	{ machine: 0, team: 'left' },
	{ machine: 0, team: 'right' },
	{ machine: 1, team: 'left' },
	{ machine: 2, team: 'right' },
];

describe('Pong, whole matches on a simulated datagram link', () => {
	it.each([
		{ preset: 'good', tuning: { inputDelay: 3, rollbackFrames: 0 } },
		{ preset: 'good', tuning: { inputDelay: 2, rollbackFrames: 6 } },
		{ preset: 'bad', tuning: { inputDelay: 2, rollbackFrames: 10 } },
		{ preset: 'awful', tuning: { inputDelay: 3, rollbackFrames: 20 } },
	] as const)('a duel stays one match on a $preset link at $tuning', ({ preset, tuning }) => {
		const { lab, goals } = match({ seed: `duel-${preset}`, impair: PRESETS[preset], seats: DUEL, tuning });
		lab.run(60_000);
		const report = sound(lab.report());
		expect(report.truthThrough).toBe(report.verifiedThrough);
		expect(report.verifiedThrough).toBeGreaterThan(3000);
		// Every goal was presented on every machine exactly once, however its frame got confirmed.
		for (const machine of lab.machines) {
			const seen = goals.get(machine.id)!;
			expect(seen.scored).toBeGreaterThan(0);
			expect(seen.presented).toBe(seen.scored);
		}
		lab.dispose();
	});

	it('four humans on three machines and a CPU seat, through loss and a re-simulated CPU brain', () => {
		const { lab } = match({
			seed: 'party',
			impair: PRESETS.bad,
			seats: PARTY,
			cpuSeats: 1,
			tuning: { inputDelay: 2, rollbackFrames: 10 },
		});
		lab.run(60_000);
		const report = sound(lab.report());
		expect(report.truthThrough).toBe(report.verifiedThrough);
		expect(report.verifiedThrough).toBeGreaterThan(3000);
		// Prediction was really exercised: the CPU brain and every draw were re-simulated many times.
		for (const machine of report.machines) expect(machine.rollbacks).toBeGreaterThan(50);
		lab.dispose();
	});

	it('survives arming prediction mid-rally, a pause, and a guest dropping out', () => {
		const { lab } = match({
			seed: 'eventful',
			impair: PRESETS.good,
			seats: PARTY,
			cpuSeats: 1,
			tuning: { inputDelay: 3, rollbackFrames: 0 },
		});
		lab.run(5000);
		lab.host.session.setTuning({ inputDelay: 2, rollbackFrames: 8 });
		lab.run(5000);
		const guest = lab.machine('m1');
		guest.session.requestPause(guest.sim!.fullState!.tick);
		lab.run(2000);
		expect(lab.machines.every((machine) => machine.session.pause?.ready)).toBe(true);
		guest.session.requestResume();
		lab.run(5000);
		lab.crash('m2', 250);
		lab.run(10_000);
		const report = sound(lab.report());
		const survivors = report.machines.filter((machine) => machine.alive);
		// One jump for the pause sync, one for the ruling that put the departed seat on one frame.
		expect(survivors.map((machine) => machine.jumps)).toEqual([2, 2]);
		expect(report.verifiedThrough).toBeGreaterThan(1300);
		lab.dispose();
	});
});
