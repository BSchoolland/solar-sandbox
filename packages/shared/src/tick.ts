// A system runs every `cadence` ticks; offsets stagger heavy systems apart.
export interface System {
  name: string;
  cadence: number;
  offset?: number;
  run(tick: number): void;
}

export function runSystems(systems: System[], tick: number): void {
  for (const s of systems) {
    if (tick % s.cadence === (s.offset ?? 0) % s.cadence) s.run(tick);
  }
}

// Pending future work at specific tiles ("water flows in 30 ticks", "fire
// spreads in 180"). Only real pending work is ever stored, so a quiet planet
// costs nothing. This is world state and serializes with it.
export interface ScheduledTick {
  tileIndex: number;
  kind: number;
}

export type ScheduledTicks = Map<number, ScheduledTick[]>;

export function schedule(
  st: ScheduledTicks,
  atTick: number,
  tileIndex: number,
  kind: number,
): void {
  const entries = st.get(atTick);
  if (entries) entries.push({ tileIndex, kind });
  else st.set(atTick, [{ tileIndex, kind }]);
}

// Removes and returns the work due at `tick`.
export function drainScheduled(st: ScheduledTicks, tick: number): ScheduledTick[] {
  const entries = st.get(tick);
  if (!entries) return [];
  st.delete(tick);
  return entries;
}
