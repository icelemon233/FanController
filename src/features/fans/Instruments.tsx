import { Fan, Minus, Plus, Wind, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { visualRpm } from './dialMotion.ts';
import { useRotary } from './useRotary.ts';
import wheelLight from '../../assets/fan-rotor-light.svg';
import wheelDark from '../../assets/fan-rotor-dark.svg';
import { NumberInput } from '../../components/NumberInput.tsx';

const marks = Array.from({ length: 101 }, (_, i) => i);
function Rotor({
  rpm,
  dark,
  turning,
  angle,
}: {
  rpm: number | null;
  dark: boolean;
  turning: boolean;
  angle: number;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const speed = visualRpm(rpm);
  const spin = useRef<Animation | undefined>(undefined);
  useEffect(() => {
    const blade = ref.current;
    if (!blade?.animate) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    spin.current ??= blade.animate(
      [{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }],
      { duration: 1000, iterations: Infinity },
    );
    const animation = spin.current;
    const sync = () => {
      if (turning || !speed || document.hidden || motion.matches) {
        animation.pause();
        return;
      }
      animation.updatePlaybackRate(speed / 60);
      if (animation.playState !== 'running') animation.play();
    };
    sync();
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [speed, turning]);
  useEffect(
    () => () => {
      spin.current?.cancel();
      spin.current = undefined;
    },
    [],
  );
  return (
    <img
      ref={ref}
      className="impeller"
      draggable={false}
      alt=""
      src={dark ? wheelDark : wheelLight}
      style={{ rotate: angle + 'deg' }}
    />
  );
}

export const FanInstrument = memo(function FanInstrument({
  target,
  dark,
  caption,
  rpm,
  minimum,
  maximum,
  initial,
  gpu,
  disabled,
  onApply,
}: {
  target: number | null;
  dark: boolean;
  caption: string;
  rpm: number | null;
  minimum: number;
  maximum: number;
  initial: number;
  gpu: boolean;
  disabled: boolean;
  onApply: (value: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const percent =
    draft ?? (target === null ? null : Math.min(100, Math.max(0, Math.round(target))));
  const label = gpu ? '输出下限' : '目标输出';
  const cancel = () => setDraft(null);
  const dial = useRotary({
    value: percent ?? initial,
    minimum,
    maximum,
    disabled,
    fullScale: true,
    onChange: setDraft,
    onCancel: cancel,
  });
  const turning = dial['data-turning'];
  const focusDial = () => dial.ref.current?.focus({ preventScroll: true });
  const apply = async () => {
    if (draft === null || disabled || turning) return;
    if (await onApply(draft)) cancel();
    focusDial();
  };
  return (
    <fieldset
      className="wheel"
      aria-label="风扇轮盘"
      onKeyDown={(ev) => {
        if (ev.key === 'Escape' && draft !== null) {
          ev.stopPropagation();
          cancel();
          focusDial();
        }
      }}
    >
      <div
        {...dial}
        role="slider"
        aria-valuenow={dial['aria-valuenow']}
        tabIndex={disabled ? -1 : 0}
        className="wheel-dial"
        aria-label={gpu ? '调节显卡风扇输出下限' : '调节风扇输出'}
        aria-valuetext={
          draft !== null
            ? '手动预览 ' + draft + '%'
            : percent === null
              ? caption
              : label + ' ' + percent + '%'
        }
        title={disabled ? caption : '拖动预览，点击应用后生效'}
      >
        <div className="wheel-deck machined">
          <div className="wheel-inner">
            <Rotor rpm={rpm} dark={dark} turning={turning} angle={2.7 * (percent ?? initial)} />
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
      </div>
      {draft === null ? (
        <div
          className="wheel-value"
          title={gpu && percent !== null ? '显卡驱动会根据自身温度曲线进一步提速' : undefined}
        >
          {percent === null ? (
            caption
          ) : (
            <>
              <strong>
                {percent}
                <small>%</small>
              </strong>
              <span>{label}</span>
            </>
          )}
        </div>
      ) : (
        <div className="wheel-preview">
          <span>
            手动 <b>{draft}%</b>
          </span>
          <button
            className="cn-plain"
            type="button"
            aria-label={'应用手动输出 ' + draft + '%'}
            disabled={disabled || turning}
            onClick={() => void apply()}
          >
            应用
          </button>
          <button
            className="cn-plain"
            type="button"
            aria-label="取消预览"
            title="取消预览 (Esc)"
            onClick={() => {
              cancel();
              focusDial();
            }}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}
    </fieldset>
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
  const clamp = (n: number) => Math.max(minimum, Math.min(maximum, Math.round(n)));
  const displayed = clamp(value);
  const ratio = (displayed - minimum) / Math.max(1, maximum - minimum);
  const dial = useRotary({ value: displayed, minimum, maximum, disabled, onChange });
  return (
    <div className="knobZone">
      <div
        className="dial"
        {...dial}
        role="slider"
        aria-valuenow={dial['aria-valuenow']}
        tabIndex={disabled ? -1 : 0}
        aria-label="调节固定输出"
        aria-valuetext={displayed + '%'}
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
