// Only nodes created here carry an identity. Plain text (even an exact label)
// and copied markup can never acquire a reference by matching an ordinal.
export function bindMentions(input, menu, getItems, signal) {
  const chips = new WeakMap();
  const options = { signal };
  let composing = false;
  let target;
  let matches = [];
  let active = 0;
  menu.hidden = true;
  menu.setAttribute('role', 'listbox');

  function thumbnail(node, item) {
    if (!item.thumb) return;
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = item.thumb;
    node.append(img);
  }

  function paint(chip, item) {
    chip.classList.toggle('missing', !item);
    chip.title = item ? item.name : '素材已移除，点击重新指定';
    const label = item?.label ?? chip.textContent;
    chip.replaceChildren();
    if (item) thumbnail(chip, item);
    chip.append(label);
  }

  function read() {
    const items = new Map(getItems().map((item) => [item.id, item]));
    const references = [];
    let note = '';
    let missing = false;
    function visit(node) {
      if (chips.has(node)) {
        const item = items.get(chips.get(node));
        if (!item) {
          missing = true;
          return;
        }
        const { source, index, label } = item;
        const start = note.length;
        note += label;
        references.push({ start, end: note.length, source, index });
      } else if (node.nodeType === Node.TEXT_NODE) note += node.data;
      else if (node.nodeName === 'BR') {
        // Browsers leave a placeholder break at the end of an empty line.
        if (node.nextSibling) note += '\n';
      } else node.childNodes.forEach(visit);
    }
    visit(input);
    return { note, references, missing };
  }

  function close() {
    target = undefined;
    menu.hidden = true;
    matches = [];
    menu.replaceChildren();
  }

  function highlight(index) {
    active = (index + matches.length) % matches.length;
    Array.from(menu.children).forEach((button, i) =>
      button.setAttribute('aria-selected', i === active),
    );
    menu.children[active].scrollIntoView({ block: 'nearest' });
  }

  function show(next) {
    target = next;
    const query = next.query?.toLowerCase() || '';
    matches = getItems().filter(({ label, name }) =>
      `${label} ${name}`.toLowerCase().includes(query),
    );
    menu.replaceChildren();
    for (const item of matches) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.setAttribute('role', 'option');
      thumbnail(button, item);
      const label = document.createElement('strong');
      label.textContent = item.label;
      const name = document.createElement('span');
      name.textContent = item.name;
      button.append(label, name);
      menu.append(button);
    }
    menu.hidden = false;
    if (matches.length) highlight(0);
    else menu.textContent = query ? '没有匹配的素材' : '暂无可引用的素材';
  }

  function selection() {
    const sel = window.getSelection();
    if (sel.rangeCount && input.contains(sel.anchorNode) && input.contains(sel.focusNode))
      return sel.getRangeAt(0).cloneRange();
  }

  function caret() {
    const current = selection();
    if (current) return current;
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    return range;
  }

  function changed() {
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // A trailing newline needs an editable empty line in Chromium, including
  // when insertNode left an empty text sibling after splitting text.
  function ensureLastLine() {
    if (input.lastChild?.nodeName !== 'BR' && input.textContent.endsWith('\n'))
      input.append(document.createElement('br'));
  }

  function select(range) {
    input.focus();
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function insert(range, node) {
    range.deleteContents();
    range.insertNode(node);
    if (node.textContent.endsWith('\n')) ensureLastLine();
    range.setStartAfter(node);
    range.collapse(true);
    select(range);
    changed();
  }

  function choose(item) {
    if (!item || !target) return;
    const { repair, range } = target;
    close();
    if (repair) {
      const old = chips.get(repair);
      for (const chip of input.querySelectorAll('.mention-chip')) {
        if (chips.get(chip) === old) {
          chips.set(chip, item.id);
          paint(chip, item);
        }
      }
      input.focus();
      changed();
    } else {
      const chip = document.createElement('span');
      chip.className = 'mention-chip';
      chip.contentEditable = 'false';
      chips.set(chip, item.id);
      paint(chip, item);
      insert(range, chip);
    }
  }

  // A paste or Range insertion can split the trigger and query across text nodes.
  // Walk back only as far as the previous chip, whitespace or @.
  function suggest() {
    if (composing) return;
    const start = target?.start;
    close();
    const range = selection();
    if (!range?.collapsed) return;
    // The toolbar opens without writing a literal @ into the draft. Keep the
    // live start boundary while the user types a search (including via IME).
    if (start && start.compareBoundaryPoints(Range.START_TO_START, range) <= 0) {
      range.setStart(start.startContainer, start.startOffset);
      const query = range.toString();
      if (!/[\s@]/.test(query)) {
        show({ start, range, query });
        return;
      }
      range.collapse(false);
    }
    let node = range.startContainer;
    let offset = range.startOffset;
    if (node === input) {
      node = input.childNodes[offset - 1];
      offset = node?.length;
    }
    let query = '';
    while (node?.nodeType === Node.TEXT_NODE) {
      const prefix = node.data.slice(0, offset);
      const at = prefix.lastIndexOf('@');
      query = prefix.slice(at + 1) + query;
      if (/\s/.test(query)) return;
      if (at >= 0) {
        range.setStart(node, at);
        show({ range, query });
        return;
      }
      node = node.previousSibling;
      offset = node?.length;
    }
  }

  function open() {
    if (signal.aborted || composing) return;
    if (target?.range) return;
    const range = caret();
    select(range.cloneRange());
    const start = range.cloneRange();
    start.collapse(true);
    show({ range, start });
  }

  function refresh() {
    const items = new Map(getItems().map((item) => [item.id, item]));
    for (const chip of input.querySelectorAll('.mention-chip')) {
      if (chips.has(chip)) paint(chip, items.get(chips.get(chip)));
    }
    if (target?.repair && !target.repair.classList.contains('missing')) close();
    if (target && !composing) show(target);
  }

  function setText(text) {
    close();
    input.textContent = text;
    ensureLastLine();
  }

  input.addEventListener(
    'compositionstart',
    () => {
      composing = true;
      menu.hidden = true;
    },
    options,
  );
  input.addEventListener(
    'compositionend',
    () => {
      composing = false;
      suggest();
    },
    options,
  );
  input.addEventListener('input', suggest, options);
  input.addEventListener(
    'keydown',
    (event) => {
      if (!target || composing || event.isComposing || event.keyCode === 229) return;
      const { key } = event;
      if (key === 'Escape') close();
      else if (matches.length && ['ArrowDown', 'ArrowUp'].includes(key))
        highlight(active + (key === 'ArrowDown' ? 1 : -1));
      else if (matches.length && (key === 'Enter' || key === 'Tab')) choose(matches[active]);
      else {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(key)) close();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    options,
  );
  input.addEventListener(
    'beforeinput',
    (event) => {
      if (composing || event.isComposing) return;
      if (['insertParagraph', 'insertLineBreak'].includes(event.inputType)) {
        event.preventDefault();
        insert(caret(), document.createTextNode('\n'));
      } else if (
        /^format|^insert(FromDrop|FromPaste|OrderedList|UnorderedList|Link)/.test(event.inputType)
      ) {
        event.preventDefault();
      }
    },
    options,
  );
  input.addEventListener(
    'paste',
    (event) => {
      const data = event.clipboardData;
      if (!data || data.files.length || data.types.includes('Files')) return;
      event.preventDefault();
      const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
      if (text) insert(caret(), document.createTextNode(text));
    },
    options,
  );
  input.addEventListener(
    'drop',
    (event) => {
      if (!event.dataTransfer?.files.length) event.preventDefault();
    },
    options,
  );
  input.addEventListener(
    'click',
    (event) => {
      const repair = event.target.closest('.mention-chip.missing');
      if (repair && chips.has(repair)) {
        input.focus();
        show({ repair });
      } else close();
    },
    options,
  );
  input.addEventListener('blur', close, options);
  menu.addEventListener('mousedown', (event) => event.preventDefault(), options);
  menu.addEventListener(
    'click',
    (event) => {
      const button = event.target.closest('button');
      if (button) choose(matches[Array.from(menu.children).indexOf(button)]);
    },
    options,
  );
  signal.addEventListener('abort', close, { once: true });
  return { read, setText, refresh, open };
}
