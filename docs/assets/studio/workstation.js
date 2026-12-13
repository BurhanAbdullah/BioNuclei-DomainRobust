// Workstation shell for Image Studio: the top bar (image name, undo, redo, export), the
// bottom status bar, the tool rail that follows the tool in view, and keyboard shortcuts.
// It only mirrors and forwards to the existing controls, so every tool keeps one source of truth.

export function mountWorkstation(studio, doc = document) {
  const $ = id => doc.getElementById(id);
  const forward = (bar, target) => {
    const b = $(bar), t = $(target); if (!b || !t) return;
    b.addEventListener('click', () => { if (!t.disabled) t.click(); });
    const sync = () => { b.disabled = t.disabled; };
    new MutationObserver(sync).observe(t, { attributes: true, attributeFilter: ['disabled'] }); sync();
  };
  forward('barUndo', 'undoBtn');
  forward('barRedo', 'redoBtn');

  // Current image in the top bar.
  studio.onChange(s => {
    doc.body.classList.toggle('has-image', !!s);
    const name = $('barImage'); if (!name) return;
    if (!s) { name.textContent = 'No image open'; name.removeAttribute('title'); return; }
    const dims = [`${s.width} × ${s.height}`, s.sizeC > 1 ? `${s.sizeC} channels` : null, s.sizeZ > 1 ? `${s.sizeZ} Z` : null, s.sizeT > 1 ? `${s.sizeT} time points` : null, s.dtype].filter(Boolean).join(' · ');
    name.textContent = `${s.source?.name || 'Image'} · ${dims}`;
    name.title = name.textContent;
  });

  // Status bar: "Ready" when there is no message, history length always.
  const msg = $('studioMsg'), idle = $('statusIdle');
  if (msg && idle) { const sync = () => { idle.hidden = !msg.hidden; }; new MutationObserver(sync).observe(msg, { attributes: true, attributeFilter: ['hidden'] }); sync(); }
  const list = $('historyList'), hist = $('barHistory');
  if (list && hist) {
    const sync = () => { const n = list.querySelectorAll('li:not(.ws-muted)').length; hist.textContent = n ? `History: ${n} operation${n === 1 ? '' : 's'}` : 'History: original image'; };
    new MutationObserver(sync).observe(list, { childList: true, subtree: true }); sync();
  }

  // Tool rail: highlight the tool in view, and briefly mark a tool reached from the rail.
  const links = [...doc.querySelectorAll('#studioSteps a[href^="#"]')];
  const byTarget = new Map(links.map(a => [a.getAttribute('href').slice(1), a.closest('li')]));
  const setCurrent = id => byTarget.forEach((li, key) => li.classList.toggle('is-current', key === id));
  // The current tool is the last one whose heading has passed under the top bar. After a click
  // on the rail, scrolling stays with the clicked tool for a moment.
  let pinnedUntil = 0;
  const pickCurrent = () => {
    if (Date.now() < pinnedUntil) return;
    let best = null, bestTop = -Infinity, first = null, firstTop = Infinity;
    byTarget.forEach((_, id) => {
      const el = $(id); if (!el || el.closest('[hidden]') || getComputedStyle(el).position === 'sticky') return;
      const r = el.getBoundingClientRect(); if (r.bottom < 70 || r.top > innerHeight) return;
      if (r.top <= innerHeight * 0.4 && r.top > bestTop) { bestTop = r.top; best = id; }
      if (r.top < firstTop) { firstTop = r.top; first = id; }
    });
    if (best || first) setCurrent(best || first);
  };
  studio.onChange(() => requestAnimationFrame(pickCurrent)); pickCurrent();
  let ticking = false;
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; pickCurrent(); }); } }, { passive: true });
  links.forEach(a => a.addEventListener('click', ev => {
    const id = a.getAttribute('href').slice(1), el = $(id);
    if (!el || el.closest('[hidden]')) { ev.preventDefault(); studio.message('Open an image first. The tools appear once an image is open.', 'warn'); return; }
    setCurrent(id); pinnedUntil = Date.now() + 900;
    el.classList.remove('st-flash'); void el.offsetWidth; el.classList.add('st-flash');
    const focusable = el.querySelector('h1, h2'); if (focusable) { focusable.tabIndex = -1; setTimeout(() => focusable.focus({ preventScroll: true }), 0); }
  }));

  // Keyboard: Ctrl or Cmd + Z to undo, with Shift to redo, outside text fields.
  doc.addEventListener('keydown', ev => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z' || ev.altKey) return;
    const t = ev.target; if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    const btn = $(ev.shiftKey ? 'redoBtn' : 'undoBtn'); if (!btn || btn.disabled) return;
    ev.preventDefault(); btn.click();
  });
}
