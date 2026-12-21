/**
 * O estado do bot (/api/estado), que a aba Agora mostra inteiro e o menu lateral acompanha em todas:
 * conexões, fila, jogos e a faixa de avisos.
 */
import { $, dur, esc, icon, serverNow, setHTML, signal, since, syncClock } from './base.js';
import { needLogin, tab, tabShown } from './menu.js';
import { hideTip } from './pecas.js';
import { api, online, onlineChanged } from './api.js';

export let lastState = null; // a última resposta de /api/estado
export const stateRead = signal();
export const stateFailed = signal();

export async function loadState() {
  try {
    const st = await api('/api/estado');
    syncClock(st.now);
    lastState = st;
    renderHeader(st);
    stateRead(st);
  } catch (err) { stateFailed(err); }
}

onlineChanged.on(renderConns);
tabShown.on(() => { if (lastState) renderAlertBanner(lastState); });

export const WA = { conectado: 'ok', 'aguardando QR': 'warn', iniciando: 'run', reconectando: 'warn', desconectado: 'err' };

// WhatsApp e Telegram no menu lateral; o clique leva ao bloco "Conexões e bot" (ou ao QR code)
function renderConns() {
  if (!lastState) return;
  const b = lastState.bot;
  const row = (app, name, state, detail) => {
    // sem resposta do bot, a última situação pode já não valer
    const tone = online ? WA[state] || '' : '';
    const text = online ? state : 'sem contato com o bot';
    return `<a class="sb-conn ${tone}" href="#agora" aria-label="${name}: ${esc(text)}"${online && detail ? ` data-tip="${esc(detail)}"` : ''}><span class="conn-ic ${app}">${icon(app)}</span>` +
      `<span>${name}${tone === 'ok' ? '' : `<small>${esc(text)}</small>`}</span><i class="sdot ${tone}"></i></a>`;
  };
  $('sb-status').hidden = false;
  setHTML($('sb-status'), row('whatsapp', 'WhatsApp', b.whatsapp, b.detail) +
    (b.telegram ? row('telegram', 'Telegram', b.telegram.value, b.telegram.detail) : '')); // null = desligado
}

$('sb-status').addEventListener('click', (ev) => {
  if (!ev.target.closest('a')) return;
  $('app').classList.remove('nav-open');
  hideTip();
  // depois de o link trocar de aba e a aba ser desenhada
  setTimeout(() => ($('qr-card').hidden ? $('card-wa').closest('.card') : $('qr-card')).scrollIntoView({ block: 'center' }), 80);
});

function renderHeader(st) {
  renderConns();
  const n = st.queue.running.length + st.queue.waiting.length;
  $('nav-agora').hidden = !n;
  $('nav-agora').textContent = n;
  $('sb-meta').textContent = `bot v${st.bot.version} · Node ${String(st.bot.node).replace(/^v/, '')}`;
  $('nav-jogos').hidden = !st.games;
  $('nav-jogos').textContent = st.games || '';
  if (document.activeElement !== $('l-verbose')) $('l-verbose').checked = !!st.verbose;
  renderAlertBanner(st);
}

// avisos: faixa no topo de todas as abas e notificação do navegador (se ligada na aba Avisos)
let alertSeen = null; // ocorrências abertas na última leitura (null = primeira leitura)
export function notifyOn() {
  try { return localStorage.getItem('painel-notificar') === '1'; } catch { return false; }
}

export function browserNotify(title, body, tag) {
  if (!notifyOn() || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, tag }); } catch { /* navegador sem suporte */ }
}

function renderAlertBanner(st) {
  const list = st.alerts || [];
  const box = $('alert-banner');
  box.hidden = !list.length || needLogin || tab === 'avisos';
  setHTML(box, list.map((a) => `<div class="banner" role="alert">${icon('alert')}<div class="banner-main"><b>${esc(a.name)} ${esc(a.state)}</b> há ${since(a.startedAt)}. ${esc(a.impact)}` +
    `${a.detail ? `<div class="muted small">${esc(a.detail)}</div>` : ''}</div><a href="#avisos">ver avisos</a></div>`).join(''));
  $('nav-avisos').hidden = !list.length;
  $('nav-avisos').textContent = list.length || '';
  const now = new Map(list.map((a) => [a.id, a]));
  if (alertSeen) { // só o que abriu ou fechou com o painel aberto
    for (const [id, a] of now) if (!alertSeen.has(id)) browserNotify(`${a.name} ${a.state}`, a.impact, `aviso-${id}`);
    for (const [id, a] of alertSeen) if (!now.has(id)) browserNotify(`${a.name}: voltou ao normal`, `Durou ${dur(serverNow() - a.startedAt)}.`, `aviso-${id}`);
  }
  alertSeen = now;
}
