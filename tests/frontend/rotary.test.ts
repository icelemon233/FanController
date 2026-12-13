import test from 'node:test';
import assert from 'node:assert/strict';
import { angleAt, stepKey, turnBy, visualRpm } from '../../src/features/fans/dialMotion.ts';
import { renderDialSound, sampleRate } from '../../src/features/fans/dialSound.ts';

test('clockwise detents stay continuous when the grip crosses the bottom gap', () => {
  assert.equal(angleAt(0, -3), 0);
  assert.equal(angleAt(2, 0), 90);
  assert.equal(turnBy(179, -178), 3);
  assert.equal(turnBy(-176, 178), -6);
  for (let start = -180; start <= 180; start++) {
    for (const offset of [-66, -2, 1, 15, 110]) {
      const next = ((start + offset + 540) % 360) - 180;
      assert.equal(turnBy(start, next), offset);
    }
  }
});

test('manual controls use the channel limits and never imply rotation for missing or stopped fans', () => {
  assert.equal(stepKey('Home', 44, 27, 90), 27);
  assert.equal(stepKey('End', 44, 27, 90), 90);
  assert.equal(stepKey('PageDown', 44, 27, 90), 39);
  assert.equal(stepKey('ArrowRight', 44, 27, 90), 45);
  assert.equal(stepKey('Enter', 44, 27, 90), undefined);
  for (const n of [null, 0, -1, Number.NaN, Infinity]) assert.equal(visualRpm(n), 0);
  assert.ok(visualRpm(2200) > visualRpm(1400));
  assert.ok(visualRpm(5000) <= 44);
});

test('silent idle, two distinct clicks and a finite soft air tail with headroom', () => {
  const tick = renderDialSound('tick');
  const notch = renderDialSound('notch');
  const release = renderDialSound('release');
  assert.notDeepEqual(tick, notch);
  assert.ok(tick.length < sampleRate * 0.06);
  assert.ok(release.length < sampleRate * 0.4);
  for (const wave of [tick, notch, release]) {
    const peak = Math.max(...wave.map(Math.abs));
    assert.ok(peak > 0.055 && peak < 0.36);
    assert.ok(Math.abs(wave.at(-1) ?? 1) < 0.0001);
  }
  const wind = release.slice(sampleRate / 10, sampleRate / 4);
  assert.ok(Math.max(...wind.map(Math.abs)) > 0.015);
});
