// O tema escolhido no painel, antes de a página ser desenhada (por isso não é um módulo, que carrega depois).
try {
  const t = localStorage.getItem('painel-tema');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch { /* sem localStorage */ }
