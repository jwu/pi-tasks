import { expect, test } from 'vitest';
import { imagePoint, regionBetween } from '../extensions/hub/web/dashboard/preview.js';

// Bounding boxes already include the pan and zoom applied by the viewer.
test.each([
  [0, 400, 200, 100, 25],
  [90, 200, 400, 175, 100],
  [180, 400, 200, 300, 175],
  [-90, 200, 400, 25, 300],
  [450, 200, 400, 175, 100],
])('undoes pan, zoom and %i degrees of rotation', (angle, width, height, dx, dy) => {
  const rect = { left: -125, top: 50, width, height };
  expect(imagePoint(rect, angle, rect.left + dx, rect.top + dy)).toEqual({ x: 0.25, y: 0.125 });
});

test('normalizes reverse drags and clips the end after rotation', () => {
  const rect = { left: 20, top: 10, width: 200, height: 400 };
  const start = imagePoint(rect, 90, 70, 210);
  expect(regionBetween(start, imagePoint(rect, 90, 300, -10))).toEqual({
    x: 0,
    y: 0,
    width: 0.5,
    height: 0.75,
  });
  expect(regionBetween({ x: 0, y: 0 }, { x: 2, y: 2 })).toEqual({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
});

test('rejects outside starts, non-finite points and empty selections including after clipping', () => {
  const center = { x: 0.5, y: 0.5 };
  expect(regionBetween({ x: -0.1, y: 0 }, center)).toBeNull();
  expect(regionBetween(center, { x: Infinity, y: 1 })).toBeNull();
  expect(regionBetween(center, { x: 0, y: NaN })).toBeNull();
  expect(regionBetween(center, center)).toBeNull();
  expect(regionBetween(center, { x: 0, y: 0.5 })).toBeNull();
  expect(regionBetween({ x: 1, y: 0 }, { x: 2, y: 1 })).toBeNull();
});
