import { BTN } from '@os/shared';
import { settings } from '../settings';

/** Keyboard + mouse input with rebindable keys and pointer lock. */
export class Input {
  down = new Set<string>();
  mouse = { left: false, right: false };
  yaw = 0; pitch = 0;
  private pressedQueue: string[] = [];
  wheel = 0;
  enabled = false;
  sensitivityScale = 1;
  onAction: (action: string) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      if (!this.enabled) return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Digit') || e.code === 'KeyB') e.preventDefault();
      if (!this.down.has(e.code)) { this.pressedQueue.push(e.code); const a = this.actionFor(e.code); if (a) this.onAction(a); }
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => { this.down.delete(e.code); const a = this.actionFor(e.code); if (a) this.onAction(a + ':up'); });
    addEventListener('blur', () => { this.down.clear(); this.mouse.left = this.mouse.right = false; });
    canvas.addEventListener('mousedown', (e) => { if (!this.enabled) return; if (document.pointerLockElement !== canvas) return; if (e.button === 0) this.mouse.left = true; if (e.button === 2) this.mouse.right = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== canvas) return;
      const s = settings.sensitivity * 0.022 * (Math.PI / 180) * this.sensitivityScale;
      this.yaw -= e.movementX * s;
      this.pitch -= e.movementY * s * (settings.invertY ? -1 : 1);
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    });
    addEventListener('wheel', (e) => { if (this.enabled && document.pointerLockElement === canvas) this.wheel += Math.sign(e.deltaY); }, { passive: true });
  }

  actionFor(code: string): string | null { for (const [a, k] of Object.entries(settings.keys)) if (k === code) return a; return null; }
  held(action: string) { return this.down.has(settings.keys[action]); }
  lock() { this.canvas.requestPointerLock?.(); }
  get locked() { return document.pointerLockElement === this.canvas; }

  buttons(): number {
    let b = 0;
    if (this.held('forward')) b |= BTN.FORWARD; if (this.held('back')) b |= BTN.BACK;
    if (this.held('left')) b |= BTN.LEFT; if (this.held('right')) b |= BTN.RIGHT;
    if (this.held('jump')) b |= BTN.JUMP; if (this.held('crouch')) b |= BTN.CROUCH; if (this.held('walk')) b |= BTN.WALK;
    if (this.held('reload')) b |= BTN.RELOAD; if (this.held('use')) b |= BTN.USE; if (this.held('inspect')) b |= BTN.INSPECT;
    if (this.mouse.left) b |= BTN.ATTACK; if (this.mouse.right) b |= BTN.ATTACK2;
    return b;
  }
  consumePressed(): string[] { const q = this.pressedQueue; this.pressedQueue = []; return q; }
}
