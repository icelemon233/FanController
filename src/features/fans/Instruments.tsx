import { Fan, Minus, Plus, Wind } from 'lucide-react';
import { memo, useRef, type PointerEvent } from 'react';
import wheelLight from '../../assets/fan-rotor-light.svg';
import wheelDark from '../../assets/fan-rotor-dark.svg';
import { NumberInput } from '../../components/NumberInput.tsx';

const marks = Array.from({ length: 101 }, (_, i) => i);
export const FanInstrument = memo(function FanInstrument({
  target,
  dark,
  caption,
}: {
  target: number | null;
  dark: boolean;
  caption: string;
}) {
  const percent = target === null ? null : Math.min(100, Math.max(0, Math.round(target)));
  return (
    <div className="wheel">
      <div className="wheel-deck machined">
        <div className="wheel-inner">
          <img className="impeller" draggable={false} alt="" src={dark ? wheelDark : wheelLight} />
          <div className="hub machined">
            <div className="hub-face machined">
              <Wind aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
      <svg
        className="power-ring"
        aria-hidden="true"
        viewBox="0 0 500 500"
        fill="none"
        strokeLinecap="round"
      >
        <circle
          cx="250"
          cy="250"
          r="239"
          stroke="var(--groove)"
          strokeWidth="4.8"
          pathLength="100"
          strokeDasharray="75 100"
          transform="rotate(135 250 250)"
        />
        {percent !== null && (
          <circle
            cx="250"
            cy="250"
            r="239"
            stroke="var(--cn-accent)"
            strokeWidth="5.4"
            pathLength="100"
            strokeDasharray={`${percent * 0.75} 100`}
            transform="rotate(135 250 250)"
          />
        )}
        {marks.map((i) => (
          <path
            key={i}
            d={`M250 21v${i % 5 === 0 ? 11 : 5.5}`}
            transform={`rotate(${225 + 2.7 * i} 250 250)`}
            stroke={percent !== null && i <= percent ? 'var(--cn-accent)' : 'var(--tick)'}
            strokeWidth={i % 5 ? 1.25 : 1.8}
          />
        ))}
        {percent !== null && (
          <circle
            cx="250"
            cy="11"
            r="8"
            fill="var(--cn-accent)"
            stroke="var(--cn-paper)"
            strokeWidth="3.4"
            transform={`rotate(${225 + 2.7 * percent} 250 250)`}
          />
        )}
      </svg>
      <div className="wheel-value">
        {percent === null ? (
          caption
        ) : (
          <>
            <strong>
              {percent}
              <small>%</small>
            </strong>
            <span>目标输出</span>
          </>
        )}
      </div>
    </div>
  );
});

export function ManualDial({
  value,
  minimum,
  maximum,
  onChange,
  disabled,
}: {
  value: number;
  minimum: number;
  maximum: number;
  onChange: (n: number) => void;
  disabled: boolean;
}) {
  const active = useRef<number | null>(null);
  const clamp = (n: number) => Math.max(minimum, Math.min(maximum, Math.round(n)));
  const displayed = clamp(value);
  const ratio = (displayed - minimum) / Math.max(1, maximum - minimum);
  const place = (ev: PointerEvent<HTMLDivElement>) => {
    if (disabled || active.current !== ev.pointerId) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - rect.left - rect.width / 2,
      y = ev.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) < rect.width * 0.1) return;
    const a = (Math.atan2(x, -y) * 180) / Math.PI;
    // The dead zone at the bottom cannot jump from maximum to minimum in a drag.
    if (Math.abs(a) > 145) return;
    onChange(clamp(minimum + ((maximum - minimum) * (a + 135)) / 270));
  };
  return (
    <div className="knobZone">
      <div
        className="dial"
        role="slider"
        aria-label="调节固定输出"
        tabIndex={disabled ? -1 : 0}
        aria-valuemin={minimum}
        aria-valuemax={maximum}
        aria-valuenow={displayed}
        aria-valuetext={displayed + '%'}
        aria-disabled={disabled}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary || disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          active.current = e.pointerId;
          place(e);
        }}
        onPointerMove={place}
        onLostPointerCapture={() => {
          active.current = null;
        }}
        onPointerCancel={() => {
          active.current = null;
        }}
        onPointerUp={() => {
          active.current = null;
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          const keys: Record<string, number> = {
            Home: minimum,
            End: maximum,
            ArrowUp: displayed + 1,
            ArrowRight: displayed + 1,
            ArrowDown: displayed - 1,
            ArrowLeft: displayed - 1,
            PageUp: displayed + 5,
            PageDown: displayed - 5,
          };
          const next = keys[e.key];
          if (next !== undefined) {
            e.preventDefault();
            onChange(clamp(next));
          }
        }}
      >
        <svg className="knob-scale" aria-hidden="true" viewBox="0 0 380 380">
          {marks.map((i) => (
            <path
              key={i}
              d={`M190 18v${i % 10 ? 7 : 14}`}
              stroke={i <= ratio * 100 ? 'var(--cn-accent)' : 'var(--tick)'}
              strokeLinecap="round"
              strokeWidth={i % 10 ? 1.3 : 2.2}
              transform={`rotate(${225 + (270 * i) / 100} 190 190)`}
            />
          ))}
        </svg>
        <div className="dial-rim machined">
          <div className="dial-face machined">
            <div className="notch" style={{ transform: `rotate(${-135 + 270 * ratio}deg)` }} />
            <div className="engraved">
              <Fan aria-hidden="true" />
            </div>
          </div>
        </div>
        <span>{minimum}%</span>
        <span>{maximum}%</span>
      </div>
      <div className="manual-field">
        <div className="ramp">
          <button
            className="cn-plain"
            type="button"
            aria-label="降低输出"
            disabled={disabled || displayed <= minimum}
            onClick={() => onChange(clamp(displayed - 1))}
          >
            <Minus aria-hidden="true" />
          </button>
          <NumberInput
            aria-label="固定输出百分比"
            value={displayed}
            min={minimum}
            max={maximum}
            precision={0}
            disabled={disabled}
            suffix="%"
            onChange={(n) => {
              if (n !== null) onChange(clamp(n));
            }}
          />
          <button
            className="cn-plain"
            type="button"
            aria-label="提高输出"
            disabled={disabled || displayed >= maximum}
            onClick={() => onChange(clamp(displayed + 1))}
          >
            <Plus aria-hidden="true" />
          </button>
        </div>
        <div>高温保护优先于固定输出</div>
        {value !== displayed && (
          <div role="status">
            设置 {value}% ，实际限制为 {displayed}%
          </div>
        )}
      </div>
    </div>
  );
}
