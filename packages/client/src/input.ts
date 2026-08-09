import { EMPTY_INPUT, type InputFrame } from "@game/shared";

// Collapses keyboard, mouse, and gamepad into the InputFrame the sim eats.
// The sim never knows which device a frame came from.
//
// UI screens (inventory, menus, the future pixel editor) call
// setGameplayEnabled(false) while open: sample() returns the empty frame and
// held state is cleared, so keys can't stick across the transition. One
// boolean, owned by whatever screen is on top — upgrade to a blocker stack
// only if screens ever overlap.
export interface InputSource {
  sample(): InputFrame;
  pointer(): { x: number; y: number }; // client px; for cursor-targeted debug tools
  setGameplayEnabled(enabled: boolean): void;
}

const LEFT = new Set(["KeyA", "ArrowLeft"]);
const RIGHT = new Set(["KeyD", "ArrowRight"]);
const DOWN = new Set(["KeyS", "ArrowDown"]);
const JUMP = new Set(["Space", "KeyW", "ArrowUp"]);
const SPRINT = new Set(["ShiftLeft", "ShiftRight"]);
const DEADZONE = 0.15;

export function createInput(canvas: HTMLCanvasElement): InputSource {
  const held = new Set<string>();
  let mouseX = 0;
  let mouseY = 0;
  let mouseDown = false;
  let gameplayEnabled = true;

  window.addEventListener("keydown", (e) => {
    held.add(e.code);
    if (JUMP.has(e.code) || LEFT.has(e.code) || RIGHT.has(e.code)) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => held.delete(e.code));
  window.addEventListener("blur", () => held.clear());
  canvas.addEventListener("pointermove", (e) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button === 0) mouseDown = true;
  });
  window.addEventListener("pointerup", (e) => {
    if (e.button === 0) mouseDown = false;
  });

  const anyHeld = (codes: Set<string>) => [...codes].some((c) => held.has(c));

  return {
    sample(): InputFrame {
      if (!gameplayEnabled) return { ...EMPTY_INPUT };
      let moveX = (anyHeld(LEFT) ? -1 : 0) + (anyHeld(RIGHT) ? 1 : 0);
      let moveY = anyHeld(DOWN) ? 1 : 0;
      let jump = anyHeld(JUMP);
      let sprint = anyHeld(SPRINT);

      const pad = navigator.getGamepads?.()[0];
      if (pad) {
        const stickX = pad.axes[0] ?? 0;
        const stickY = pad.axes[1] ?? 0;
        if (Math.abs(stickX) > DEADZONE) moveX = Math.max(-1, Math.min(1, stickX));
        if (stickY > DEADZONE) moveY = Math.min(1, stickY);
        if (pad.buttons[0]?.pressed) jump = true;
        if (pad.buttons[2]?.pressed) sprint = true; // X on an Xbox layout
      }

      // aim: screen-space direction from the player (screen center) to the mouse
      const dx = mouseX - window.innerWidth / 2;
      const dy = mouseY - window.innerHeight / 2;
      const len = Math.hypot(dx, dy) || 1;

      return {
        moveX,
        moveY,
        aimX: dx / len,
        aimY: dy / len,
        jump,
        sprint,
        use: mouseDown,
        hotbar: 0,
      };
    },
    pointer: () => ({ x: mouseX, y: mouseY }),
    setGameplayEnabled(enabled) {
      gameplayEnabled = enabled;
      if (!enabled) {
        held.clear();
        mouseDown = false;
      }
    },
  };
}
