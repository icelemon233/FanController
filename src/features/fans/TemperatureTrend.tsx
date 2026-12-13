export default function MiniTrend({ values, color }: { values: (number | null)[]; color: string }) {
  const data = values.map((v, i) => (v === null ? null : { v, i })).filter((v) => v !== null);
  if (!data.length) return <div className="trend-placeholder" />;
  const x = (i: number) => (data.length < 2 ? 154 : 4 + (i / Math.max(1, values.length - 1)) * 150);
  const center = (Math.max(...data.map((p) => p.v)) + Math.min(...data.map((p) => p.v))) / 2;
  const amplitude = Math.max(10, ...data.map((p) => Math.abs(p.v - center)));
  const y = (v: number) => 29 - ((v - center) * 21) / amplitude;
  const d = data
    .map((p, i) => `${i && data[i - 1]?.i === p.i - 1 ? 'L' : 'M'}${x(p.i)},${y(p.v)}`)
    .join(' ');
  const last = data.at(-1);
  return (
    <svg className="mini-trend" viewBox="0 0 162 58" aria-hidden="true">
      {[8, 29, 50].map((t) => (
        <line
          key={t}
          x1={4}
          x2={158}
          y1={t}
          y2={t}
          stroke={color}
          opacity=".18"
          strokeDasharray="4 4"
        />
      ))}
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {last && <circle cx={x(last.i)} cy={y(last.v)} r="7" fill={color} opacity=".15" />}
      {last && <circle cx={x(last.i)} cy={y(last.v)} r="3.5" fill={color} />}
    </svg>
  );
}
