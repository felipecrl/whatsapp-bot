/**
 * O começo de tudo: carrega as abas, abre a certa e mantém a tela em dia.
 * Aba nova: um arquivo em abas/ que chama addTab, uma <section> e um link no index.html, e o import aqui.
 */
import { $ } from './base.js';
import { needLogin, setNeedLogin, showTab, tab, tabs } from './menu.js';
import { api } from './api.js';
import { loadState } from './estado.js';
import './tema.js';
import './login.js';
import './abas/agora.js';
import './abas/historico.js';
import './abas/estatisticas.js';
import './abas/galeria.js';
import './abas/logs.js';
import './abas/grupos.js';
import './abas/comandos.js';
import './abas/cotas.js';
import './abas/jogos.js';
import './abas/modelos.js';
import './abas/prompts.js';
import './abas/conectores.js';
import './abas/avisos.js';

let tickCount = 0;
/** A cada 2 s: a aba aberta no ritmo dela; o menu lateral (conexões, fila e avisos) em todas. */
async function tick() {
  if (document.hidden || needLogin) return;
  tickCount += 1;
  const { every, refresh } = tabs.get(tab);
  const due = every && tickCount % every === 0;
  if (due && refresh) await refresh();
  if (tickCount % 5 === 0 || (due && (every > 1 || !refresh))) loadState();
}

setInterval(tick, 2000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

(async function start() {
  try {
    const s = await api('/api/sessao');
    $('logout').hidden = !s.passwordRequired;
    setNeedLogin(s.passwordRequired && !s.loggedIn);
  } catch { /* sem conexão: o selo do topo avisa */ }
  showTab();
  if (!needLogin) loadState();
})();
