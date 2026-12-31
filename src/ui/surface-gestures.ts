interface Contact {
  x: number;
  y: number;
}
interface Gestures {
  tap?(p: Contact): void;
  pan(dx: number, dy: number): void;
  pinch(scale: number, before: Contact, after: Contact): void;
}

// Pointer capture keeps a gesture local to its owning instrument. Each
// movement is incremental so adding/removing a finger never jumps the view.
export function bindSurfaceGestures(
  el: HTMLElement,
  { pan, pinch, tap }: Gestures,
) {
  const touches = new Map<number, Contact>();
  let drag: (Contact & { id: number }) | null = null,
    webKitScale: number | null = null;
  let candidate: (Contact & { id: number }) | null = null;
  function checkTap(e: PointerEvent) {
    if (
      candidate?.id === e.pointerId &&
      Math.hypot(candidate.x - e.clientX, candidate.y - e.clientY) > 5
    )
      candidate = null;
  }
  const xy = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
  const pair = () => {
    if (touches.size !== 2) return null;
    const [a, b] = touches.values();
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      d: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };
  function capture(e: PointerEvent) {
    if (tap)
      candidate = touches.size > 1 ? null : { id: e.pointerId, ...xy(e) };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* browser dropped the contact */
    }
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      if (drag || touches.size >= 2) return;
      webKitScale = null;
      touches.set(e.pointerId, xy(e));
      capture(e);
    } else if (e.button === 0 && !drag && !touches.size) {
      drag = { id: e.pointerId, ...xy(e) };
      capture(e);
    }
  });
  el.addEventListener('pointermove', (e) => {
    checkTap(e);
    const old = touches.get(e.pointerId);
    if (old) {
      const before = pair(),
        next = xy(e);
      touches.set(e.pointerId, next);
      if (!before) {
        pan(next.x - old.x, next.y - old.y);
        return;
      }
      const after = pair();
      if (!after) return;
      // Avoid amplifying jitter if the contacts almost overlap.
      pinch(
        before.d >= 4 && after.d >= 4 ? after.d / before.d : 1,
        before,
        after,
      );
      return;
    }
    if (drag?.id === e.pointerId) {
      pan(e.clientX - drag.x, e.clientY - drag.y);
      Object.assign(drag, xy(e));
    }
  });
  function release(e: PointerEvent) {
    checkTap(e);
    if (candidate?.id === e.pointerId) {
      candidate = null;
      if (e.type === 'pointerup') tap?.(xy(e));
    }
    touches.delete(e.pointerId);
    if (drag?.id === e.pointerId) drag = null;
  }
  for (const type of [
    'pointerup',
    'pointercancel',
    'lostpointercapture',
  ] as const)
    el.addEventListener(type, release);
  // Safari sends native gesture events for trackpad pinch instead of Chrome's
  // Ctrl+Wheel. Touch pointers own any touchscreen pinch when both are present.
  el.addEventListener(
    'gesturestart',
    (e) => {
      e.preventDefault();
      candidate = null;
      if (!touches.size && !drag) webKitScale = 1;
    },
    { passive: false },
  );
  el.addEventListener(
    'gesturechange',
    (event) => {
      const e = event as MouseEvent & { scale: number };
      e.preventDefault();
      if (
        webKitScale == null ||
        touches.size ||
        !Number.isFinite(e.scale) ||
        e.scale <= 0
      )
        return;
      const b = el.getBoundingClientRect();
      const p = {
        x: Number.isFinite(e.clientX) ? e.clientX : b.left + b.width / 2,
        y: Number.isFinite(e.clientY) ? e.clientY : b.top + b.height / 2,
      };
      pinch(e.scale / webKitScale, p, p);
      webKitScale = e.scale;
    },
    { passive: false },
  );
  el.addEventListener(
    'gestureend',
    (e) => {
      e.preventDefault();
      webKitScale = null;
    },
    { passive: false },
  );
  // A drag can retain pointer capture even behind a modal dialog.
  return function cancelGesture() {
    const pointers = drag ? [drag.id] : [...touches.keys()];
    touches.clear();
    drag = candidate = null;
    webKitScale = null;
    for (const id of pointers)
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  };
}

export const wheelPixels = (e: WheelEvent, elt: HTMLElement) =>
  e.deltaY *
  (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? elt.clientHeight : 1);
