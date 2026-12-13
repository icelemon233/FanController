import { Flex, Typography, theme } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { NumberInput as InputNumber } from '../../components/NumberInput.tsx';
import { curveConflicts, curvePreview } from './curveGeometry.ts';
import type { CurvePoint } from './model.ts';

export default function CurveEditor({
  points,
  minimum,
  maximum = 100,
  disabled = false,
  onChange,
}: {
  points: CurvePoint[];
  minimum: number;
  maximum?: number;
  disabled?: boolean;
  onChange: (points: CurvePoint[]) => void;
}) {
  const { token } = theme.useToken();
  const svg = useRef<SVGSVGElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  const [height, setHeight] = useState(180);
  const editor = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const update = () => {
      setWidth(Math.max(240, element.clientWidth));
      setHeight(Math.max(120, element.clientHeight));
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, []);
  const drag = useRef<number | null>(null);
  const left = 38,
    right = 18,
    top = 16,
    bottom = 32;
  const x = (t: number) => left + ((t - 20) / 90) * (width - left - right);
  const y = (d: number) => height - bottom - (d / 100) * (height - top - bottom);
  const conflicts = curveConflicts(points);
  const firstConflict = conflicts[0];
  const isConflict = (index: number, field?: keyof CurvePoint) =>
    conflicts.some((issue) => issue.index === index && (!field || issue.field === field));
  const preview = curvePreview(points, minimum, maximum);
  const line = preview
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.Temperature)},${y(Math.max(minimum, p.Duty))}`)
    .join(' ');
  const first = preview[0],
    last = preview.at(-1);
  const update = (i: number, key: keyof CurvePoint, value: number | null) => {
    if (disabled || value === null) return;
    onChange(points.map((p, j) => (j === i ? { ...p, [key]: value } : p)));
  };
  return (
    <Flex ref={editor} vertical gap={6} className="curve-editor">
      <div className="curve-figure">
        <div ref={container} className="curve-canvas">
          <svg
            ref={svg}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="风扇输出曲线，拖动节点可调整温度和输出"
            onPointerMove={(event) => {
              if (disabled || drag.current === null || !svg.current) return;
              const i = drag.current;
              if (!points[i]) return;
              const previous = points[i - 1],
                next = points[i + 1];
              const box = svg.current.getBoundingClientRect();
              const px = ((event.clientX - box.left) / box.width) * width,
                py = ((event.clientY - box.top) / box.height) * height;
              const t = Math.max(
                previous ? Math.min(110, previous.Temperature + 1) : 20,
                Math.min(
                  next ? next.Temperature - 1 : 110,
                  Math.round(20 + ((px - left) / (width - left - right)) * 90),
                ),
              );
              const d = Math.max(
                previous ? previous.Duty : 0,
                Math.min(
                  next ? next.Duty : 100,
                  Math.round(((height - bottom - py) / (height - top - bottom)) * 100),
                ),
              );
              onChange(points.map((p, j) => (j === i ? { Temperature: t, Duty: d } : p)));
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          >
            {[0, 25, 50, 75, 100].map((d) => (
              <g key={d}>
                <line
                  x1={left}
                  y1={y(d)}
                  x2={width - right}
                  y2={y(d)}
                  stroke={token.colorBorderSecondary}
                />
                <text
                  x={left - 9}
                  y={y(d) + 4}
                  fill={token.colorTextTertiary}
                  textAnchor="end"
                  fontSize="12"
                >
                  {d}
                </text>
              </g>
            ))}
            {(width < 420 ? [20, 50, 80, 110] : [20, 35, 50, 65, 80, 95, 110]).map((t) => (
              <text
                key={t}
                x={x(t)}
                y={height - 10}
                fill={token.colorTextTertiary}
                textAnchor="middle"
                fontSize="12"
              >
                {t}°
              </text>
            ))}
            {first && last && (
              <>
                <path
                  d={`${line} L${x(last.Temperature)},${y(0)} L${x(first.Temperature)},${y(0)} Z`}
                  fill={token.colorPrimaryBg}
                />
                <path
                  d={line}
                  fill="none"
                  stroke={firstConflict ? token.colorError : token.colorPrimary}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                <line
                  x1={left}
                  y1={y(minimum)}
                  x2={width - right}
                  y2={y(minimum)}
                  stroke={token.colorTextSecondary}
                  strokeDasharray="4 4"
                />
                {points.map((p, i) => (
                  // 节点按固定序号保持身份，拖动改变温度时不能重建节点并丢失指针捕获。
                  <circle
                    key={i}
                    cx={x(p.Temperature)}
                    cy={y(Math.min(maximum, Math.max(minimum, p.Duty)))}
                    r={active === i ? 7 : 6}
                    fill={active === i ? token.colorPrimary : token.colorBgLayout}
                    stroke={isConflict(i) ? token.colorError : token.colorPrimary}
                    strokeWidth="2.5"
                    style={{ cursor: disabled ? 'default' : 'grab', touchAction: 'none' }}
                    onPointerDown={(event) => {
                      if (disabled || !event.isPrimary || event.button !== 0) return;
                      drag.current = i;
                      setActive(i);
                      event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                  />
                ))}
              </>
            )}
          </svg>
        </div>
        <Flex justify="space-between" align="center">
          {firstConflict ? (
            <Typography.Text type="danger" role="alert">
              节点 {firstConflict.index + 1} 的
              {firstConflict.field === 'Temperature' ? '温度须高于' : '输出不能低于'}节点{' '}
              {firstConflict.index}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">拖动节点或输入数值</Typography.Text>
          )}
          <Typography.Text type="secondary">
            {maximum < 100 ? `输出范围 ${minimum}–${maximum}%` : `最低输出 ${minimum}%`}
          </Typography.Text>
        </Flex>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: A horizontal scroll viewport needs a keyboard scrolling target. */}
      <section className="curve-matrix-scroll" aria-label="曲线节点数值" tabIndex={0}>
        <table className="curve-matrix">
          <thead className="visually-hidden">
            <tr>
              <th scope="col">节点</th>
              {points.map((_, index) => (
                <th key={index} scope="col">
                  {index + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(['Temperature', 'Duty'] as const).map((key) => (
              <tr key={key}>
                <th scope="row">{key === 'Temperature' ? '温度 °C' : '输出 %'}</th>
                {points.map((point, index) => (
                  <td
                    key={index}
                    data-active={active === index}
                    data-invalid={isConflict(index, key)}
                  >
                    <InputNumber
                      aria-label={`节点 ${index + 1} 的${key === 'Temperature' ? '温度' : '输出'}`}
                      status={isConflict(index, key) ? 'error' : undefined}
                      aria-invalid={isConflict(index, key)}
                      value={point[key]}
                      disabled={disabled}
                      min={key === 'Temperature' ? 20 : 0}
                      max={key === 'Temperature' ? 110 : 100}
                      precision={0}
                      onFocus={() => {
                        setActive(index);
                        editor.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                      }}
                      onChange={(value) => update(index, key, value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Flex>
  );
}
