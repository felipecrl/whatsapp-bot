/** Peças de tela que várias abas usam: aviso, confirmação, dica flutuante, blocos de números e avatares. */
import { $, esc, icon, plural } from './base.js';

export function toast(text, isErr = false, ms = 0) {
  const t = $('toast');
  t.textContent = text; t.className = isErr ? 'err' : ''; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms || (isErr ? 6000 : 2500));
}

// confirmação com a cara do painel (no lugar do confirm() do navegador); devolve true ou false
export function confirmDlg({ title, text = '', ok = 'Confirmar', cancel = 'Cancelar', danger = false }) {
  const d = $('confirm');
  $('cf-title').textContent = title;
  $('cf-text').textContent = text;
  $('cf-ok').textContent = ok;
  $('cf-ok').className = danger ? 'danger-solid' : 'primary';
  $('cf-cancel').textContent = cancel;
  return new Promise((resolve) => {
    d.returnValue = '';
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.showModal();
    $('cf-cancel').focus();
  });
}

// blocos de números do topo das abas: [cor do ponto, rótulo, valor (HTML), linha de baixo]
export function kpiTiles(tiles) {
  return tiles.map(([tone, label, value, sub]) =>
    `<div class="card kpi"><div class="kpi-label"><i class="sdot ${tone}"></i>${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`).join('');
}

// avatar com as iniciais e uma cor tirada do nome (a mesma pessoa ou grupo tem sempre a mesma cor)
export function hueOf(s) { let h = 7; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) % 360; return h; }
function initials(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export const avatar = (name, key, cls = '') => `<span class="avatar ${cls}" style="--h:${hueOf(key || name)}" aria-hidden="true">${esc(initials(name))}</span>`;

// dica flutuante: gráficos e qualquer elemento com data-tip
export function showTip(x, y, fill) {
  const tip = $('tip');
  tip.replaceChildren();
  fill(tip);
  tip.hidden = false;
  const half = tip.offsetWidth / 2 + 8;
  tip.style.left = `${Math.min(window.innerWidth - half, Math.max(half, x))}px`;
  tip.style.top = `${Math.max(tip.offsetHeight + 14, y)}px`;
}

export function hideTip() { $('tip').hidden = true; }
function tipText(el) {
  const r = el.getBoundingClientRect();
  showTip(r.left + r.width / 2, r.top, (tip) => { tip.textContent = el.dataset.tip; });
}

document.addEventListener('pointerover', (ev) => { const el = ev.target.closest && ev.target.closest('[data-tip]'); if (el) tipText(el); });
document.addEventListener('pointerout', (ev) => { if (ev.target.closest && ev.target.closest('[data-tip]')) hideTip(); });
document.addEventListener('focusin', (ev) => { const el = ev.target.closest && ev.target.closest('[data-tip]'); if (el) tipText(el); });
document.addEventListener('focusout', hideTip);
window.addEventListener('scroll', hideTip, { passive: true });

// grupos: o app de cada um, o avatar com o selo dele e quantas pessoas tem
export const appOf = (gr) => (gr.app === 'telegram' ? 'telegram' : 'whatsapp');
export const APP_NAME = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
export const groupAvatar = (gr) => `<span class="grp-av">${avatar(gr.name, gr.id, 'sq')}<span class="grp-app ${appOf(gr)}" title="${APP_NAME[appOf(gr)]}">${icon(appOf(gr))}</span></span>`;
export const membersText = (gr) => (gr.members ? plural(gr.members, 'membro', 'membros') : '');
