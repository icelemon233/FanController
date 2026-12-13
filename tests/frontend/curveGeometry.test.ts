import assert from 'node:assert/strict';
import test from 'node:test';
import { curveConflicts, curvePreview } from '../../src/features/fans/curveGeometry.ts';

test('the displayed curve holds the floor until the raw segment actually crosses it and extends endpoint output', () => {
  const points = [
    { Temperature: 30, Duty: 20 },
    { Temperature: 70, Duty: 60 },
  ];
  assert.deepEqual(curvePreview(points, 40), [
    { Temperature: 20, Duty: 40 },
    { Temperature: 30, Duty: 40 },
    { Temperature: 50, Duty: 40 },
    { Temperature: 70, Duty: 60 },
    { Temperature: 110, Duty: 60 },
  ]);
  assert.equal(points.length, 2);
  assert.equal(points[0]?.Duty, 20);
  assert.ok(curvePreview(points, 80).every((point) => point.Duty === 80));
  assert.deepEqual(curvePreview([], 30), []);
});

test('invalid cells identify the later node and distinguish temperature from output', () => {
  const points = [
    { Temperature: 30, Duty: 40 },
    { Temperature: 30, Duty: 40 },
    { Temperature: 70, Duty: 35 },
  ];
  assert.deepEqual(curveConflicts(points), [
    { index: 1, field: 'Temperature' },
    { index: 2, field: 'Duty' },
  ]);
  assert.deepEqual(
    curveConflicts([
      { Temperature: 30, Duty: 40 },
      { Temperature: 60, Duty: 40 },
    ]),
    [],
  );
});

test('both hardware limits clip the rendered curve without changing saved inputs', () => {
  const points = [
    { Temperature: 30, Duty: 10 },
    { Temperature: 70, Duty: 90 },
  ];
  const preview = curvePreview(points, 24, 80);
  assert.equal(preview[0]?.Duty, 24);
  assert.equal(preview.at(-1)?.Duty, 80);
  assert.ok(preview.some((p) => p.Temperature === 37 && p.Duty === 24));
  assert.ok(preview.some((p) => p.Temperature === 65 && p.Duty === 80));
  assert.equal(points[0]?.Duty, 10);
});
