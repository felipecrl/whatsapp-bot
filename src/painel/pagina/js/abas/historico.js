/** Aba Histórico: os últimos pedidos. */
import { $, clock, dur, esc, median, num, pctText, setHTML, syncClock } from '../base.js';
import { addTab } from '../menu.js';
import { kpiTiles } from '../pecas.js';
import { api } from '../api.js';
import { gpuMs, recordsTable, waitMs } from '../pedidos.js';

addTab('historico', {
  title: 'Histórico', desc: 'Os últimos 300 pedidos, com a espera na fila, o uso da GPU e a velocidade da IA.',
  load: loadHistory, refresh: loadHistory, every: 3,
});

let historyRecords = [];
let hState = '';
const H_STATES = [['', 'Todos'], ['running', 'Em andamento', 'run'], ['ok', 'Concluídos', 'ok'], ['failed', 'Falharam', 'err'], ['refused', 'Recusados', 'warn']];
const stateMatch = (r, st) => !st || (st === 'failed' ? ['failed', 'interrupted'].includes(r.state) : r.state === st);
async function loadHistory() {
  try {
    const data = await api('/api/historico?limite=300');
    syncClock(data.now);
    historyRecords = data.records;
    renderHistory();
  } catch (err) { $('history').innerHTML = `<div class="notice err" style="margin:14px 18px">${esc(err.message)}</div>`; }
}

function renderHistory() {
  const q = $('h-search').value.trim().toLowerCase();
  const sys = $('h-system').checked;
  const base = historyRecords.filter((r) => (sys || !r.system) && (!q || `${r.command} ${r.args} ${r.user} ${r.chat} ${r.note}`.toLowerCase().includes(q)));
  const list = base.filter((r) => stateMatch(r, hState));
  setHTML($('h-state'), H_STATES.map(([v, label, tone]) =>
    `<button type="button" data-state="${v}" aria-pressed="${v === hState}">${tone ? `<i class="sdot ${tone}"></i>` : ''}${label}<span class="n">${num(base.filter((r) => stateMatch(r, v)).length)}</span></button>`).join(''));
  setHTML($('history'), recordsTable(list, true));
  $('h-foot').textContent = `${num(list.length)} de ${num(historyRecords.length)} pedidos · guarda os últimos 300, também depois de reiniciar o bot`;
  renderHistoryKpis();
}

function renderHistoryKpis() {
  const recs = historyRecords.filter((r) => !r.system);
  const ok = recs.filter((r) => r.state === 'ok').length;
  const bad = recs.filter((r) => r.state === 'failed' || r.state === 'interrupted').length;
  const rate = ok + bad ? ok / (ok + bad) : null;
  const waits = recs.map(waitMs).filter((x) => x != null);
  const gpus = recs.map(gpuMs).filter((x) => x != null);
  const tps = recs.map((r) => r.ai && r.ai.tps).filter(Boolean);
  const first = recs.length ? Math.min(...recs.map((r) => r.createdAt)) : null;
  setHTML($('h-kpis'), kpiTiles([
    ['', 'Pedidos', num(recs.length), first ? `desde ${clock(first)}` : 'nenhum ainda'],
    [rate == null ? '' : rate >= 0.9 ? 'ok' : rate >= 0.7 ? 'warn' : 'err', 'Deram certo', rate == null ? '—' : pctText(rate), `${num(ok)} concluídos · ${num(bad)} falharam`],
    ['', 'Espera na fila', waits.length ? dur(median(waits)) : '—', waits.length ? `mediana · máx. ${dur(Math.max(...waits))}` : 'ninguém esperou a GPU'],
    ['run', 'Tempo na GPU', gpus.length ? dur(median(gpus)) : '—', gpus.length ? `mediana · ${dur(gpus.reduce((a, b) => a + b, 0))} no total` : 'nada usou a GPU'],
    ['', 'Velocidade da IA', tps.length ? `${num(Math.round(median(tps)))}<small>tok/s</small>` : '—', tps.length ? `mediana de ${num(tps.length)} respostas` : 'nenhuma resposta ainda'],
  ]));
}

$('h-state').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-state]'); if (!b) return;
  hState = b.dataset.state; renderHistory();
});

['h-search', 'h-system'].forEach((id) => $(id).addEventListener('input', renderHistory));
