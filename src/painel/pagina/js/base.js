/**
 * O que todos usam: achar elementos, escapar texto, escrever números e horas, e desenhar sem piscar.
 * Não depende de nenhum outro arquivo.
 */

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Troca o HTML só quando ele muda: as animações e o mouse em cima não reiniciam a cada atualização.
// Os cronômetros (data-since) ficam fora do texto comparado e são preenchidos aqui.
export function setHTML(el, html) {
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
  tickTimers(el);
}

function tickTimers(root = document) {
  const now = serverNow();
  for (const el of root.querySelectorAll('[data-since]')) el.textContent = dur(now - Number(el.dataset.since));
  for (const el of root.querySelectorAll('[data-ago]')) el.textContent = ago(Number(el.dataset.ago));
  for (const el of root.querySelectorAll('[data-left]')) {
    const ms = Number(el.dataset.left) - now;
    el.textContent = ms > 0 ? dur(ms) : 'acabando';
  }
  for (const el of root.querySelectorAll('[data-bar-to]')) {
    const a = Number(el.dataset.barFrom), b = Number(el.dataset.barTo);
    const left = Math.min(1, Math.max(0, (b - now) / Math.max(1, b - a)));
    el.style.width = `${(left * 100).toFixed(1)}%`;
    el.parentElement.classList.toggle('warn', left < 0.2);
  }
}

setInterval(() => tickTimers(), 1000);

/**
 * Um aviso entre arquivos: quem precisa saber se inscreve com `aviso.on(fn)`; quem mudou chama `aviso()`.
 * Assim a base não precisa conhecer as abas.
 */
export function signal() {
  const listeners = [];
  const emit = (...args) => { for (const fn of listeners) fn(...args); };
  emit.on = (fn) => { listeners.push(fn); };
  return emit;
}

// ---------- relógio: o do bot, que pode não bater com o do navegador ----------
let serverOffset = 0; // relógio do bot - relógio do navegador
export const serverNow = () => Date.now() + serverOffset;
/** Acerta o relógio pela hora que veio na resposta do bot. */
export function syncClock(now) { serverOffset = now - Date.now(); }

// ---------- horas e durações ----------
export function dur(ms) {
  if (ms == null || ms < 0) return '—';
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1).replace('.', ',')} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  if (m < 60) return `${m} min ${String(r).padStart(2, '0')} s`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, '0')} min`;
}

export function ago(ts) {
  if (!ts) return '—';
  const s = Math.floor(Math.max(0, serverNow() - ts) / 1000);
  if (s < 60) return `há ${s} s`;
  const min = Math.floor(s / 60), h = Math.floor(min / 60), d = Math.floor(h / 24);
  if (!h) return `há ${min} min`;
  if (!d) return `há ${h} h ${String(min % 60).padStart(2, '0')} min`;
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

export function clock(ts) {
  if (!ts) return '—';
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hm}`;
}

export const timeOf = (ts) => (ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
// estes dois se atualizam sozinhos a cada segundo (tickTimers)
export const since = (ts) => `<span data-since="${Number(ts)}"></span>`;
export const agoSpan = (ts) => (ts ? `<span data-ago="${Number(ts)}"></span>` : '—');

// ---------- números e palavras ----------
export const num = (n) => Number(n || 0).toLocaleString('pt-BR');
export const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
/** Dólares. Uma resposta custa frações de centavo: abaixo de 1, só diz isso. */
export const usd = (n) => (n > 0 && n < 0.01 ? 'menos de US$ 0,01' : `US$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const gb = (bytes) => (bytes / 1073741824).toFixed(1).replace('.', ',');
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export function pctText(p) {
  const n = Math.round(p * 100);
  return p > 0 && n === 0 ? '<1%' : `${n}%`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function median(list) {
  const a = list.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
export const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); // a busca ignora acentos

// ---------- pedaços de HTML ----------
export const icon = (id) => `<svg class="ic" aria-hidden="true"><use href="#i-${id}"/></svg>`;
export const rowsHtml = (pairs) => `<dl class="rows">${pairs.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
