// Apply imported choices before the document body and the module bundle.
try {
  for (const [key, value] of Object.entries(window.fanController?.preferences ?? {})) {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
  }
  for (const [key, value] of Object.entries(window.fanController?.qaOverrides ?? {})) {
    localStorage.setItem(key, value);
  }
  const saved = localStorage.getItem('cinna-fancon-theme');
  const mode = saved === 'light' || saved === 'dark'
    ? saved
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
} catch {
  document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark' : 'light';
}
