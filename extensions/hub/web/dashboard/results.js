import { assetUrl, el, finalFile, link, renderAsset, request, reviewPath } from './reviews.js';
import { imageCompare } from './compare.js';
import { previewImages } from './preview.js';

export const taskPath = (record) =>
  `/tasks?results=${record.taskId}#${encodeURIComponent(record.sessionId)}`;
const review = (record, version) =>
  reviewPath(record.uid) + '&revision=' + encodeURIComponent(version.revision);
const stamp = (value) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const versionName = (record, version) =>
  'v' + (record.versions.length - record.versions.indexOf(version));
export function orderedAssets(version) {
  const assets = version.assets || [];
  const index = version.finalAssetIndex;
  if (!version.finalized || !assets[index]) return assets;
  return [assets[index], ...assets.filter((_, i) => i !== index)];
}
const images = (v) => orderedAssets(v).filter((a) => a.width && assetUrl(a.url));
const asImage = (asset, label) => ({
  name: asset.name,
  label,
  src: assetUrl(asset.url),
  download: assetUrl(asset.download),
});
const chosen = (record) =>
  record.versions.find((v) => v.revision === record.revision) || record.versions[0];

export function resultMatches(record, query, type, task) {
  const versions = record.versions;
  const queryMatch = [task?.subject, '#' + record.taskId, ...versions.map((v) => v.title)]
    .join(' ')
    .toLowerCase()
    .includes(query);
  return (
    (type === 'all' && queryMatch) ||
    versions.some((v) =>
      v.assets?.some(
        (a) =>
          (type === 'all' || (type === 'images') === !!a.width) &&
          (queryMatch || [a.label, a.name].join(' ').toLowerCase().includes(query)),
      ),
    )
  );
}

export function resultRow(record, context, from) {
  const version = chosen(record);
  const params = new URLSearchParams({ results: record.taskId, item: record.uid });
  if (from) params.set('from', from);
  const anchor = link('', `/tasks?${params}#${encodeURIComponent(record.sessionId)}`, 'work-row');
  const image = images(version)[0];
  if (image) {
    const thumb = el('img');
    thumb.alt = '';
    thumb.loading = 'lazy';
    thumb.src = assetUrl(image.thumbnail) || assetUrl(image.url);
    anchor.append(thumb);
  } else anchor.append(el('span', version.kind === 'brief' ? '简报' : '审核', 'work-type'));
  const body = el('div');
  const count = record.versions.length;
  const adopted = record.adoptedRevision ? `已采用 ${versionName(record, version)}` : '跟随最新';
  body.append(
    el('strong', version.title),
    el(
      'p',
      [
        context,
        `${count} 个版本`,
        adopted,
        version.assets?.length ? `${version.assets.length} 个文件` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  anchor.append(body, el('span', count > 1 ? '查看版本 ›' : '查看详情 ›', 'work-open'));
  return anchor;
}

function control(text, action, cls = '') {
  const button = el('button', text, cls);
  button.type = 'button';
  button.onclick = action;
  return button;
}
function select(label, items, value, change) {
  const field = el('select');
  field.setAttribute('aria-label', label);
  for (const [key, name] of items) field.add(new Option(name, key));
  field.value = value;
  field.onchange = () => change(field.value);
  return field;
}
function filesOf(version) {
  const list = el('ul', '', 'assets');
  if (version.finalized && version.assets?.[version.finalAssetIndex]) {
    const others = el('details', '', 'round-originals');
    const remaining = orderedAssets(version).slice(1);
    if (!remaining.length) return list;
    list.append(...remaining.map(renderAsset));
    others.append(el('summary', '查看其他送审文件（' + remaining.length + '）'), list);
    return others;
  }
  list.append(...(version.assets || []).map(renderAsset));
  return list;
}
function summary(record, version) {
  const box = el('div', '', 'work-summary');
  box.append(
    link(
      version.kind === 'brief' ? '打开简报 ↗' : '查看审核记录 ↗',
      review(record, version),
      'version-source',
    ),
  );
  const final = finalFile(version, version.assets);
  if (final) box.append(final);
  const paragraph = el('p', '正在读取说明…');
  box.prepend(paragraph);
  request(
    '/api/reviews/' +
      encodeURIComponent(record.uid) +
      '?revision=' +
      encodeURIComponent(version.revision),
  )
    .then((card) => {
      paragraph.textContent = card.summaryMarkdown || '';
      if (card.answer?.note) box.append(el('p', '审核备注 · ' + card.answer.note));
      if (version.finalAssetIndex === undefined && card.answer?.committedState?.['审核意见'])
        box.append(el('p', '审核意见 · ' + card.answer.committedState['审核意见']));
    })
    .catch(() => {
      paragraph.textContent = '说明暂时不可用，请打开原记录查看。';
    });
  return box;
}

// State here belongs to the current detail only. No write occurs while browsing or comparing.
export function mountVersions(root, record, task, caption, refresh) {
  const versions = record.versions;
  const url = new URL(location.href);
  const back = url.searchParams.get('from');
  const crumbs = el('div', '', 'crumbs');
  if (back === 'library' || back === 'session')
    crumbs.append(
      link('← 返回资源', '/tasks?view=assets' + (back === 'session' ? location.hash : '')),
    );
  crumbs.append(
    link((back ? '' : '← ') + `任务 #${record.taskId} 的成果`, taskPath(record)),
    el('small', caption),
  );
  let current =
    versions.find((v) => v.revision === url.searchParams.get('revision')) || chosen(record);
  let other = versions.find((v) => v !== current);
  let comparing = false,
    saving = false;
  const title = el('h1', record.title);
  const subtitle = el(
    'p',
    [
      task?.subject,
      `${versions.length} 个版本`,
      record.adoptedRevision ? '已采用 ' + versionName(record, chosen(record)) : '默认跟随最新版本',
    ]
      .filter(Boolean)
      .join(' · '),
    'summary',
  );
  const layout = el('div', '', 'work-layout');
  const content = el('div', '', 'work-main');
  const rail = el('div', '', 'work-rail');
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', '版本列表');
  const feedback = el('p', '', 'feedback');
  feedback.setAttribute('role', 'status');
  layout.append(content, rail);
  root.replaceChildren(crumbs, title, subtitle, layout);
  function centerSelection() {
    const entry = rail.querySelector('[aria-current]');
    if (!entry || rail.scrollWidth <= rail.clientWidth) return;
    rail.scrollLeft = entry.offsetLeft - (rail.clientWidth - entry.offsetWidth) / 2;
  }
  const observer = new ResizeObserver(() => {
    if (!root.contains(rail)) {
      observer.disconnect();
      return;
    }
    centerSelection();
  });
  observer.observe(rail);
  function remember() {
    const address = new URL(location.href);
    address.searchParams.set('revision', current.revision);
    history.replaceState(null, '', address);
  }
  async function adopt(revision) {
    if (saving || !root.contains(content)) return;
    saving = true;
    if (revision === null) {
      const address = new URL(location.href);
      address.searchParams.delete('revision');
      history.replaceState(null, '', address);
    } else remember();
    paint();
    feedback.textContent = '正在保存…';
    try {
      await request('/api/results/' + encodeURIComponent(record.uid) + '/adopt', {
        taskId: record.taskId,
        revision,
        latestRevision: versions[0].revision,
        adoptedRevision: record.adoptedRevision ?? null,
      });
      feedback.textContent = '已保存';
      await refresh();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      saving = false;
      if (root.contains(content)) paint();
    }
  }
  function paint() {
    title.textContent = current.title;
    document.title = current.title + ' · 成果 · Pi Tasks';
    rail.replaceChildren();
    content.replaceChildren();
    for (const version of versions) {
      const label = versionName(record, version);
      const entry = control('', () => {
        if (version === current) return;
        if (version === other) other = current;
        current = version;
        feedback.textContent = '';
        remember();
        paint();
        rail.querySelector('[aria-current]')?.focus({ preventScroll: true });
      });
      if (version === current) entry.setAttribute('aria-current', 'true');
      entry.disabled = saving;
      const badges = [
        label,
        version === versions[0] ? '最新' : '',
        version.finalized ? '定稿' : '',
        version.revision === record.adoptedRevision ? '✓ 已采用' : '',
      ].filter(Boolean);
      entry.append(
        el('strong', badges.join(' · ')),
        el('span', version.title),
        el('time', stamp(version.updatedAt)),
      );
      rail.append(entry);
    }
    centerSelection();
    const controls = el('div', '', 'work-controls');
    if (other) {
      const toggle = control(comparing ? '退出对比' : '对比版本', () => {
        comparing = !comparing;
        paint();
      });
      toggle.setAttribute('aria-pressed', String(comparing));
      controls.append(toggle);
    }
    const pinned = record.adoptedRevision === current.revision;
    const apply = control(
      pinned ? '恢复跟随最新' : '采用 ' + versionName(record, current),
      () => adopt(pinned ? null : current.revision),
      pinned ? '' : 'primary',
    );
    apply.disabled = saving;
    controls.append(apply);
    if (comparing) {
      const selector = select(
        '左侧版本',
        versions
          .filter((v) => v !== current)
          .map((v) => [v.revision, versionName(record, v) + ' · ' + v.title]),
        other.revision,
        (id) => {
          other = versions.find((v) => v.revision === id);
          paint();
        },
      );
      const pair = el('div', '', 'work-pair');
      pair.append(
        selector,
        el('span', '对比'),
        el('strong', versionName(record, current) + ' · ' + current.title),
      );
      content.append(pair);
      if (images(current).length && images(other).length) {
        const stage = el('div');
        const picks = el('div', '', 'work-pair');
        const sides = [other, current],
          indexes = [0, 0];
        function draw() {
          const sources = sides.map((v, i) => {
            const a = images(v)[indexes[i]];
            return asImage(a, versionName(record, v) + ' · ' + (a.label || a.name));
          });
          stage.replaceChildren(imageCompare({ images: sources }));
        }
        sides.forEach((v, i) => {
          const options = images(v);
          if (options.length > 1)
            picks.append(
              select(
                versionName(record, v) + ' 图片',
                options.map((a, k) => [
                  String(k),
                  versionName(record, v) + ' · ' + (a.label || a.name),
                ]),
                '0',
                (key) => {
                  indexes[i] = Number(key);
                  draw();
                },
              ),
            );
        });
        draw();
        if (picks.childElementCount) content.append(picks);
        content.append(stage);
      }
      const columns = el('div', '', 'work-columns');
      for (const v of [other, current]) {
        const col = el('div');
        col.append(
          el('h2', versionName(record, v) + ' · ' + v.title),
          summary(record, v),
          filesOf(v),
        );
        columns.append(col);
      }
      content.append(controls, feedback, columns);
    } else {
      const gallery = images(current);
      if (gallery.length) {
        const cover = control(
          '',
          () =>
            previewImages(
              gallery.map((a) => asImage(a, a.label || a.name)),
              0,
              cover,
            ),
          'work-cover',
        );
        cover.setAttribute('aria-label', '预览 ' + current.title);
        const img = el('img');
        img.src = assetUrl(gallery[0].url);
        img.alt = gallery[0].label || gallery[0].name;
        cover.append(img);
        content.append(cover);
      }
      content.append(
        controls,
        feedback,
        el('h2', versionName(record, current) + ' · ' + current.title),
        summary(record, current),
        filesOf(current),
      );
    }
  }
  paint();
}
