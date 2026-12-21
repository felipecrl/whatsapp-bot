/** O tema: do sistema, claro ou escuro (fica salvo neste navegador). Ver também tema-inicial.js. */

function applyTheme(choice) {
  const t = choice === 'light' || choice === 'dark' ? choice : 'system';
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  for (const b of document.querySelectorAll('[data-theme-set]')) b.setAttribute('aria-pressed', String(b.dataset.themeSet === t));
  try { localStorage.setItem('painel-tema', t); } catch { /* sem localStorage */ }
}

for (const b of document.querySelectorAll('[data-theme-set]')) b.addEventListener('click', () => applyTheme(b.dataset.themeSet));
applyTheme(document.documentElement.dataset.theme || 'system');
