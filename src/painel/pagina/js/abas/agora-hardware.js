/** Aba Agora: o card da GPU, da memória e do SSD do servidor. */
import { $, clamp, clock, esc, gb, icon, pctText, serverNow, setHTML } from '../base.js';
import { hideTip, showTip } from '../pecas.js';

// --- GPU e memória: ícones que se enchem conforme o uso, barra e gráfico dos últimos 30 min
const GPU_BODY = { x: 15, y: 18, w: 147, h: 64 };
const RAM_BODY = { x: 8, y: 24, w: 152, h: 52 };
const SSD_BODY = { x: 13, y: 31, w: 147, h: 48 };
const LIQUIDS = ['ia', 'comfy', 'other', 'ram', 'ssd', 'warn', 'crit'];
function wavePath(x0, x1, dy) { // superfície em y = dy, onda de 40 de comprimento
  let d = `M${x0} ${dy}`;
  for (let x = x0; x < x1; x += 40) d += ' q10 -2.6 20 0 t20 0';
  return `${d} V100 H${x0} Z`;
}

function liquidSvg(kind, B, rx) {
  return `<clipPath id="clip-${kind}"><rect x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="${rx}"/></clipPath>`;
}

function liquidLayer(kind, B, withLow) {
  return `<g clip-path="url(#clip-${kind})">` +
    `<g class="liquid" id="${kind}-liquid" style="transform: translateY(${B.y + B.h + 4}px)">` +
    `<path class="wave back" id="${kind}-wave-back" d="${wavePath(-40, 240, -2)}"/>` +
    `<path class="wave" id="${kind}-wave" d="${wavePath(-40, 240, 0)}"/>` +
    `</g>` +
    (withLow ? `<rect class="low" id="${kind}-low" x="0" y="${B.y}" width="168" height="${B.h}" style="transform: scaleY(0)"/>` : '') +
    `<rect class="shine" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}"/>` +
    `</g>`;
}

function hwDefs() {
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>` +
    LIQUIDS.map((c) => `<linearGradient id="lq-${c}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="st-${c}"/><stop offset="1" class="st-${c}2"/></linearGradient>`).join('') +
    `<linearGradient id="hw-shine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<pattern id="pin-pat" width="4.5" height="12" patternUnits="userSpaceOnUse"><rect class="pin" x=".7" width="2.6" height="12"/></pattern>` +
    liquidSvg('gpu', GPU_BODY, 10) + liquidSvg('ram', RAM_BODY, 5) + liquidSvg('ssd', SSD_BODY, 4) +
    `</defs></svg>`;
}

function gpuSvg() {
  const B = GPU_BODY;
  const fan = (cx) => {
    const blades = Array.from({ length: 7 }, (_, i) => `<path d="M0 -6.5C5.5 -8.5 9.5 -14 7.8 -21.5" transform="rotate(${((i * 360) / 7).toFixed(1)})"/>`).join('');
    return `<g transform="translate(${cx} 50)"><circle class="ink" r="24"/><g class="rotor ink"><circle r="22" fill="none" stroke="none"/>${blades}<circle r="6"/></g></g>`;
  };
  return `<svg class="hw-icon" id="gpu-icon" viewBox="0 0 168 112" role="img" aria-label="VRAM da GPU">` +
    `<rect class="metal" x="5" y="12" width="10" height="84" rx="2"/><rect class="metal" x="2.5" y="8" width="16" height="6" rx="2"/>` +
    `<rect class="pins" x="46" y="82" width="26" height="11" rx="1.5" fill="url(#pin-pat)"/>` +
    `<rect class="pins" x="77" y="82" width="62" height="11" rx="1.5" fill="url(#pin-pat)"/>` +
    `<rect class="shell" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="10"/>` +
    liquidLayer('gpu', B, true) +
    `<rect class="outline" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="10"/>` +
    fan(58) + fan(119) +
    `<path class="ink" d="M150 31v38M155 31v38"/>` +
    `</svg>`;
}

function ramSvg() {
  const B = RAM_BODY;
  const chips = [20, 56, 92, 128].map((x) => `<rect class="chip" x="${x}" y="34" width="22" height="28" rx="2.5"/>`).join('');
  return `<svg class="hw-icon" id="ram-icon" viewBox="0 0 168 112" role="img" aria-label="RAM do servidor">` +
    `<rect class="pins" x="14" y="76" width="66" height="11" rx="1.5" fill="url(#pin-pat)"/>` +
    `<rect class="pins" x="88" y="76" width="66" height="11" rx="1.5" fill="url(#pin-pat)"/>` +
    `<rect class="shell" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="5"/>` +
    liquidLayer('ram', B, false) +
    `<rect class="outline" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="5"/>` +
    chips +
    `<path class="ink" d="M8 46h3M157 46h3"/>` +
    `</svg>`;
}

function ssdSvg() { // um NVMe M.2 deitado: contatos à esquerda, furo do parafuso à direita
  const B = SSD_BODY;
  const fingers = [35, 39.6, 44.2, 55, 59.6, 64.2, 68.8, 73.4].map((y) => `<rect class="pin" x="4" y="${y}" width="9" height="2.6"/>`).join('');
  const chip = (x, y, w, h) => `<rect class="chip" x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5"/>`;
  return `<svg class="hw-icon" id="ssd-icon" viewBox="0 0 168 112" role="img" aria-label="Espaço usado no SSD do servidor">` +
    `<path class="metal" d="M13 33H3.5v16H13M13 53H3.5v24H13"/>${fingers}` +
    `<rect class="shell" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="4"/>` +
    liquidLayer('ssd', B, false) +
    `<rect class="outline" x="${B.x}" y="${B.y}" width="${B.w}" height="${B.h}" rx="4"/>` +
    chip(27, 43, 24, 24) + chip(58, 45, 15, 20) + chip(80, 39, 30, 32) + chip(116, 39, 30, 32) +
    `<circle class="led" cx="20.5" cy="38" r="2.2"/>` +
    `<path class="metal" d="M160.7 48.5a6.5 6.5 0 0 0 0 13" style="fill:var(--card)"/>` +
    `</svg>`;
}

function ssdPanel() {
  return `<div class="hw" id="hw-ssd" hidden>` +
    `<div class="hw-visual">${ssdSvg()}<div class="hw-caption" id="ssd-caption"></div></div>` +
    `<div class="hw-head"><div class="hw-kicker">${icon('disk')}<span>SSD</span><span class="muted">·</span><b id="ssd-name"></b></div>` +
    `<div class="hw-value"><b id="ssd-pct">—</b><span class="of" id="ssd-of"></span><span id="ssd-badge"></span></div></div>` +
    `<div class="hw-body"><div class="segbar" id="ssd-bar" role="img"></div><div class="legend" id="ssd-legend"></div></div>` +
    `<div class="hw-side"><dl class="hw-io" id="ssd-io"></dl>` +
    `<div class="spark"><div class="spark-title"><span>Leitura do SSD nos últimos 30 min</span><span id="ssd-peak"></span></div>` +
    `<svg id="ssd-spark" role="img"></svg><div class="spark-axis"><span>há 30 min</span><span>agora</span></div></div></div></div>`;
}

function hwPanel(kind) {
  const gpu = kind === 'gpu';
  return `<div class="hw${gpu ? ' wide' : ''}" id="hw-${kind}">` +
    `<div class="hw-visual">${gpu ? gpuSvg() : ramSvg()}<div class="hw-caption" id="${kind}-caption"></div></div>` +
    `<div class="hw-head">` +
    `<div class="hw-kicker">${icon(gpu ? 'cpu' : 'memory')}<span>${gpu ? 'VRAM' : 'RAM'}</span><span class="muted">·</span><b id="${kind}-name"></b></div>` +
    `<div class="hw-value"><b id="${kind}-pct">—</b><span class="of" id="${kind}-of"></span><span id="${kind}-badge"></span></div>` +
    `</div><div class="hw-body">` +
    `<div class="segbar" id="${kind}-bar" role="img"></div>` +
    `<div class="legend" id="${kind}-legend"></div>${gpu ? '<dl class="hw-io" id="gpu-io" hidden></dl>' : ''}</div>` +
    `<div class="hw-side"><div class="spark"><div class="spark-title" id="${kind}-title"><span>${gpu ? 'VRAM' : 'RAM'} em uso nos últimos 30 min</span><span id="${kind}-peak"></span></div>` +
    `<svg id="${kind}-spark" role="img"></svg><div class="spark-axis"><span>há 30 min</span><span>agora</span></div></div>` +
    `</div></div>`;
}

let hwBuilt = false;
function buildHardware() {
  $('hw-grid').innerHTML = hwDefs() + hwPanel('gpu') + hwPanel('ram') + ssdPanel();
  for (const id of ['gpu-spark', 'ram-spark', 'ssd-spark']) {
    const svg = $(id);
    svg.addEventListener('pointermove', (ev) => sparkHover(svg, ev.clientX));
    svg.addEventListener('pointerleave', () => { svg._hoverX = null; const g = svg.querySelector('.hover'); if (g) g.setAttribute('visibility', 'hidden'); hideTip(); });
  }
  new ResizeObserver(() => { for (const id of ['gpu-spark', 'ram-spark', 'ssd-spark']) if ($(id)._spark) drawSpark($(id), $(id)._spark); }).observe($('hw-grid'));
  hwBuilt = true;
}

export function renderHardware(st) {
  const c = st.comfy;
  // o ComfyUI para de responder enquanto carrega um modelo: a leitura anterior fica na tela
  $('hw-host').textContent = c.server + (c.heldMs > 10000 ? ` · leitura de ${Math.round(c.heldMs / 1000)} s atrás` : '');
  if (!hwBuilt) buildHardware();
  if (!c.ok) {
    $('hw-grid').hidden = true;
    $('hw-offline').hidden = false;
    setHTML($('hw-offline'), `<div class="notice err" style="margin:0">O servidor da GPU não respondeu (${esc(c.error)}). Os números voltam quando o ComfyUI responder.</div>`);
    return;
  }
  $('hw-grid').hidden = false;
  $('hw-offline').hidden = true;
  const llm = st.ai.ok ? st.ai.loaded.filter((m) => m.state !== 'stopped') : [];
  const comfyRunning = c.queue ? c.queue.running.bot + c.queue.running.others > 0 : false;
  // sem a leitura do servidor (gpuWork), "trabalhando" é um pedido do bot, o ComfyUI gerando ou um modelo subindo
  const busy = st.queue.running.length > 0 || comfyRunning || llm.some((m) => m.state !== 'ready');
  const hist = (st.hardware && st.hardware.history) || [];
  const work = (st.hardware && st.hardware.gpu) || null;
  renderGpu(c.gpu, llm, work && work.ok ? work.use >= GPU_BUSY : busy, hist);
  renderGpuWork(work);
  renderSsd(st.hardware && st.hardware.disk, hist); // antes da RAM: o tamanho do gráfico dela depende dele
  renderRam(c.ram, hist);
}

function setLiquid(kind, B, p, topColor, lowShare, lowColor) {
  const y = p <= 0.002 ? B.y + B.h + 4 : B.y + B.h - clamp(p, 0, 1) * B.h;
  $(`${kind}-liquid`).style.transform = `translateY(${y.toFixed(2)}px)`;
  $(`${kind}-wave`).setAttribute('fill', `url(#lq-${topColor})`);
  $(`${kind}-wave-back`).setAttribute('fill', `url(#lq-${topColor})`);
  const low = $(`${kind}-low`);
  if (low) {
    low.style.transform = `scaleY(${clamp(lowShare, 0, 1).toFixed(4)})`;
    low.setAttribute('fill', `url(#lq-${lowColor})`);
  }
}

// barra fina em partes (com 2 px de folga entre elas) e a legenda com os valores
function segbar(kind, parts, total, freeStyle) {
  const bar = $(`${kind}-bar`);
  const free = Math.max(0, total - parts.reduce((s, x) => s + x.bytes, 0));
  const all = parts.concat([{ name: 'livre', bytes: free, free: true }]);
  if (bar.children.length !== all.length) bar.innerHTML = all.map(() => '<span tabindex="0"></span>').join('');
  all.forEach((x, i) => {
    const el = bar.children[i];
    const share = x.bytes / total;
    el.hidden = share < 0.004;
    el.style.flex = `${share.toFixed(5)} 1 0`;
    el.className = x.free ? 'free' : '';
    el.style.background = x.free ? (freeStyle || '') : `var(--c-${x.color})`;
    el.dataset.tip = `${x.name}${x.note ? ` (${x.note})` : ''}: ${gb(x.bytes)} GB · ${pctText(share)}`;
  });
  bar.setAttribute('aria-label', all.map((x) => `${x.name} ${gb(x.bytes)} GB`).join(', '));
  setHTML($(`${kind}-legend`), all.map((x) =>
    `<span>${x.free ? '<i class="free"></i>' : `<i style="background:var(--c-${x.color})"></i>`}${esc(x.name)} <b>${gb(x.bytes)} GB</b></span>`).join(''));
}

function renderGpu(g, llm, busy, hist) {
  if (!g || !g.vramTotal) {
    $('gpu-pct').textContent = '—';
    $('gpu-of').textContent = 'o ComfyUI não informou a GPU';
    return;
  }
  const total = g.vramTotal;
  const used = clamp(total - g.vramFree, 0, total);
  const comfyBytes = Math.min(used, g.vramComfy || 0);
  const rest = used - comfyBytes;
  // sem modelo de texto carregado, o que sobra são os contextos CUDA dos programas
  const restColor = llm.length ? 'ia' : 'other';
  const restName = llm.length ? 'IA de texto' : 'outros';
  const p = used / total;
  $('gpu-name').textContent = g.name || 'GPU';
  $('gpu-pct').textContent = pctText(p);
  $('gpu-of').textContent = `${gb(used)} de ${gb(total)} GB`;
  setHTML($('gpu-badge'), p >= 0.95 ? '<span class="pill warn">quase cheia</span>' : '');
  // duas camadas de líquido: embaixo a IA de texto, em cima o ComfyUI
  const comfyOnTop = comfyBytes / total >= 0.01;
  setLiquid('gpu', GPU_BODY, p, comfyOnTop ? 'comfy' : restColor, comfyOnTop ? rest / total : 0, restColor);
  $('gpu-icon').classList.toggle('busy', busy);
  setHTML($('gpu-caption'), busy ? '<span class="spin sm" style="color:var(--run)"></span>trabalhando' : 'ociosa');
  segbar('gpu', [
    { name: restName, bytes: rest, color: restColor, note: llm.map((m) => m.model).join(', ') },
    { name: 'ComfyUI', bytes: comfyBytes, color: 'comfy' },
  ], total);
  // o uso só entra no gráfico quando o servidor o informa (SERVIDOR_SSH); os dois vão de 0 a 100%
  const useSeries = hist.map((h) => [h[0], h[4] == null ? null : h[4]]);
  const withUse = useSeries.some((q) => q[1] != null);
  const key = (color, name, id) => `<span><i style="background:var(--c-${color})"></i>${name}<span id="${id}"></span></span>`;
  setHTML($('gpu-title'), withUse
    ? `<div class="spark-keys">${key('vram', 'VRAM', 'gpu-peak')}${key('use', 'Uso da GPU', 'use-peak')}</div>`
    : '<span>VRAM em uso nos últimos 30 min</span><span id="gpu-peak"></span>');
  const asPct = withUse ? { peak: (v, of) => pctText(v / of) } : {};
  drawSpark($('gpu-spark'), {
    series: hist.map((h) => [h[0], h[1]]), total: total / 1048576, color: 'vram', label: 'VRAM em uso', peakEl: 'gpu-peak', ...asPct,
    more: withUse ? [{ series: useSeries, total: 100, color: 'use', label: 'uso da GPU', peakEl: 'use-peak', fmt: (v) => pctText(v / 100) }] : [],
  });
}

// quanto a GPU está trabalhando (nvidia-smi, pela conexão do SSD). A VRAM pode estar cheia com ela parada.
const GPU_BUSY = 5; // %: abaixo disso é a tela do servidor, não trabalho
function renderGpuWork(w) {
  $('gpu-io').hidden = !w; // sem SERVIDOR_SSH ou sem nvidia-smi
  if (!w) return;
  const num = (v, unit) => (w.ok && v != null ? `${Math.round(v)}${unit}` : '—');
  const limit = w.ok && w.power != null && w.powerLimit ? ` <small>de ${Math.round(w.powerLimit)}</small>` : '';
  setHTML($('gpu-io'),
    `<div data-tip="Quanto a GPU está trabalhando agora. A VRAM pode estar cheia com a GPU parada."><dt>Uso da GPU</dt><dd>${num(w.use, '%')}</dd></div>` +
    `<div data-tip="Temperatura do chip da GPU."><dt>Temperatura</dt><dd>${num(w.temp, ' °C')}</dd></div>` +
    `<div data-tip="Quanto a placa está puxando de energia e o limite dela."><dt>Energia</dt><dd>${num(w.power, ' W')}${limit}</dd></div>` +
    `<div data-tip="Velocidade da ventoinha. Fica em 0% enquanto a placa está fria."><dt>Ventoinha</dt><dd>${num(w.fan, '%')}</dd></div>`);
  // o desenho gira no ritmo do uso: devagar com pouco trabalho, rápido a 100%
  const speed = w.ok ? 0.35 + 1.4 * clamp(w.use / 100, 0, 1) : 1;
  for (const el of $('gpu-icon').querySelectorAll('.rotor')) for (const a of el.getAnimations()) a.playbackRate = speed;
}

function renderRam(r, hist) {
  if (!r || !r.total) {
    $('ram-pct').textContent = '—';
    $('ram-of').textContent = 'o ComfyUI não informou a RAM';
    return;
  }
  const used = clamp(r.total - r.free, 0, r.total);
  const p = used / r.total;
  const sev = p >= 0.95 ? 'crit' : p >= 0.85 ? 'warn' : 'ram';
  $('ram-name').textContent = 'do servidor';
  $('ram-pct').textContent = pctText(p);
  $('ram-of').textContent = `${gb(used)} de ${gb(r.total)} GB`;
  setHTML($('ram-badge'), sev === 'crit' ? '<span class="pill err">quase cheia</span>' : sev === 'warn' ? '<span class="pill warn">alta</span>' : '');
  setLiquid('ram', RAM_BODY, p, sev, 0, null);
  setHTML($('ram-caption'), `${gb(r.free)} GB livres`);
  segbar('ram', [{ name: 'em uso', bytes: used, color: sev }], r.total, `color-mix(in srgb, var(--c-${sev}) 16%, transparent)`);
  drawSpark($('ram-spark'), { series: hist.map((h) => [h[0], h[2]]), total: r.total / 1048576, color: sev, label: 'RAM em uso', peakEl: 'ram-peak' });
}

// velocidade em unidade decimal, como os fabricantes de SSD
function rate(bps) {
  if (bps == null) return '—';
  const m = bps / 1e6;
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace('.', ',')} GB/s`;
  if (m >= 10) return `${Math.round(m)} MB/s`;
  return m >= 0.1 ? `${m.toFixed(1).replace('.', ',')} MB/s` : '0 MB/s';
}

// modelo que não cabe na VRAM e na RAM é lido do SSD durante a resposta: a leitura mostra isso
function renderSsd(d, hist) {
  $('hw-ssd').hidden = !d; // sem SERVIDOR_SSH no .env
  $('hw-ram').classList.toggle('wide', !d); // sozinha embaixo, a RAM também usa a linha toda
  $('hw-title').textContent = d ? 'GPU, memória e SSD do servidor' : 'GPU e memória do servidor';
  if (!d) return;
  const ioRow = (read, write, swap) => setHTML($('ssd-io'),
    `<div data-tip="Sobe quando um modelo carrega ou quando ele não cabe na VRAM e na RAM e é lido do SSD durante a resposta."><dt>Lendo agora</dt><dd>${read}</dd></div>` +
    `<div data-tip="Gravação no disco: downloads, mídias geradas e swap."><dt>Gravando</dt><dd>${write}</dd></div>` +
    `<div data-tip="Memória que não coube na RAM e foi para o SSD."><dt>Swap em uso</dt><dd>${swap}</dd></div>`);
  const series = hist.map((h) => [h[0], h[3] == null ? null : h[3]]);
  const peak = series.reduce((m, q) => Math.max(m, q[1] || 0), 0);
  // escala mínima de 200 MB/s para o ruído de um disco parado não parecer trabalho
  drawSpark($('ssd-spark'), { series, total: Math.max(200, peak), color: 'ssd', label: 'Leitura do SSD', peakEl: 'ssd-peak', fmt: (v) => rate(v * 1e6) });
  if (!d.ok) {
    $('ssd-name').textContent = 'do servidor';
    $('ssd-pct').textContent = '—';
    $('ssd-of').textContent = d.connecting ? 'conectando ao servidor…' : d.error;
    setHTML($('ssd-badge'), d.connecting ? '' : '<span class="pill warn">sem leitura</span>');
    setHTML($('ssd-caption'), '');
    $('ssd-icon').classList.remove('busy');
    setLiquid('ssd', SSD_BODY, 0, 'ssd', 0, null);
    $('ssd-bar').innerHTML = '';
    setHTML($('ssd-legend'), '');
    ioRow('—', '—', '—');
    return;
  }
  const p = d.used / d.total;
  const sev = p >= 0.95 ? 'crit' : p >= 0.9 ? 'warn' : 'ssd';
  const reading = (d.readBps || 0) >= 5e6, writing = (d.writeBps || 0) >= 5e6;
  $('ssd-name').textContent = d.model || 'do servidor';
  $('ssd-pct').textContent = pctText(p);
  $('ssd-of').textContent = `${gb(d.used)} de ${gb(d.total)} GB`;
  setHTML($('ssd-badge'), sev === 'crit' ? '<span class="pill err">quase cheio</span>' : sev === 'warn' ? '<span class="pill warn">pouco espaço</span>' : '');
  setLiquid('ssd', SSD_BODY, p, sev, 0, null);
  $('ssd-icon').classList.toggle('busy', reading || writing);
  const temp = d.temp ? ` · ${d.temp} °C` : '';
  setHTML($('ssd-caption'), reading || writing
    ? `<span class="spin sm" style="color:var(--run)"></span>${reading ? 'lendo' : 'gravando'}${temp}` : `parado${temp}`);
  segbar('ssd', [{ name: 'em uso', bytes: d.used, color: sev }], d.total, `color-mix(in srgb, var(--c-${sev}) 16%, transparent)`);
  ioRow(rate(d.readBps), rate(d.writeBps), d.swapTotal ? `${gb(d.swapUsed)} GB` : 'sem swap');
}

// gráfico dos últimos 30 min (eixo de 0 ao total; hover mostra hora e valor). A série principal é uma
// área; as de `more` são linhas por cima, cada uma com o próprio total (o eixo comum é 0 a 100%)
const sparkVal = (spec, v) => (spec.fmt ? spec.fmt(v) : `${gb(v * 1048576)} GB`);
function drawSpark(svg, spec) {
  svg._spark = spec;
  const box = svg.getBoundingClientRect();
  const W = Math.round(box.width), H = Math.round(box.height);
  if (!W) return; // escondido
  const top = 6, bottom = H - 1;
  const t1 = serverNow(), t0 = t1 - 30 * 60000;
  const X = (t) => ((t - t0) / (t1 - t0)) * W;
  const lines = [spec, ...(spec.more || [])].map((s) => {
    const Y = (v) => bottom - clamp(v / s.total, 0, 1) * (bottom - top);
    const runs = [];
    let cur = [];
    for (const [t, v] of s.series) {
      if (t < t0 - 15000) continue;
      if (v == null) { if (cur.length) runs.push(cur); cur = []; } else cur.push([X(t), Y(v), t, v]);
    }
    if (cur.length) runs.push(cur);
    return { spec: s, runs, pts: runs.flat() };
  });
  const dot = (s, at) => `<circle ${at} r="4" style="fill:var(--c-${s.color});stroke:var(--card);stroke-width:2"/>`;
  let html = `<line class="grid-line" x1="0" x2="${W}" y1="${top}" y2="${top}"/><line class="base-line" x1="0" x2="${W}" y1="${bottom + 0.5}" y2="${bottom + 0.5}"/>`;
  lines.forEach(({ spec: s, runs }, n) => {
    const c = `var(--c-${s.color})`;
    for (const run of runs) {
      const line = run.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('');
      if (!n && run.length > 1) html += `<path d="${line}L${run[run.length - 1][0].toFixed(1)} ${bottom}L${run[0][0].toFixed(1)} ${bottom}Z" style="fill:${c};fill-opacity:.12"/>`;
      html += `<path d="${line}" style="fill:none;stroke:${c};stroke-width:2;stroke-linejoin:round;stroke-linecap:round"/>`;
    }
  });
  for (const { spec: s, pts } of lines) {
    const q = pts[pts.length - 1];
    if (q) html += dot(s, `cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}"`);
  }
  html += `<g class="hover" visibility="hidden"><line class="cross" y1="${top}" y2="${bottom}"/>${lines.map((l) => dot(l.spec, '')).join('')}</g>` +
    `<rect width="${W}" height="${H}" fill="transparent"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = html;
  svg._lines = lines;
  svg.setAttribute('aria-label', lines.map(({ spec: s, pts }) => {
    const peak = pts.reduce((m, q) => Math.max(m, q[3]), 0);
    $(s.peakEl).textContent = pts.length ? `máx. ${s.peak ? s.peak(peak, s.total) : sparkVal(s, peak)}` : 'coletando…';
    return pts.length
      ? `${s.label}: agora ${sparkVal(s, pts[pts.length - 1][3])}, máximo ${sparkVal(s, peak)} nos últimos 30 minutos`
      : `${s.label}: sem amostras ainda`;
  }).join('; '));
  if (svg._hoverX != null) sparkHover(svg, svg._hoverX);
}

function sparkHover(svg, clientX) {
  const lines = svg._lines || [];
  const pts = lines.flatMap((l) => l.pts);
  if (!pts.length) return;
  svg._hoverX = clientX;
  const r = svg.getBoundingClientRect();
  const x = clientX - r.left;
  let best = pts[0];
  for (const q of pts) if (Math.abs(q[0] - x) < Math.abs(best[0] - x)) best = q;
  const g = svg.querySelector('.hover');
  g.setAttribute('visibility', 'visible');
  const line = g.querySelector('line');
  line.setAttribute('x1', best[0]); line.setAttribute('x2', best[0]);
  // o valor de cada linha nesse instante (uma delas pode não ter amostra)
  const at = lines.map((l) => l.pts.find((q) => q[2] === best[2]));
  g.querySelectorAll('circle').forEach((dot, i) => {
    dot.setAttribute('visibility', at[i] ? 'inherit' : 'hidden');
    if (at[i]) { dot.setAttribute('cx', at[i][0]); dot.setAttribute('cy', at[i][1]); }
  });
  showTip(r.left + best[0], r.top + Math.min(...at.filter(Boolean).map((q) => q[1])), (tip) => {
    lines.forEach(({ spec }, i) => {
      if (!at[i]) return;
      const row = document.createElement('div');
      const key = document.createElement('span');
      key.className = 'k';
      key.style.background = `var(--c-${spec.color})`;
      const val = document.createElement('b');
      val.textContent = sparkVal(spec, at[i][3]);
      row.append(key, val);
      if (!spec.fmt) row.append(` · ${pctText(at[i][3] / spec.total)}`); // velocidade não tem um total
      if (lines.length > 1) row.append(` ${spec.label}`);
      tip.append(row);
    });
    const when = document.createElement('div');
    when.className = 't';
    when.textContent = `${lines.length > 1 ? 'às' : `${lines[0].spec.label} às`} ${clock(best[2])}`;
    tip.append(when);
  });
}
