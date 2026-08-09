// Every rate and gameplay tunable lives here. Gameplay values are expressed
// per second and converted with perTick, so changing TICK_HZ never changes feel.
export const TICK_HZ = 60;
export const SNAPSHOT_HZ = 20;
export const INPUT_SEND_HZ = 20;
export const INTERPOLATION_DELAY_MS = 100;

export const perTick = (perSecond: number): number => perSecond / TICK_HZ;
