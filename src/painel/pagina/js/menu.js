/** As abas: qual está aberta, a troca entre elas e o ponto de "falta salvar" no menu. */
import { $, signal } from './base.js';

/**
 * As abas, na ordem em que principal.js as importa. Cada uma se apresenta com addTab(nome, {
 *   title, desc   o cabeçalho da página
 *   load          lê os dados e desenha (ao abrir a aba)
 *   refresh       lê de novo com a aba aberta, a cada `every` ciclos de 2 s; sem ele, só o estado do bot
 *   unsaved       quantas alterações ainda não foram salvas (o navegador avisa antes de fechar)
 *   owns, reset   se a opção do .env é desta aba, e como voltar ao valor do .env
 * }).
 */
export const tabs = new Map();
export const addTab = (name, about) => tabs.set(name, about);
export const tabShown = signal(); // a aba foi trocada (ou aberta de novo)

export let tab = 'agora'; // a que está aberta
export let needLogin = false;

export function showTab() {
  const wanted = location.hash.slice(1);
  const before = tab;
  tab = tabs.has(wanted) ? wanted : 'agora';
  if (tab !== before) window.scrollTo(0, 0); // cada aba abre do começo
  for (const t of tabs.keys()) $(`view-${t}`).hidden = needLogin || t !== tab;
  $('view-login').hidden = !needLogin;
  $('app').classList.toggle('locked', needLogin);
  for (const a of document.querySelectorAll('#tabs a')) {
    const on = a.dataset.tab === tab;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const { title, desc, load } = needLogin ? { title: 'Entrar', desc: 'O painel está protegido por senha.' } : tabs.get(tab);
  $('page-title').textContent = title;
  $('crumb').textContent = title;
  $('page-desc').textContent = desc;
  document.title = `${title} · Painel do bot`;
  $('app').classList.remove('nav-open');
  if (needLogin) return;
  load();
  tabShown();
}

window.addEventListener('hashchange', showTab);

/** Mostra a entrada com senha (o painel pede ao abrir, ao sair e quando a sessão vence). */
export function askLogin() { needLogin = true; showTab(); $('login-pass').focus(); }
export function setNeedLogin(value) { needLogin = value; }

// menu no celular: abre por cima da página
$('menu-btn').addEventListener('click', () => $('app').classList.toggle('nav-open'));
$('sb-scrim').addEventListener('click', () => $('app').classList.remove('nav-open'));
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') $('app').classList.remove('nav-open'); });

// um ponto no menu quando a aba tem alterações não salvas
export function markDirty(name, on) {
  const a = document.querySelector(`#tabs a[data-tab="${name}"]`);
  if (a) a.classList.toggle('dirty', !!on);
}

// fechar a página com algo por salvar: o navegador pergunta antes
window.addEventListener('beforeunload', (ev) => {
  if (![...tabs.values()].some((t) => t.unsaved && t.unsaved())) return;
  ev.preventDefault(); ev.returnValue = '';
});
