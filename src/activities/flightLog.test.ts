import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { AircraftEvent, AircraftState } from '../core/contracts';
import { CONFIRM, FlightLog, formatAloft, formatSink, type LogStore } from './flightLog';

/** A Map-backed stand-in for localStorage. */
function memoryStore(): LogStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

function state(over: Partial<{ x: number; z: number; onGround: boolean; crashed: boolean }> = {}): AircraftState {
  const { x = 0, z = 0, onGround = false, crashed = false } = over;
  return { position: new Vector3(x, 300, z), onGround, crashed } as AircraftState;
}

const touchdown = (sinkRate: number, onWater = true): AircraftEvent => ({
  type: 'touchdown', sinkRate, airspeed: 13, pitch: 0.05, bank: 0, x: 0, z: 0, onWater,
});

/** Fly straight north at `speed` m/s for `seconds`, in 0.1 s frames, starting at z. */
function fly(log: FlightLog, seconds: number, speed = 20, z0 = 0): number {
  let z = z0;
  for (let t = 0; t < seconds - 1e-9; t += 0.1) {
    z -= speed * 0.1;
    log.update(0.1, state({ z }), [], false);
  }
  return z;
}

describe('FlightLog', () => {
  it('counts time aloft and distance flown, for this flight and in all', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state(), [], false);
    fly(log, 10);
    expect(log.flight.seconds).toBeCloseTo(10.1, 5);
    expect(log.flight.meters).toBeCloseTo(200, 5);
    expect(log.total.meters).toBeCloseTo(200, 5);
  });

  it('counts nothing on the water, after a crash or while frozen', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state({ onGround: true }), [], false);
    log.update(0.1, state({ z: -2, onGround: true }), [], false);
    log.update(0.1, state({ z: -4, crashed: true }), [], false);
    log.update(0.1, state({ z: -6 }), [], true);
    expect(log.flight).toEqual({ seconds: 0, meters: 0, landings: 0, softest: null });
  });

  it("doesn't count a jump (reset, a new activity) as distance", () => {
    const log = new FlightLog(memoryStore());
    const z = fly(log, 1);
    log.update(0.1, state({ x: 5_000, z }), [], false);
    expect(log.flight.meters).toBeLessThan(25);
  });

  it('counts a touchdown as a landing once it has gone CONFIRM seconds without a crash', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state({ onGround: true }), [touchdown(0.8)], false);
    for (let t = 0.1; t < CONFIRM - 0.2; t += 0.1) log.update(0.1, state({ onGround: true }), [], false);
    expect(log.flight.landings).toBe(0);
    for (let i = 0; i < 3; i++) log.update(0.1, state({ onGround: true }), [], false);
    expect(log.flight.landings).toBe(1);
    expect(log.flight.softest).toBeCloseTo(0.8);
  });

  it('keeps a bounce in the same landing, and a crash cancels it', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state({ onGround: true }), [touchdown(1.5)], false);
    log.update(0.5, state(), [], false);
    log.update(0.1, state({ onGround: true }), [touchdown(0.4)], false);
    log.update(CONFIRM, state({ onGround: true }), [], false);
    expect(log.flight.landings).toBe(1);
    expect(log.flight.softest).toBeCloseTo(1.5);

    log.update(0.1, state({ onGround: true }), [touchdown(0.3)], false);
    log.update(0.5, state({ onGround: true, crashed: true }), [], false);
    log.update(CONFIRM, state({ onGround: true, crashed: true }), [], false);
    expect(log.flight.landings).toBe(1);
  });

  it('ignores touchdowns on dry land', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state({ onGround: true }), [touchdown(0.5, false)], false);
    log.update(CONFIRM + 1, state({ onGround: true }), [], false);
    expect(log.flight.landings).toBe(0);
  });

  it('starts each flight from zero and keeps the softest landing of all', () => {
    const log = new FlightLog(memoryStore());
    log.update(0.1, state({ onGround: true }), [touchdown(0.6)], false);
    log.update(CONFIRM, state({ onGround: true }), [], false);
    log.newFlight();
    expect(log.flight).toEqual({ seconds: 0, meters: 0, landings: 0, softest: null });
    log.update(0.1, state({ onGround: true }), [touchdown(1.2)], false);
    log.update(CONFIRM, state({ onGround: true }), [], false);
    expect(log.flight.softest).toBeCloseTo(1.2);
    expect(log.total.landings).toBe(2);
    expect(log.total.softest).toBeCloseTo(0.6);
  });

  it('keeps the totals between visits, and survives a corrupt entry', () => {
    const store = memoryStore();
    const log = new FlightLog(store);
    fly(log, 5);
    log.update(0.1, state({ onGround: true }), [touchdown(0.7)], false);
    log.update(CONFIRM, state({ onGround: true }), [], false);
    const again = new FlightLog(store);
    expect(again.total.landings).toBe(1);
    expect(again.total.seconds).toBeCloseTo(log.total.seconds, 5);
    expect(again.total.softest).toBeCloseTo(0.7);
    expect(again.flight.seconds).toBe(0);

    store.data.set('tfs.log.v1', '{"seconds":"lots","meters":-5,"landings":2.7,"softest":null}');
    expect(new FlightLog(store).total).toEqual({ seconds: 0, meters: 0, landings: 2, softest: null });
    store.data.set('tfs.log.v1', 'not json');
    expect(new FlightLog(store).total.landings).toBe(0);
  });

  it('saves while flying at most every few seconds, not every frame', () => {
    const store = memoryStore();
    let writes = 0;
    const counting: LogStore = { getItem: store.getItem, setItem: (k, v) => (writes++, store.setItem(k, v)) };
    const log = new FlightLog(counting);
    fly(log, 30);
    expect(writes).toBeGreaterThanOrEqual(2);
    expect(writes).toBeLessThanOrEqual(3);
  });
});

describe('log formatting', () => {
  it('shows time aloft as m:ss under an hour, then hours and minutes', () => {
    expect(formatAloft(252)).toBe('4:12');
    expect(formatAloft(3599)).toBe('59:59');
    expect(formatAloft(5_000)).toBe('1 h 23 min');
  });

  it('shows sink rates to the nearest 10 fpm', () => {
    expect(formatSink(null)).toBe('–');
    // 0.7 m/s is 137.8 fpm.
    expect(formatSink(0.7)).toBe('140 fpm');
  });
});
