export function angleAt(x: number, y: number) {
  return (Math.atan2(x, -y) * 180) / Math.PI;
}

export function turnBy(previous: number, angle: number) {
  // Continue through the gap at six o'clock without changing ends.
  return ((angle - previous + 540) % 360) - 180;
}

export function stepKey(key: string, value: number, min: number, max: number) {
  switch (key) {
    case 'Home':
      return min;
    case 'End':
      return max;
    case 'ArrowUp':
    case 'ArrowRight':
      return value + 1;
    case 'ArrowDown':
    case 'ArrowLeft':
      return value - 1;
    case 'PageUp':
      return value + 5;
    case 'PageDown':
      return value - 5;
  }
}

export function visualRpm(rpm: number | null) {
  // A scaled representation keeps individual blades legible at desktop refresh rates.
  return rpm !== null && Number.isFinite(rpm) && rpm > 0 ? Math.min(44, 6 + rpm / 92) : 0;
}
