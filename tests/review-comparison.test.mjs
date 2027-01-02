import { afterEach, expect, test, vi } from 'vitest';
import { initialImageIndex, roundImages } from '../extensions/hub/web/dashboard/reviews.js';

const origin = 'http://127.0.0.1:4320';
afterEach(() => vi.unstubAllGlobals());

function round(revision) {
  const assets = ['A', 'B', 'detail'].map((label, i) => {
    const url = `/api/assets/card/${revision}/${i}`;
    return { label, name: 'cover.png', width: 320, url, download: url + '?download=1' };
  });
  return {
    revision,
    images: assets.slice(0, 2).map(({ label, url }) => ({ label, src: url })),
    assets: [...assets, { name: 'notes.txt', url: `/api/assets/card/${revision}/3` }],
  };
}

test('keep each revision and file distinct without duplicating native comparison images', () => {
  vi.stubGlobal('location', { origin });
  for (const revision of ['returned', 'current']) {
    const card = round(revision);
    const files = roundImages(card);
    expect(files.map((f) => f.label)).toEqual(['A', 'B', 'detail']);
    files.forEach((file, index) => {
      expect(file.name).toBe('cover.png');
      expect(file.src).toBe(`${origin}/api/assets/card/${revision}/${index}`);
      expect(file.download).toBe(file.src + '?download=1');
    });
  }
});

test('prefer an explicit review choice and keep comparison selection independent of the decision', () => {
  vi.stubGlobal('location', { origin });
  const card = round('current');
  const files = roundImages(card);
  card.initialState = { 审核意见: 'B' };
  expect(initialImageIndex(card, files)).toBe(0);
  expect(initialImageIndex(card, files, 'B')).toBe(1);
  card.answer = { committedState: { 审核意见: 'B' } };
  expect(initialImageIndex(card, files)).toBe(1);
  expect(initialImageIndex(card, files, '退回修改')).toBe(0);
  expect(card.answer.committedState).toEqual({ 审核意见: 'B' });
});

test('handle inline legacy images, attachment-only rounds and non-image drafts', () => {
  vi.stubGlobal('location', { origin });
  const src = 'data:image/png;base64,AAAA';
  expect(roundImages({ images: [{ src, label: 'legacy' }] })).toMatchObject([{ src }]);
  expect(roundImages({ assets: round('old').assets })).toHaveLength(3);
  expect(roundImages({ hasFrame: true })).toEqual([]);
  expect(roundImages({ images: [{ src: 'https://example.org/file.png' }] })).toEqual([]);
});
