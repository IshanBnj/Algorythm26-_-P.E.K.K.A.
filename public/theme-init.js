/* Runs in <head>, before <body> renders: prevents a flash of the wrong theme.
   Also exposes window.FFTheme so app.js (Settings, toggle buttons) uses the same logic. */
(function () {
  var STORAGE_KEY = 'ff-theme';            // values: 'light' | 'dark' | 'system'
  var DEFAULT_PREF = 'dark';               // change to 'system' to follow the OS by default
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  // Lets the CSS (.js-enabled .reveal) apply immediately, with no flash of hidden/visible content.
  root.classList.add('js-enabled');

  function getPref() {
    var stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (e) { /* private mode */ }
    return (stored === 'light' || stored === 'dark' || stored === 'system') ? stored : DEFAULT_PREF;
  }

  function resolve(pref) {
    if (pref === 'system') return (mq && mq.matches) ? 'light' : 'dark';
    return pref;
  }

  function apply(pref) {
    var resolved = resolve(pref);
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;

    // Keep the browser UI colour in step with the chosen theme, not just the OS setting.
    var color = resolved === 'dark' ? '#0B0F14' : '#F4F6FB';
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', color);
    return resolved;
  }

  function set(pref) {
    if (pref !== 'light' && pref !== 'dark' && pref !== 'system') pref = DEFAULT_PREF;
    try { localStorage.setItem(STORAGE_KEY, pref); } catch (e) { /* ignore */ }
    return apply(pref);
  }

  function toggle() {                       // for the ◐ buttons
    return set(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  }

  // If the user picked "System", follow OS changes live.
  if (mq) {
    var onChange = function () { if (getPref() === 'system') apply('system'); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);   // older Safari
  }

  apply(getPref());
  window.FFTheme = { get: getPref, set: set, toggle: toggle, resolve: resolve };
})();