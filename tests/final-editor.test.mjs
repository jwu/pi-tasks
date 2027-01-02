import { expect, test } from 'vitest';
import { reviewChoice } from '../extensions/hub/web/dashboard/composer.js';
import { orderedAssets } from '../extensions/hub/web/dashboard/results.js';

test('only an explicit final choice pins a round or a named image', () => {
  const card = { canFinalize: true, images: [{ label: '暖霞' }, { label: '暮蓝' }] };
  expect(reviewChoice(card, '1')).toEqual({ finalize: false, label: '暮蓝' });
  expect(reviewChoice(card, 'final:1')).toEqual({ finalize: true, label: '暮蓝' });
  for (const value of ['', 'dismiss', 'revise', 'final:9', 'final:round']) {
    expect(reviewChoice(card, value).finalize).toBe(false);
  }
  expect(reviewChoice({ ...card, canFinalize: false }, 'final:1').finalize).toBe(false);
  expect(reviewChoice({ canFinalize: true }, 'final:round').finalize).toBe(true);
  expect(reviewChoice({ canFinalize: true }, 'commit').finalize).toBe(false);
});

test('show the selected original first without changing saved file or mention indices', () => {
  const assets = Object.freeze([
    { name: 'cover.png', url: 'a' },
    { name: 'cover.png', url: 'b' },
    { name: 'brief.txt' },
  ]);
  expect(orderedAssets({ assets, finalized: true, finalAssetIndex: 1 })).toEqual([
    assets[1],
    assets[0],
    assets[2],
  ]);
  expect(orderedAssets({ assets, finalized: true })).toBe(assets);
  expect(orderedAssets({ assets })).toBe(assets);
});
