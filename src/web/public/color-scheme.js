/*
 * The color scheme, color theme and layout density before the first paint, from what the last
 * visit chose (startup/theme.ts and startup/density.ts keep them in localStorage; the saved
 * settings replace them once they load). Without it, a dark-scheme page would flash light while
 * loading.
 */
(function () {
  var preference = 'light';
  try {
    preference = localStorage.getItem('jp-color-scheme') || 'light';
  } catch (_) {
    /* storage refused: light until the setting loads */
  }
  // Color themes and the scheme each is built on (COLOR_THEMES in startup/theme.ts).
  var themes = { 'print-farm': 'dark', blueprint: 'dark', 'neon-night': 'dark', workshop: 'light', nordic: 'light', forest: 'light' };
  var theme = Object.prototype.hasOwnProperty.call(themes, preference) ? preference : null;
  var dark = theme
    ? themes[theme] === 'dark'
    : preference === 'dark' || (preference === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-color-scheme', dark ? 'dark' : 'light');
  if (theme) document.documentElement.setAttribute('data-color-theme', theme);
  // Compact density too (startup/density.ts), so the page does not jump when the setting loads.
  try {
    if (localStorage.getItem('jp-density') === 'compact') document.documentElement.setAttribute('data-density', 'compact');
  } catch (_) {
    /* storage refused: comfortable until the setting loads */
  }
})();
