import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { angleAt, stepKey, turnBy } from './dialMotion.ts';
import { silenceDial, soundDial } from './dialSound.ts';

type Grip = {
  id: number;
  position: number;
  angle: number | null;
  startY: number;
  vertical: boolean;
  initial: number;
  last: number;
  distance: number;
};
type Options = {
  value: number;
  minimum: number;
  maximum: number;
  disabled: boolean;
  onChange: (n: number) => void;
  onCancel?: () => void;
  fullScale?: boolean;
};

export function useRotary({
  value,
  minimum,
  maximum,
  disabled,
  onChange,
  onCancel,
  fullScale,
}: Options) {
  const grip = useRef<Grip | null>(null);
  const [turning, setTurning] = useState(false);
  const keys = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const clamp = (n: number) => Math.max(minimum, Math.min(maximum, Math.round(n)));
  const span = fullScale ? 100 : maximum - minimum;
  const set = (next: number, previous: number) => {
    const n = clamp(next);
    if (n === previous) return;
    soundDial(n % 5 === 0 || n === minimum || n === maximum ? 'notch' : 'tick');
    onChange(n);
  };
  const stop = useCallback(() => {
    const active = grip.current;
    grip.current = null;
    if (active && ref.current?.hasPointerCapture(active.id))
      ref.current.releasePointerCapture(active.id);
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
    keys.current = false;
    setTurning(false);
  }, []);
  const release = () => {
    const active = grip.current;
    if (!active && !keys.current && timer.current === undefined) return;
    stop();
    soundDial('release', active ? 0.55 + active.distance / 50 : 0.65);
  };
  const cancel = () => {
    const active = grip.current;
    stop();
    silenceDial();
    if (onCancel) onCancel();
    else if (active && !disabled) onChange(active.initial);
  };
  useEffect(() => {
    const interrupt = () => {
      stop();
      silenceDial();
    };
    window.addEventListener('blur', interrupt);
    document.addEventListener('visibilitychange', interrupt);
    return () => {
      window.removeEventListener('blur', interrupt);
      document.removeEventListener('visibilitychange', interrupt);
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      silenceDial();
    };
  }, [stop]);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);
  useEffect(() => {
    const dial = ref.current;
    if (!dial || disabled) return;
    const scroll = (event: WheelEvent) => {
      if (document.activeElement !== dial || grip.current || event.ctrlKey || event.deltaY === 0)
        return;
      event.preventDefault();
      setTurning(true);
      set(value - Math.sign(event.deltaY) * (event.shiftKey ? 5 : 1), value);
      if (timer.current !== undefined) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(release, 170);
    };
    dial.addEventListener('wheel', scroll, { passive: false });
    return () => dial.removeEventListener('wheel', scroll);
  });
  const pointer = (ev: PointerEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - rect.left - rect.width / 2;
    const y = ev.clientY - rect.top - rect.height / 2;
    return { angle: angleAt(x, y), radius: Math.hypot(x, y) / rect.width, size: rect.width };
  };
  return {
    ref,
    'aria-valuemin': minimum,
    'aria-valuemax': maximum,
    'aria-valuenow': clamp(value),
    'aria-disabled': disabled,
    'data-turning': turning,
    onPointerDown(ev: PointerEvent<HTMLDivElement>) {
      if (disabled || ev.button !== 0 || !ev.isPrimary || grip.current) return;
      stop();
      ev.currentTarget.focus({ preventScroll: true });
      ev.currentTarget.setPointerCapture(ev.pointerId);
      const p = pointer(ev);
      const direct = p.radius >= (fullScale ? 0.404 : 0.33) && Math.abs(p.angle) <= 135;
      const position = direct
        ? clamp((fullScale ? 0 : minimum) + ((p.angle + 135) / 270) * span)
        : clamp(value);
      grip.current = {
        id: ev.pointerId,
        position,
        last: position,
        initial: value,
        startY: ev.clientY,
        angle: p.angle,
        vertical: p.radius < 0.14,
        distance: Math.abs(position - value),
      };
      setTurning(true);
      if (direct) set(position, value);
    },
    onPointerMove(ev: PointerEvent<HTMLDivElement>) {
      const g = grip.current;
      if (!g || g.id !== ev.pointerId || disabled) return;
      const p = pointer(ev);
      if (g.vertical) {
        g.position = g.initial + ((g.startY - ev.clientY) * span) / (p.size * 0.75);
      } else {
        if (p.radius < 0.1) {
          g.angle = null;
          return;
        }
        if (g.angle !== null) g.position += (turnBy(g.angle, p.angle) * span) / 270;
        g.angle = p.angle;
      }
      g.position = Math.max(minimum, Math.min(maximum, g.position));
      const n = clamp(g.position);
      g.distance += Math.abs(n - g.last);
      set(n, g.last);
      g.last = n;
    },
    onPointerUp(ev: PointerEvent<HTMLDivElement>) {
      if (grip.current?.id === ev.pointerId) release();
    },
    onPointerCancel(ev: PointerEvent<HTMLDivElement>) {
      if (grip.current?.id === ev.pointerId) cancel();
    },
    onLostPointerCapture(ev: PointerEvent<HTMLDivElement>) {
      if (grip.current?.id === ev.pointerId) cancel();
    },
    onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
      if (disabled || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === 'Escape' && (onCancel || grip.current)) {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
        return;
      }
      const next = stepKey(ev.key, value, minimum, maximum);
      if (next === undefined || grip.current) return;
      ev.preventDefault();
      keys.current = true;
      setTurning(true);
      set(next, value);
    },
    onKeyUp(ev: KeyboardEvent<HTMLDivElement>) {
      if (keys.current && stepKey(ev.key, value, minimum, maximum) !== undefined) release();
    },
    onBlur: stop,
  } as const;
}
