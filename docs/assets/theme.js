// Light and dark theme for the BioNuclei workspace pages (Studio, Lab, analysis).
// Follows the computer's setting until the user picks one with the button, then remembers it
// in this browser only. Loaded in <head> so the page never flashes the wrong theme.
(function () {
  var KEY = 'bionuclei-theme';
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function system() { return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
  function apply(theme) { document.documentElement.setAttribute('data-theme', theme); }
  var choice = stored();
  apply(choice === 'dark' || choice === 'light' ? choice : system());

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (!stored()) { apply(system()); sync(); } });
  }

  var button;
  function sync() {
    if (!button) return;
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    button.setAttribute('aria-pressed', String(dark));
    button.textContent = dark ? 'Light theme' : 'Dark theme';
    button.title = dark ? 'Switch to the light theme' : 'Switch to the dark theme';
  }
  document.addEventListener('DOMContentLoaded', function () {
    var end = document.querySelector('.ws-bar-end');
    if (!end) return;
    button = document.createElement('button');
    button.type = 'button';
    button.id = 'themeToggle';
    button.className = 'ws-btn ghost small';
    button.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      apply(next);
      try { localStorage.setItem(KEY, next); } catch (e) { /* private mode: the choice lasts for this page only */ }
      sync();
    });
    end.insertBefore(button, end.firstChild);
    sync();
  });
})();
