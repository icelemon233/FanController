const test = require('node:test');
const assert = require('node:assert/strict');
const { placeMenu } = require('../../desktop/tray-menu-layout.cjs');

test('tray menu remains inside negative-coordinate work areas and clamps oversized content', () => {
  const area = { x: -1920, y: -200, width: 1920, height: 1080 };
  const menu = placeMenu({ width: 220, height: 150 }, { x: -30, y: 860 }, area);
  assert.deepEqual(menu, { x: -220, y: 730, width: 220, height: 150 });
  const large = placeMenu({ width: 3000, height: 1500 }, { x: -1900, y: -180 }, area);
  assert.deepEqual(large, area);
});
