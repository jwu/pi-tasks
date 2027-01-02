// Also embedded in standalone pages and sandbox frames. Keep this self-contained.
export function trackFocus(doc: Document) {
  const root = doc.documentElement;
  const quiet = () => root.setAttribute('data-quiet-focus', '');
  // Capture before a menu consumes Escape. Dialog focus restoration can happen
  // asynchronously after its exit animation, so do not use a timeout.
  doc.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') quiet();
      else if (event.key === 'Tab' || event.key.startsWith('Arrow'))
        root.removeAttribute('data-quiet-focus');
    },
    true,
  );
  doc.addEventListener('pointerdown', quiet, true);
  doc.addEventListener(
    'cancel',
    (event) => {
      if ((event.target as Element)?.tagName === 'DIALOG') quiet();
    },
    true,
  );
}
