/** Aba Logs: o terminal do bot, ao vivo. */
import { $, esc, icon, num, serverNow, setHTML, timeOf } from '../base.js';
import { addTab } from '../menu.js';
import { toast } from '../pecas.js';
import { api } from '../api.js';
import { loadState } from '../estado.js';

addTab('logs', { title: 'Logs', desc: 'O terminal do bot, ao vivo.', load: loadLogs, refresh: loadLogs, every: 1 });

let logSeq = 0, logLines = [], logPaused = false, logLevel = '';
const LOG_LEVELS = [['', 'Tudo'], ['warn', 'Avisos e erros', 'warn'], ['error', 'Só erros', 'err']];
const logMatch = (l, lvl) => !lvl || l.level === 'error' || (lvl === 'warn' && l.level === 'warn');
async function loadLogs() {
  if (logPaused) return;
  try {
    const data = await api(`/api/logs?desde=${logSeq}`);
    if (data.last < logSeq) { logSeq = 0; logLines = []; return loadLogs(); } // o bot reiniciou: recomeça
    logSeq = data.last;
    if (data.lines.length) {
      logLines = logLines.concat(data.lines).slice(-2000);
      renderLogs();
    } else if (!$('logs').childElementCount) renderLogs();
    else renderVolume();
  } catch (err) { $('logs').innerHTML = `<div class="none" style="color:var(--err)">${esc(err.message)}</div>`; }
}

function renderLogs() {
  const q = $('l-search').value.trim().toLowerCase();
  const box = $('logs');
  const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  setHTML($('l-level'), LOG_LEVELS.map(([v, label, tone]) =>
    `<button type="button" data-level="${v}" aria-pressed="${v === logLevel}">${tone ? `<i class="sdot ${tone}"></i>` : ''}${label}<span class="n">${num(logLines.filter((l) => logMatch(l, v)).length)}</span></button>`).join(''));
  const lines = logLines.filter((l) => logMatch(l, logLevel) && (!q || l.text.toLowerCase().includes(q)));
  box.innerHTML = lines.length
    ? lines.map((l) => `<div class="${l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : ''}"><span class="t">${timeOf(l.t)}</span><span>${esc(l.text)}</span></div>`).join('')
    : `<div class="none">${logLines.length ? 'Nenhuma linha com esse filtro.' : 'Nada por aqui ainda.'}</div>`;
  if ($('l-follow').checked || atEnd) box.scrollTop = box.scrollHeight;
  $('l-foot').textContent = `${num(lines.length)} de ${num(logLines.length)} linhas · guarda as últimas 2000 desde que o bot ligou`;
  renderVolume();
}

// linhas por minuto nos últimos 30 min, empilhadas por nível
function renderVolume() {
  const span = 60000, n = 30, start = serverNow() - n * span;
  const buckets = Array.from({ length: n }, () => [0, 0, 0]);
  for (const l of logLines) {
    if (l.t < start) continue;
    buckets[Math.min(n - 1, Math.floor((l.t - start) / span))][l.level === 'error' ? 2 : l.level === 'warn' ? 1 : 0] += 1;
  }
  const max = Math.max(1, ...buckets.map((b) => b[0] + b[1] + b[2]));
  const total = buckets.reduce((a, b) => a + b[0] + b[1] + b[2], 0);
  setHTML($('l-volume'), buckets.map((b, i) => {
    const at = new Date(start + i * span).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const sum = b[0] + b[1] + b[2];
    const tip = `${at} · ${sum} ${sum === 1 ? 'linha' : 'linhas'}${b[1] ? ` · ${b[1]} ${b[1] === 1 ? 'aviso' : 'avisos'}` : ''}${b[2] ? ` · ${b[2]} ${b[2] === 1 ? 'erro' : 'erros'}` : ''}`;
    const segs = [['i', b[0]], ['w', b[1]], ['e', b[2]]].filter(([, v]) => v)
      .map(([c, v]) => `<span class="${c}" style="height:${((v / max) * 100).toFixed(1)}%"></span>`).join('');
    return `<div class="vol-col" data-tip="${esc(tip)}">${segs}</div>`;
  }).join(''));
  $('l-volume').setAttribute('aria-label', `${total} linhas de log nos últimos 30 minutos`);
}

$('l-level').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-level]'); if (!b) return;
  logLevel = b.dataset.level; renderLogs();
});

$('l-search').addEventListener('input', renderLogs);
$('l-verbose').addEventListener('change', async (ev) => {
  const on = ev.target.checked;
  try {
    await api('/api/config', { changes: { VERBOSE: String(on) } });
    toast(on ? 'Logs detalhados ligados.' : 'Logs detalhados desligados.');
    loadState();
  } catch (err) { ev.target.checked = !on; toast(`Não salvei: ${err.message}`, true); }
});

$('l-pause').addEventListener('click', () => {
  logPaused = !logPaused;
  $('l-pause').innerHTML = `${icon(logPaused ? 'play' : 'pause')}<span>${logPaused ? 'Continuar' : 'Pausar'}</span>`;
  $('l-live').classList.toggle('paused', logPaused);
  $('l-live').lastElementChild.textContent = logPaused ? 'pausado' : 'ao vivo';
  if (!logPaused) loadLogs();
});
