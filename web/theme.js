// The theme, set before the first paint: a classic script in <head>, so a dark system never sees a white page while the
// modules of the page load. web/lib/state.js picks the same one afterwards (a saved choice, else the system's).
try {
  const saved = localStorage.getItem('atalaya-theme');
  document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
} catch {
  // Storage refused (a private window): the system's choice.
  document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
