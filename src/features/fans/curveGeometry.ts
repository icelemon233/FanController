import type { CurvePoint } from './model.ts';

// Clip each interpolated segment at both hardware limits, not just its endpoints.
export function curvePreview(points: CurvePoint[], minimum: number, maximum = 100): CurvePoint[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  const clamp = (value: number) => Math.min(maximum, Math.max(minimum, value));
  const result: CurvePoint[] = [{ Temperature: 20, Duty: clamp(first.Duty) }];
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    if (!point) continue;
    const previous = points[index - 1];
    if (previous && point.Temperature > previous.Temperature) {
      for (const limit of new Set([minimum, maximum])) {
        if (previous.Duty < limit && point.Duty > limit)
          result.push({
            Temperature:
              previous.Temperature +
              ((limit - previous.Duty) / (point.Duty - previous.Duty)) *
                (point.Temperature - previous.Temperature),
            Duty: limit,
          });
      }
    }
    result.push({ Temperature: point.Temperature, Duty: clamp(point.Duty) });
  }
  result.push({ Temperature: 110, Duty: clamp(last.Duty) });
  return result;
}

export function curveConflicts(points: CurvePoint[]) {
  const issues: { index: number; field: keyof CurvePoint }[] = [];
  points.forEach((point, index) => {
    const previous = points[index - 1];
    if (!previous) return;
    if (point.Temperature <= previous.Temperature) issues.push({ index, field: 'Temperature' });
    if (point.Duty < previous.Duty) issues.push({ index, field: 'Duty' });
  });
  return issues;
}
