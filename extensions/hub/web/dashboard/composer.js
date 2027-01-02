import { previewVideo, timeLabel, videoPoster } from './video.js';
import { previewImages } from './preview.js';
import { bindMentions } from './mentions.js';

const maxBytes = 20 * 1024 * 1024;
export function attachmentError(files) {
  if (files.length > 8) return '一次最多添加 8 个附件。';
  if (files.some((file) => !file.size)) return '无法添加空文件或文件夹。';
  if (files.reduce((bytes, file) => bytes + file.size, 0) > maxBytes)
    return '附件合计不能超过 20 MiB。';
}

export function submissionBody(payload, files) {
  if (!files.length) return payload;
  const form = new FormData();
  form.append('payload', JSON.stringify(payload));
  for (const file of files) form.append('files', file, file.name);
  return form;
}

function fileKind(file) {
  const type = file.type || file.mime || '';
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|heic|bmp|svg)$/i.test(file.name))
    return 'image';
  if (type.startsWith('video/') || /\.(mp4|m4v|ogv|mov|webm|avi|mkv)$/i.test(file.name))
    return 'video';
  return 'file';
}

function numeral(n) {
  const digits = '零一二三四五六七八九';
  if (n < 10) return digits[n];
  return (n >= 20 ? digits[Math.floor(n / 10)] : '') + '十' + (n % 10 ? digits[n % 10] : '');
}

// Display numbers are local to one review. IDs survive removing another file;
// wire indices always refer to the current publication or the final upload order.
export function referenceItems(assets, uploads) {
  const counts = { image: 0, video: 0, file: 0 };
  const prefix = { image: '图', video: '视频', file: '文件' };
  const items = [];
  function append(source, index, id, file, thumb) {
    const kind = fileKind(file);
    const name =
      file.label && file.label !== file.name ? file.label + '（' + file.name + '）' : file.name;
    const label = prefix[kind] + numeral(++counts[kind]);
    items.push({ source, index, id, kind, label, name, thumb });
  }
  assets.forEach((file, i) => append('asset', i, 'asset-' + i, file, file.thumbnail));
  uploads.forEach(({ file, id, thumb }, i) => append('attachment', i, id, file, thumb));
  return items;
}

// The outcome is independent of the image currently displayed in comparison.
export function reviewChoice(card, choice) {
  const requested = choice.startsWith('final:');
  const index = requested ? choice.slice(6) : choice;
  const label = card.images?.[index]?.label;
  const finalize =
    card.canFinalize === true && requested && (card.images ? !!label : index === 'round');
  return { finalize, label };
}

// The host owns the entire draft. Historical sections and comparison controls
// never create another editor or hold references to the selected files.
export function reviewEditor(card, number, signal, submit) {
  const editor = document.createElement('section');
  editor.className = 'review-form';
  editor.innerHTML = `<dl class="draft"></dl>
    <div class="compose-box">
      <ul class="review-files" aria-label="待提交的附件"></ul>
      <div id="review-note" class="review-note" role="textbox" contenteditable="true" aria-multiline="true" aria-label="审核备注"></div>
      <div class="mention-menu" hidden></div>
      <div class="compose-tools">
        <input type="file" multiple hidden>
        <button class="attach" title="添加附件，最多 8 个，共 20 MiB" aria-label="添加附件"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg></button>
        <button class="mention-toggle" title="引用图片、视频或文件" aria-label="引用素材">@</button>
        <small class="review-context"></small>
        <select aria-label="审核结果"></select>
        <button class="primary" title="提交审核" aria-label="提交审核"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button>
      </div>
    </div>
    <p class="decision-hint" id="decision-hint" aria-live="polite"></p>
    <p role="status" class="feedback"></p>`;
  const find = (selector) => editor.querySelector(selector);
  const note = find('.review-note');
  note.dataset.placeholder = '写下审核意见，输入 @ 引用图片、视频或文件';
  note.setAttribute('aria-placeholder', note.dataset.placeholder);
  const select = find('select');
  const send = find('.primary');
  const input = find('input');
  const list = find('ul');
  const feedback = find('.feedback');
  const preview = find('dl');
  find('small').textContent = `第 ${number} 轮`;
  find('small').title = card.title;
  const files = new Map();
  let sequence = 0;
  const items = () => referenceItems(card.assets ?? [], [...files.values()]);
  const mentions = bindMentions(
    note,
    find('.mention-menu'),
    items,
    signal,
    (index, region, chip, time) => {
      const file = card.assets[index];
      if (time) return previewVideo(file, chip, { time, region });
      previewImages(
        [
          {
            src: file.url,
            label: chip.textContent,
            name: file.name,
            download: file.download,
            region,
          },
        ],
        0,
        chip,
      );
    },
  );
  const mentionToggle = find('.mention-toggle');
  mentionToggle.onmousedown = (event) => event.preventDefault();
  mentionToggle.onclick = () => mentions.open();
  let draft = card.initialState ?? {};
  let busy = false;
  let edited = false;
  let queuedDraft;
  const missingMessage = '引用的文件已移除，请重新选择或删除该引用。';
  note.oninput = () => {
    edited = true;
    if (feedback.textContent === missingMessage && !note.querySelector('.mention-chip.missing'))
      feedback.textContent = '';
  };
  const hint = find('.decision-hint');
  select.setAttribute('aria-describedby', hint.id);
  function populateChoices() {
    select.replaceChildren();
    if (card.images) select.add(new Option('请选择方案', ''));
    const options = (title) => {
      const group = document.createElement('optgroup');
      group.label = title;
      select.append(group);
      return group;
    };
    const ordinary = card.canFinalize ? options('仅反馈，不固定版本') : select;
    if (card.images)
      card.images.forEach(({ label }, i) => ordinary.append(new Option(label, String(i))));
    else ordinary.append(new Option('反馈意见', 'commit'));
    if (card.canFinalize) {
      const final = options('确认定稿并采用');
      if (card.images)
        card.images.forEach(({ label }, i) =>
          final.append(new Option('定稿：' + label, 'final:' + i)),
        );
      else final.append(new Option('采用本轮定稿', 'final:round'));
    }
    select.add(new Option('退回修改', 'revise'));
    select.add(new Option('不采纳并关闭', 'dismiss'));
  }
  populateChoices();
  function setFinalizationAllowed(allowed) {
    if (allowed === card.canFinalize || signal.aborted) return;
    const previous = select.value;
    card.canFinalize = allowed;
    populateChoices();
    // Never silently turn a pending finalization into an ordinary submission.
    select.value = previous;
    if (previous.startsWith('final:')) {
      select.selectedIndex = -1;
      feedback.textContent = '采用设置已变更，请重新选择审核结果。';
    }
    sync();
  }
  function sync() {
    send.disabled = busy || !select.value;
    const { finalize, label } = reviewChoice(card, select.value);
    select.dataset.choice = label || '';
    const description = label ? '「' + label + '」' : '第 ' + number + ' 轮整稿';
    hint.textContent = finalize
      ? '提交后固定采用' + description + '，任务状态不变。'
      : card.taskId && card.canFinalize === false
        ? '本次仅提交审核意见，不会替换已采用版本。'
        : '';
    send.title = finalize ? '确认定稿并采用' + description : '提交审核';
    send.setAttribute('aria-label', send.title);
  }
  select.onchange = () => {
    if (feedback.textContent === '采用设置已变更，请重新选择审核结果。') feedback.textContent = '';
    sync();
  };
  sync();

  function drawFiles() {
    list.replaceChildren();
    const labels = items().filter((item) => item.source === 'attachment');
    for (const [file, { thumb, video }] of files) {
      const item = document.createElement('li');
      item.title = file.name;
      const label = labels[list.childElementCount].label;
      const local = { url: video, download: video, name: file.name };
      const card = video
        ? videoPoster(local, (trigger) => previewVideo(local, trigger, { play: true }))
        : document.createElement(thumb ? 'button' : 'div');
      card.classList.add('file-card');
      if (thumb) {
        const media = document.createElement('img');
        media.src = thumb;
        media.alt = '';
        card.setAttribute('aria-label', '预览 ' + file.name);
        card.onclick = () =>
          previewImages([{ src: thumb, name: file.name, origin: () => media }], 0, card);
        card.append(media);
      } else if (!video) {
        const ext = document.createElement('strong');
        ext.textContent = file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase() || '文件';
        card.append(ext);
      }
      const caption = document.createElement('span');
      caption.className = 'file-caption';
      caption.textContent = label;
      card.append(caption);
      const remove = document.createElement('button');
      remove.className = 'remove-file';
      remove.textContent = '×';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.onclick = () => {
        if (thumb || video) URL.revokeObjectURL(thumb || video);
        files.delete(file);
        feedback.textContent = '';
        drawFiles();
        note.focus();
      };
      item.append(card, remove);
      list.append(item);
    }
    mentions.refresh();
  }
  function add(incoming) {
    if (busy || signal.aborted || !incoming.length) return;
    const error = attachmentError([...files.keys(), ...incoming]);
    feedback.textContent = error || '';
    if (error) return;
    for (const file of incoming) {
      if (files.has(file)) continue;
      const image = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
      files.set(file, {
        file,
        id: 'upload-' + ++sequence,
        thumb: image ? URL.createObjectURL(file) : undefined,
        video: fileKind(file) === 'video' ? URL.createObjectURL(file) : undefined,
      });
    }
    drawFiles();
    note.focus();
  }
  signal.addEventListener(
    'abort',
    () => {
      for (const { thumb, video } of files.values())
        if (thumb || video) URL.revokeObjectURL(thumb || video);
      files.clear();
    },
    { once: true },
  );
  find('.attach').onclick = () => input.click();
  input.onchange = () => {
    add(input.files);
    input.value = '';
  };
  editor.onpaste = (event) => {
    if (!event.clipboardData?.files.length) return;
    event.preventDefault();
    add(event.clipboardData.files);
  };
  editor.ondragover = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    editor.classList.add('dragging');
  };
  editor.ondragleave = (event) => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove('dragging');
  };
  editor.ondrop = (event) => {
    editor.classList.remove('dragging');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add(event.dataTransfer.files);
  };
  function update(value, comment) {
    if (busy) {
      queuedDraft = { value, comment };
      return;
    }
    draft = value;
    preview.replaceChildren();
    for (const [key, val] of Object.entries(value)) {
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = key;
      detail.textContent = typeof val === 'object' ? JSON.stringify(val) : String(val);
      preview.append(term, detail);
    }
    if (!edited) mentions.setText(typeof comment === 'string' ? comment : '');
  }
  if (!card.images) update(draft);
  send.onclick = async () => {
    if (!select.value || busy || signal.aborted) return;
    const { note: text, references, missing } = mentions.read();
    if (missing || references.length > 128) {
      feedback.textContent = missing ? missingMessage : '一次最多引用 128 处素材。';
      note.focus();
      return;
    }
    const choice = select.value;
    const dismiss = choice === 'dismiss';
    const { finalize, label } = reviewChoice(card, choice);
    const payload = {
      action: dismiss ? 'dismiss' : 'commit',
      revision: card.revision,
      ...(finalize ? { finalize: true } : {}),
      ...(choice === 'revise' && !card.images ? { revisionRequested: true } : {}),
      committedState: card.images
        ? dismiss
          ? {}
          : { 审核意见: choice === 'revise' ? '退回修改' : label }
        : draft,
      note: text,
      ...(references.length ? { references } : {}),
    };
    busy = true;
    editor.inert = true;
    const frame = editor.parentElement.querySelector('.review-round:first-child iframe');
    if (frame) frame.inert = true;
    feedback.textContent = files.size ? '正在提交审核和附件…' : '正在提交审核…';
    try {
      await submit(submissionBody(payload, [...files.keys()]));
    } catch (error) {
      busy = false;
      sync();
      editor.inert = false;
      if (frame) frame.inert = false;
      if (queuedDraft) {
        update(queuedDraft.value, queuedDraft.comment);
        queuedDraft = undefined;
      }
      feedback.textContent = error.message;
    }
  };
  function regionHandler(src) {
    const index = card.assets?.findIndex(
      (file) => file.width && file.height && new URL(file.url, location.origin).href === src,
    );
    if (!(index >= 0)) return;
    return (region) => {
      if (!busy && !signal.aborted && editor.isConnected) mentions.addRegion(index, region);
    };
  }
  function videoHandler(file) {
    const index = card.assets?.indexOf(file);
    if (!(index >= 0)) return;
    return (time, region) => {
      if (!busy && !signal.aborted && editor.isConnected)
        mentions.addRegion(index, region, time, timeLabel(time));
    };
  }
  return { editor, update, setFinalizationAllowed, regionHandler, videoHandler };
}
