import { expect, test } from 'vitest';
import {
  attachmentError,
  referenceItems,
  submissionBody,
} from '../extensions/hub/web/dashboard/composer.js';

test('number media by kind while retaining the underlying publication and upload indices', () => {
  const assets = [
    { name: 'clip.MOV' },
    { name: 'brief.pdf' },
    ...Array(10).fill({ name: 'same.png' }),
  ];
  const uploads = [
    { id: 'first', file: { name: 'clip.MOV' } },
    { id: 'second', file: { name: 'same.png' } },
  ];
  const items = referenceItems(assets, uploads);
  expect(items.map((item) => item.label).slice(0, 3)).toEqual(['视频一', '文件一', '图一']);
  expect(items.at(-3)).toMatchObject({ label: '图十', index: 11, source: 'asset' });
  expect(items.at(-2)).toMatchObject({ label: '视频二', index: 0, source: 'attachment' });
  expect(items.at(-1)).toMatchObject({ label: '图十一', index: 1, id: 'second' });
  expect(referenceItems(assets, uploads.slice(1)).at(-1)).toMatchObject({
    label: '图十一',
    index: 0,
    id: 'second',
  });
});

test('reject an entire invalid addition and accept exact feedback limits', () => {
  const max = 20 * 1024 * 1024;
  expect(attachmentError([{ size: 0 }])).toBeTruthy();
  expect(attachmentError(Array(9).fill({ size: 1 }))).toBeTruthy();
  expect(attachmentError([{ size: max }, { size: 1 }])).toBeTruthy();
  expect(attachmentError(Array(8).fill({ size: max / 8 }))).toBeUndefined();
});

test('keep plain decisions on JSON and send files separately from the revision-bound draft', async () => {
  const payload = { revision: 'original', note: '调整字号', committedState: { 审核意见: 'B' } };
  expect(submissionBody(payload, [])).toBe(payload);
  const files = ['first', 'second'].map((text) => new File([text], '参考.txt'));
  const body = submissionBody(payload, files);
  expect(JSON.parse(body.get('payload'))).toEqual(payload);
  const sent = body.getAll('files');
  expect(sent.map((file) => file.name)).toEqual(['参考.txt', '参考.txt']);
  expect(await Promise.all(sent.map((file) => file.text()))).toEqual(['first', 'second']);
});
