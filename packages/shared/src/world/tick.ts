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

// What a piece of scheduled work acts on. There are only two ways to address
// anything in the world, and they describe where state is kept rather than what
// the thing is: tiles live in the tile array and are addressed by index;
// everything else carries its own id, drawn from one id space shared by all
// objects.
export type ScheduledTarget =
  | { type: "tile"; tileIndex: number }
  | { type: "object"; objectId: number };

// Pending future work ("water flows in 30 ticks", "fire spreads in 180"). Only
// real pending work is ever stored, so a quiet planet costs nothing. This is
// world state and serializes with it.
export interface ScheduledTick {
  target: ScheduledTarget;
  kind: number;
}

export type ScheduledTicks = Map<number, ScheduledTick[]>;

export function schedule(
  st: ScheduledTicks,
  atTick: number,
  target: ScheduledTarget,
  kind: number,
): void {
  const entries = st.get(atTick);
  if (entries) entries.push({ target, kind });
  else st.set(atTick, [{ target, kind }]);
}

// Removes and returns the work due at `tick`.
export function drainScheduled(st: ScheduledTicks, tick: number): ScheduledTick[] {
  const entries = st.get(tick);
  if (!entries) return [];
  st.delete(tick);
  return entries;
}
