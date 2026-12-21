/** Aba Estatísticas: o uso do bot por período. */
import { $, cap, dur, esc, num, pct, plural, setHTML } from '../base.js';
import { addTab } from '../menu.js';
import { avatar, kpiTiles } from '../pecas.js';
import { api } from '../api.js';

addTab('estatisticas', {
  title: 'Estatísticas', desc: 'Quanto o bot foi usado: pedidos por dia, comandos, horários de pico e quem mais usa.',
  load: loadStats, refresh: () => loadStats(true), every: 15,
});

let statsDays = 30, stats = null;
const RANGES = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias']];
const dateBR = (key, opts = { day: '2-digit', month: '2-digit' }) => new Date(`${key}T12:00:00`).toLocaleDateString('pt-BR', opts);
function renderRange() {
  setHTML($('s-range'), RANGES.map(([n, label]) => `<button data-days="${n}" aria-pressed="${n === statsDays}">${label}</button>`).join(''));
}

$('s-range').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-days]'); if (!b) return;
  statsDays = Number(b.dataset.days); renderRange(); loadStats();
});

async function loadStats(quiet) {
  renderRange();
  try {
    stats = await api(`/api/estatisticas?dias=${statsDays}`);
    $('s-error').innerHTML = '';
    renderStats();
  } catch (err) { if (!quiet || !stats) $('s-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

const DAY_H = 140; // altura do gráfico de dias, em px
function renderStats() {
  const s = stats, n = s.days.length;
  const perDay = s.total / n;
  setHTML($('s-kpis'), kpiTiles([
    ['', 'Pedidos', num(s.total), s.total ? `média de ${perDay < 10 ? perDay.toFixed(1).replace('.', ',') : num(Math.round(perDay))} por dia` : 'nenhum pedido no período'],
    ['ok', 'Concluídos', num(s.ok), s.total ? `${pct(s.ok, s.total)}% dos pedidos` : '—'],
    ['err', 'Falharam', num(s.failed), s.failed ? `${pct(s.failed, s.total)}% dos pedidos` : 'nenhuma falha'],
    ['warn', 'Recusados', num(s.refused), 'cota, bloqueio ou recusa'],
    ['run', 'GPU ocupada', dur(s.gpuMs), s.avgGpuMs != null ? `média de ${dur(s.avgGpuMs)} por pedido` : 'nenhum pedido usou a GPU'],
  ]));
  $('s-since').textContent = s.firstDay
    ? `Contando desde ${dateBR(s.firstDay, { day: 'numeric', month: 'long', year: 'numeric' })} · ${plural(s.activeDays, 'dia', 'dias')} com pedidos no período`
    : 'Ainda não tem pedido contado.';

  // pedidos por dia: concluídos embaixo, falhas e recusas por cima, com 2 px entre as partes
  const max = Math.max(1, ...s.days.map((d) => d.total));
  const peak = s.days.reduce((a, d) => (d.total > a.total ? d : a), s.days[0]);
  const cols = s.days.map((d, i) => {
    const parts = [['ok', d.ok], ['fa', d.failed], ['re', d.refused]].filter(([, v]) => v > 0);
    const room = (d.total / max) * DAY_H - 2 * Math.max(0, parts.length - 1);
    const segs = parts.length
      ? parts.map(([c, v]) => `<span class="${c}" style="height:${Math.max(2, (v / d.total) * room).toFixed(1)}px"></span>`).join('')
      : '<span class="zero"></span>';
    const day = cap(dateBR(d.date, { weekday: 'short', day: '2-digit', month: '2-digit' }));
    const tip = d.total
      ? `${i === n - 1 ? 'Hoje' : day}: ${plural(d.total, 'pedido', 'pedidos')} · ${plural(d.ok, 'concluído', 'concluídos')} · ${num(d.failed)} ${d.failed === 1 ? 'falhou' : 'falharam'} · ${plural(d.refused, 'recusado', 'recusados')}`
      : `${i === n - 1 ? 'Hoje' : day}: nenhum pedido`;
    return `<div class="dcol" tabindex="0" data-tip="${esc(tip)}" aria-label="${esc(tip)}">${segs}</div>`;
  }).join('');
  const grid = `grid-template-columns: repeat(${n}, minmax(0, 1fr))`;
  $('s-days').setAttribute('style', grid);
  $('s-axis').setAttribute('style', grid);
  $('s-days').setAttribute('aria-label', `Pedidos por dia nos últimos ${n} dias`);
  setHTML($('s-days'), cols);
  const every = n <= 7 ? 1 : n <= 30 ? 5 : 15;
  setHTML($('s-axis'), s.days.map((d, i) => {
    if ((n - 1 - i) % every) return '<span></span>';
    if (i === n - 1) return '<span>hoje</span>';
    return `<span>${n <= 7 ? cap(dateBR(d.date, { weekday: 'short' }).replace('.', '')) : dateBR(d.date)}</span>`;
  }).join(''));
  $('s-peak').textContent = peak.total ? `pico: ${plural(peak.total, 'pedido', 'pedidos')} em ${dateBR(peak.date)}` : '';

  // por comando
  const most = s.commands.length ? s.commands[0].count : 1;
  setHTML($('s-cmds'), s.commands.length
    ? `<table><thead><tr><th>Comando</th><th>Pedidos</th><th>Concluídos</th><th>Falhas</th><th>Recusados</th><th>Tempo médio</th><th>GPU no total</th></tr></thead><tbody>` +
      s.commands.map((c) => `<tr><td class="cmdcell"><span class="cmd">${esc(c.name)}</span></td>` +
        `<td><div class="usage"><div class="meter"><span style="width:${((c.count / most) * 100).toFixed(1)}%"></span></div><b>${num(c.count)}</b></div></td>` +
        `<td>${pct(c.ok, c.count)}%</td><td>${c.failed ? num(c.failed) : '<span class="muted">—</span>'}</td>` +
        `<td>${c.refused ? num(c.refused) : '<span class="muted">—</span>'}</td>` +
        `<td class="nowrap">${dur(c.avgMs)}</td><td class="nowrap">${c.gpuMs ? dur(c.gpuMs) : '<span class="muted">—</span>'}</td></tr>`).join('') +
      `</tbody></table>`
    : '<div class="empty" style="padding:22px 18px">Nenhum pedido no período.</div>');
  $('s-wait').textContent = s.avgWaitMs != null ? `espera média na fila da GPU: ${dur(s.avgWaitMs)}` : '';

  // horários de pico (o período inteiro somado)
  const hmax = Math.max(1, ...s.hours);
  const top = s.hours.indexOf(Math.max(...s.hours));
  setHTML($('s-hours'),
    `<div class="hours flat" role="img" aria-label="Pedidos por hora do dia, somando o período">${s.hours.map((v, h) => {
      const label = `${h}h: ${plural(v, 'pedido', 'pedidos')} (${(v / n).toFixed(1).replace('.', ',')} por dia)`;
      return `<div class="hcol" tabindex="0" data-tip="${label}" aria-label="${label}"><span style="height:${v ? Math.max(4, (v / hmax) * 100).toFixed(1) : 0}%"></span></div>`;
    }).join('')}</div>` +
    `<div class="haxis"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>` +
    periodList(s.hours, s.total));
  $('s-hpeak').textContent = s.total ? `mais movimento às ${top}h` : '';
  setHTML($('s-users'), rankList(s.users, ''));
  setHTML($('s-chats'), rankList(s.chats, 'sq'));
}

// os pedidos divididos em madrugada, manhã, tarde e noite
function periodList(hours, total) {
  const parts = [['Madrugada', 0, 6], ['Manhã', 6, 12], ['Tarde', 12, 18], ['Noite', 18, 24]]
    .map(([name, a, b]) => [name, hours.slice(a, b).reduce((x, y) => x + y, 0), `${a}h às ${b === 24 ? 0 : b}h`]);
  const most = Math.max(1, ...parts.map(([, v]) => v));
  return `<div class="section-label" style="margin-top:18px"><span>Por período do dia</span></div><div class="barlist">` +
    parts.map(([name, v, span]) => `<span class="bl-name" data-tip="${span}">${name}</span><span class="bl-track"><span style="width:${((v / most) * 100).toFixed(1)}%"></span></span>` +
      `<b>${total ? `${pct(v, total)}%` : '—'}</b>`).join('') + `</div>`;
}

function rankList(list, cls) {
  if (!list.length) return '<div class="empty" style="padding-bottom:0">Ninguém no período.</div>';
  const most = list[0].count;
  return list.map((x) => `<div class="rank">${avatar(x.name, x.name, cls)}<span class="rank-name" title="${esc(x.name)}">${esc(x.name)}</span>` +
    `<span class="meter"><span style="width:${((x.count / most) * 100).toFixed(1)}%"></span></span><b>${num(x.count)}</b></div>`).join('');
}
