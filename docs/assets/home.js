// Homepage specimen viewer: drag across the BBBC039 field to compare expert outlines (left)
// with BioNuclei outlines (right), or show the stained signal alone. The range input is the
// accessible control. Pointer dragging on the image moves the same input.
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var view = document.querySelector('[data-specimen]');
  var range = document.querySelector('[data-specimen-range]');
  var rawBtn = document.querySelector('[data-specimen-raw]');
  if (!view || !range) return;
  var raw = view.querySelector('.specimen-raw');

  function set(v) {
    v = Math.max(0, Math.min(100, Math.round(v)));
    range.value = v;
    view.style.setProperty('--split', v + '%');
    range.setAttribute('aria-valuetext', 'Divider at ' + v + ' percent. Expert outlines to the left, BioNuclei outlines to the right.');
  }
  range.addEventListener('input', function () { set(+range.value); });

  var dragging = false;
  function fromPointer(ev) { var r = view.getBoundingClientRect(); set((ev.clientX - r.left) / r.width * 100); }
  view.addEventListener('pointerdown', function (ev) { dragging = true; view.setPointerCapture(ev.pointerId); fromPointer(ev); });
  view.addEventListener('pointermove', function (ev) { if (dragging) fromPointer(ev); });
  view.addEventListener('pointerup', function () { dragging = false; });
  view.addEventListener('pointercancel', function () { dragging = false; });

  if (rawBtn && raw) rawBtn.addEventListener('click', function () {
    var on = rawBtn.getAttribute('aria-pressed') !== 'true';
    rawBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    raw.hidden = !on;
    view.classList.toggle('is-raw', on);
    range.disabled = on;
  });
  set(+range.value);
});
