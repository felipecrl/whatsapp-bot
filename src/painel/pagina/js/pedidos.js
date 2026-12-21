/** Os pedidos feitos ao bot: a situação, os tempos, a tabela e a gaveta com os detalhes de um deles. */
import { $, ago, cap, clamp, clock, dur, esc, plural, serverNow, timeOf, usd } from './base.js';
import { toast } from './pecas.js';
import { api } from './api.js';

// situações dos pedidos
const STATE = {
  ok: ['ok', 'concluído'], failed: ['err', 'falhou'], refused: ['warn', 'recusado'],
  interrupted: ['err', 'interrompido'], running: ['run', 'em andamento'],
};

function statePill(rec) {
  let [cls, label] = STATE[rec.state] || ['', rec.state];
  if (rec.state === 'running') {
    if (rec.gpu && !rec.gpu.startedAt) label = 'na fila';
    else if (rec.gpu && !rec.gpu.endedAt) label = 'na GPU';
  }
  return `<span class="pill ${cls}">${esc(label)}</span>`;
}

function totalMs(rec) { return (rec.endedAt || serverNow()) - rec.createdAt; }
export function gpuMs(rec) { return rec.gpu && rec.gpu.startedAt ? (rec.gpu.endedAt || serverNow()) - rec.gpu.startedAt : null; }
export function waitMs(rec) { return rec.gpu ? (rec.gpu.startedAt || serverNow()) - rec.gpu.queuedAt : null; }
export function aiText(ai) {
  if (!ai) return '';
  const parts = [];
  if (ai.tokens) parts.push(`${ai.tokens} tokens`);
  if (ai.tps) parts.push(`${String(ai.tps).replace('.', ',')} tok/s`);
  if (ai.coldLoad) parts.push('carregou o modelo');
  if (ai.searches) parts.push(plural(ai.searches, 'busca', 'buscas'));
  if (ai.cost) parts.push(usd(ai.cost));
  return parts.join(' · ');
}

// mini linha do tempo de um pedido: a espera na fila e o uso da GPU dentro do tempo total
function spanStyle(rec, a, b) {
  const total = Math.max(1, totalMs(rec));
  const left = clamp(((a - rec.createdAt) / total) * 100, 0, 100);
  return `left:${left.toFixed(1)}%;width:${clamp(((b - a) / total) * 100, 0, 100 - left).toFixed(1)}%`;
}

function timingCell(r) {
  const end = r.endedAt || serverNow();
  const wait = waitMs(r), gpu = gpuMs(r);
  const parts = [];
  if (r.gpu) parts.push(`<span class="q" style="${spanStyle(r, r.gpu.queuedAt, r.gpu.startedAt || end)}"></span>`);
  if (r.gpu && r.gpu.startedAt) parts.push(`<span class="g" style="${spanStyle(r, r.gpu.startedAt, r.gpu.endedAt || end)}"></span>`);
  const tip = [wait != null ? `fila ${dur(wait)}` : '', gpu != null ? `GPU ${dur(gpu)}` : '', `total ${dur(totalMs(r))}`].filter(Boolean).join(' · ');
  return `<div class="timing" data-tip="${esc(tip)}"><span class="tbar">${parts.join('')}</span><span>${dur(totalMs(r))}</span></div>`;
}

function dayLabel(ts) {
  const d = new Date(ts), today = new Date(serverNow());
  if (d.toDateString() === today.toDateString()) return 'Hoje';
  const y = new Date(today); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return cap(d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
}

export function recordsTable(records, full) {
  if (!records.length) return `<div class="empty">${full ? 'Nenhum pedido com esse filtro.' : 'Nenhum pedido ainda.'}</div>`;
  const row = (r) => `<tr class="click ${r.system ? 'system' : ''}" data-id="${r.id}">` +
    `<td class="small muted nowrap">${full ? timeOf(r.createdAt) : clock(r.createdAt)}</td>` +
    `<td class="cmdcell"><span class="cmd">${esc(r.command)}</span>${r.args ? `<div class="args small">${esc(r.args)}</div>` : ''}</td>` +
    `<td class="who">${esc(r.user || (r.system ? 'bot' : '—'))}${full ? `<div class="muted small">${esc(r.chat)}</div>` : ''}</td>` +
    (full ? `<td>${timingCell(r)}</td><td class="small muted">${esc(aiText(r.ai)) || '—'}</td>` : `<td class="small muted">${esc(r.chat)}</td><td class="small nowrap">${dur(totalMs(r))}</td>`) +
    `<td>${statePill(r)}${r.note && r.state !== 'ok' ? `<div class="small muted" style="max-width:260px">${esc(r.note)}</div>` : ''}</td></tr>`;
  let body = '';
  if (full) {
    // separados por dia, com quantos pedidos teve em cada um
    const days = [];
    for (const r of records) {
      const label = dayLabel(r.createdAt);
      if (!days.length || days[days.length - 1].label !== label) days.push({ label, list: [] });
      days[days.length - 1].list.push(r);
    }
    body = days.map((d) => `<tr class="day"><td colspan="6">${esc(d.label)}<span>${d.list.length} ${d.list.length === 1 ? 'pedido' : 'pedidos'}</span></td></tr>` + d.list.map(row).join('')).join('');
  } else body = records.map(row).join('');
  const head = full
    ? '<th>Hora</th><th>Comando</th><th>Quem / onde</th><th>Tempo</th><th>IA</th><th>Situação</th>'
    : '<th>Quando</th><th>Comando</th><th>Quem</th><th>Onde</th><th>Total</th><th>Situação</th>';
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

// detalhes de um pedido (clique em qualquer linha com data-id): painel que abre pela direita
document.addEventListener('click', (ev) => {
  const row = ev.target.closest('[data-id]');
  if (row && !ev.target.closest('button, a, input')) openRecord(row.dataset.id);
});

function waterfall(rec) {
  const end = rec.endedAt || serverNow();
  const total = Math.max(1, end - rec.createdAt);
  const rows = [];
  if (rec.gpu) {
    rows.push(['Fila da GPU', 'q', rec.gpu.queuedAt, rec.gpu.startedAt || end]);
    if (rec.gpu.startedAt) rows.push(['Na GPU', 'g', rec.gpu.startedAt, rec.gpu.endedAt || end]);
  } else rows.push(['Pedido', 'q', rec.createdAt, end]);
  return `<div class="wf">` +
    rows.map(([label, cls, a, b]) => `<span class="label">${label}</span><div class="wf-track"><span class="${cls}" style="${spanStyle(rec, a, b)}"></span></div><span class="t">${dur(b - a)}</span>`).join('') +
    `<span></span><div class="wf-axis"><span>0 s</span><span>${dur(total / 2)}</span><span>${dur(total)}</span></div><span></span>` +
    `</div>`;
}

async function openRecord(id) {
  let rec;
  try { rec = (await api(`/api/tarefa?id=${encodeURIComponent(id)}`)).record; } catch (err) { return toast(err.message, true); }
  $('dlg-title').textContent = `${rec.command}${rec.args ? ' ' + rec.args : ''}`.slice(0, 160);
  $('dlg-state').innerHTML = `${statePill(rec)}<span class="muted small">${clock(rec.createdAt)} · ${ago(rec.createdAt)}</span>`;
  const facts = [
    ['Quem', esc(rec.user || (rec.system ? 'o próprio bot' : '—'))],
    ['Onde', esc(rec.chat || '—')],
    ['Duração', `${dur(totalMs(rec))}${rec.state === 'running' ? ' até agora' : ''}`],
    rec.gpu ? ['Fila da GPU', `esperou ${dur(waitMs(rec))}${gpuMs(rec) != null ? ` · usou a GPU por ${dur(gpuMs(rec))}` : ''}`] : null,
    rec.stage ? ['Etapa agora', esc(rec.stage)] : null,
    rec.ai ? ['IA de texto', `${esc(rec.ai.model)}${rec.ai.service ? ` · ${esc(rec.ai.service)}` : ''}<div class="muted small">${esc(aiText(rec.ai))}${rec.ai.sec != null ? ` · ${String(rec.ai.sec).replace('.', ',')} s` : ''}</div>`, true] : null,
    rec.media ? [{ music: 'Música', video: 'Vídeo' }[rec.media.kind] || 'Imagem', `${esc(rec.media.model)} · ${esc(rec.media.service)}<div class="muted small">${[rec.media.cost ? usd(rec.media.cost) : '', rec.media.sec != null ? `${String(rec.media.sec).replace('.', ',')} s` : ''].filter(Boolean).join(' · ')}</div>`, true] : null,
    rec.note ? ['Motivo', esc(rec.note), true] : null,
  ].filter(Boolean);
  $('dlg-body').innerHTML =
    `<dl class="facts">${facts.map(([k, v, wide]) => `<div class="${wide ? 'wide' : ''}"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` +
    `<div class="dlg-section"><div class="section-label"><span>Linha do tempo</span><span>${dur(totalMs(rec))}</span></div>${waterfall(rec)}</div>` +
    `<div class="dlg-section"><div class="section-label"><span>Logs deste pedido</span><span>${rec.logs.length} ${rec.logs.length === 1 ? 'linha' : 'linhas'}</span></div>` +
    `<div class="dlg-logs">${rec.logs.length
      ? rec.logs.map((l) => `<div class="${l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : ''}"><span class="t">${timeOf(l.t)}</span><span>${esc(l.text)}</span></div>`).join('')
      : '<div class="none">Nenhuma linha de log neste pedido.</div>'}</div></div>`;
  if (!$('dlg').open) $('dlg').showModal();
  $('dlg-body').scrollTop = 0;
}

$('dlg-close').addEventListener('click', () => $('dlg').close());
$('dlg').addEventListener('click', (ev) => { if (ev.target === $('dlg')) $('dlg').close(); });
