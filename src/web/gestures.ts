/** Turns touches on the terminal canvas into what a mouse would have done there. */
export interface Terminal {
  cols: number;
  rows: number;
  focus(): void;
  onResize(fn: () => void): unknown;
}
interface Cell {
  x: number;
  y: number;
  /** Height of a row in pixels. */
  h: number;
}
interface Touching {
  startX: number;
  startY: number;
  lastY: number;
  lastAt: number;
  /** Pixels per millisecond, smoothed. */
  speed: number;
  /** Pixels scrolled but not yet worth a line. */
  rest: number;
  cell: Cell;
  mode: "undecided" | "caught" | "scroll" | "side" | "held";
  hold: ReturnType<typeof setTimeout>;
}

const SLOP = 9;
const HOLD_MS = 500;
const SWIPE = 60;
const LEFT = 0;
const RIGHT = 2;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;

export function mountGestures(options: {
  surface: HTMLElement;
  term: Terminal;
  /** Sends terminal input, here mouse reports. */
  emit: (data: string) => void;
  onTap: () => void;
  onSwipe: (direction: "left" | "right") => void;
}) {
  const { surface, term, emit } = options;
  let touching: Touching | null = null;
  let glide = 0;

  const cellAt = (t: Touch): Cell => {
    const r = surface.querySelector("canvas")!.getBoundingClientRect();
    const within = (n: number, max: number) => Math.max(1, Math.min(max, Math.floor(n * max) + 1));
    return { x: within((t.clientX - r.left) / r.width, term.cols), y: within((t.clientY - r.top) / r.height, term.rows), h: r.height / term.rows };
  };
  const click = (button: number, { x, y }: Cell) => emit(`\x1b[<${button};${x};${y}M\x1b[<${button};${x};${y}m`);
  const scroll = (t: Touching, pixels: number) => {
    t.rest += pixels;
    while (Math.abs(t.rest) >= t.cell.h) {
      const up = t.rest > 0;
      t.rest -= up ? t.cell.h : -t.cell.h;
      emit(`\x1b[<${up ? WHEEL_UP : WHEEL_DOWN};${t.cell.x};${t.cell.y}M`);
    }
  };
  const stopGlide = () => {
    const was = glide !== 0;
    cancelAnimationFrame(glide);
    glide = 0;
    return was;
  };
  const startGlide = (t: Touching) => {
    let { speed } = t;
    let before = performance.now();
    const step = (now: number) => {
      const dt = Math.min(40, now - before);
      before = now;
      if (touching !== t) return;
      scroll(t, speed * dt);
      speed *= Math.exp(-dt / 325);
      glide = Math.abs(speed) > 0.03 ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  };
  // The canvas never sees the touch: ghostty-web would open the keyboard on every tap.
  const on = (type: "touchstart" | "touchmove" | "touchend" | "touchcancel", fn: (e: TouchEvent) => void) =>
    surface.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      fn(e);
    }, { capture: true, passive: false });

  on("touchstart", (e) => {
    const caught = stopGlide(); // touching a moving list only stops it
    if (touching) clearTimeout(touching.hold);
    if (e.touches.length > 1) return void (touching = null);
    const t = e.touches[0]!;
    const me: Touching = {
      startX: t.clientX, startY: t.clientY, lastY: t.clientY, lastAt: performance.now(), speed: 0, rest: 0, cell: cellAt(t), mode: caught ? "caught" : "undecided",
      hold: setTimeout(() => {
        if (touching !== me || me.mode !== "undecided") return;
        me.mode = "held";
        click(RIGHT, me.cell);
      }, HOLD_MS),
    };
    touching = me;
  });
  on("touchmove", (e) => {
    const me = touching;
    if (!me || me.mode === "held") return;
    const t = e.touches[0]!;
    const dx = t.clientX - me.startX;
    const dy = t.clientY - me.startY;
    const now = performance.now();
    if (me.mode === "undecided" || me.mode === "caught") {
      if (Math.hypot(dx, dy) < SLOP) return;
      clearTimeout(me.hold);
      me.mode = Math.abs(dx) > Math.abs(dy) * 1.5 ? "side" : "scroll";
    } else if (me.mode === "scroll") {
      const moved = t.clientY - me.lastY;
      me.speed = 0.7 * (moved / Math.max(1, now - me.lastAt)) + 0.3 * me.speed;
      scroll(me, moved);
    }
    me.lastY = t.clientY;
    me.lastAt = now;
  });
  on("touchend", (e) => {
    const me = touching;
    if (!me) return;
    clearTimeout(me.hold);
    if (me.mode === "undecided") {
      click(LEFT, me.cell);
      options.onTap();
    } else if (me.mode === "side") {
      const dx = e.changedTouches[0]!.clientX - me.startX;
      if (Math.abs(dx) > SWIPE) options.onSwipe(dx < 0 ? "left" : "right");
    } else if (me.mode === "scroll" && performance.now() - me.lastAt < 60 && Math.abs(me.speed) > 0.15) startGlide(me);
  });
  on("touchcancel", () => {
    if (touching) clearTimeout(touching.hold);
    touching = null;
  });
}
