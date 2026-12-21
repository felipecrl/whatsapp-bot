/** Aba Agora: o que o bot está fazendo, os números do dia, os serviços e a fila da GPU. */
import { $, agoSpan, dur, esc, gb, icon, num, plural, rowsHtml, serverNow, setHTML, since } from '../base.js';
import { addTab, tab } from '../menu.js';
import { confirmDlg, kpiTiles, toast } from '../pecas.js';
import { api } from '../api.js';
import { lastState, loadState, stateFailed, stateRead, WA } from '../estado.js';
import { aiText, recordsTable } from '../pedidos.js';
import { renderHardware } from './agora-hardware.js';

addTab('agora', {
  title: 'Agora', desc: 'O que o bot está fazendo, a GPU, a memória e o SSD do servidor e os números de hoje.',
  load: loadState, every: 1,
});

stateRead.on((st) => { if (tab === 'agora') renderState(st); });
stateFailed.on((err) => {
  if (tab !== 'agora' || lastState) return;
  $('hero').dataset.tone = 'err';
  setHTML($('hero'), `<div class="hero-icon">${icon('alert')}</div><div class="hero-main"><div class="hero-title">${esc(err.message)}</div></div>`);
});

function renderState(st) {
  const now = serverNow();
  renderQr(st);
  renderHero(st, now);
  renderKpis(st.today);
  renderHardware(st);
  renderServices(st, now);
  renderQueue(st);
  renderToday(st.today);
  setHTML($('recent'), recordsTable(st.recent, false));
}

// --- faixa de cima: o que o bot está fazendo
function renderHero(st, now) {
  const running = st.queue.running[0];
  const waiting = st.queue.waiting.length;
  const lastReq = st.recent.find((r) => !r.system);
  const inGpu = st.ai.ok ? st.ai.loaded.filter((m) => m.state !== 'stopped').map((m) => m.model) : [];
  let tone, mark, title, sub;
  if (running) {
    tone = 'run'; mark = '<span class="spin"></span>';
    title = `Gerando ${esc(running.command)} para ${esc(running.user || 'alguém')}`;
    sub = `${esc(running.stage || 'na GPU')} · ${since(running.gpu.startedAt)}${running.chat ? ` · ${esc(running.chat)}` : ''}`;
  } else if (st.bot.whatsapp !== 'conectado') {
    tone = st.bot.whatsapp === 'desconectado' ? 'err' : 'warn'; mark = icon('alert');
    title = `WhatsApp ${esc(st.bot.whatsapp)}`;
    sub = esc(st.bot.detail || 'o bot não recebe mensagens até reconectar');
  } else {
    tone = 'ok'; mark = '<span class="pulse"></span>';
    title = 'Livre';
    sub = `Nenhum pedido usando a GPU · último pedido ${lastReq ? agoSpan(lastReq.createdAt) : '—'}`;
  }
  $('hero').dataset.tone = tone;
  setHTML($('hero'),
    `<div class="hero-icon">${mark}</div>` +
    `<div class="hero-main"><div class="hero-title">${title}</div><div class="hero-sub">${sub}</div></div>` +
    `<div class="hero-meta">` +
    `<div><span>Na fila</span><b>${waiting ? `${waiting} esperando` : 'vazia'}</b></div>` +
    `<div><span>IA na GPU</span><b>${inGpu.length ? esc(inGpu.join(', ')) : 'nenhuma'}</b></div>` +
    `<div><span>ComfyUI</span><b>${st.comfy.ok ? 'no ar' : 'fora do ar'}</b></div>` +
    `</div>` +
    (running ? '<div class="hero-progress"></div>' : ''));
}

// --- QR code para conectar o WhatsApp (só enquanto ele pede)
function renderQr(st) {
  const box = $('qr-card');
  box.hidden = !st.qr;
  if (!st.qr) return;
  const q = st.qr, m = 4, n = q.size + m * 2;
  setHTML(box,
    `<div class="qr-art"><svg viewBox="${-m} ${-m} ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code para conectar o WhatsApp do bot">` +
    `<rect x="${-m}" y="${-m}" width="${n}" height="${n}" fill="#fff"/><path fill="#111" d="${q.path}"/></svg></div>` +
    `<div class="qr-text"><h2>${icon('chat')}Conecte o WhatsApp do bot</h2>` +
    `<ol><li>Abra o WhatsApp no celular com o número do bot.</li><li>Toque em <b>Aparelhos conectados</b> (no menu ⋮ ou em Configurações) e em <b>Conectar um aparelho</b>.</li><li>Aponte a câmera para este código.</li></ol>` +
    `<p class="muted small" style="margin:0">O WhatsApp troca o código a cada 20 segundos, mais ou menos, e o painel acompanha sozinho. Código de ${agoSpan(q.at)}.</p></div>`);
}

// --- números do dia
function renderKpis(t) {
  const share = t.total ? `${Math.round((t.ok / t.total) * 100)}% dos pedidos` : 'nenhum pedido ainda';
  const tiles = [
    ['', 'Pedidos hoje', num(t.total), t.running ? `${t.running} em andamento` : 'sem as tarefas internas'],
    ['ok', 'Concluídos', num(t.ok), share],
    ['err', 'Falharam', num(t.failed), t.failed ? 'detalhes no histórico' : 'nenhuma falha'],
    ['warn', 'Recusados', num(t.refused), 'cota, bloqueio ou recusa'],
    ['run', 'GPU ocupada', dur(t.gpuMs), 'por pedidos, hoje'],
  ];
  setHTML($('kpis'), kpiTiles(tiles));
}

// --- Conexões (WhatsApp e Telegram) e bot, IA de texto e ComfyUI
/** Um bloco do card "Conexões e bot": ícone, nome, situação e as linhas de baixo (as vazias somem). */
function connHtml({ app, ic, name, state, lines }) {
  return `<div class="conn"><span class="conn-ic ${app}">${icon(ic)}</span><div>` +
    `<div class="conn-top"><b>${name}</b>${state ? `<span class="pill ${WA[state] || ''}">${esc(state)}</span>` : ''}</div>` +
    `${lines.filter(Boolean).join('')}</div></div>`;
}

/** O motivo, quando a conexão não está no ar (na cor da situação). */
const connWhy = (state, detail) => detail && `<div class="conn-why ${WA[state] || ''}">${esc(detail)}</div>`;

function renderServices(st, now) {
  const b = st.bot;
  const tg = b.telegram; // null = desligado
  setHTML($('card-wa'),
    connHtml({ app: 'whatsapp', ic: 'whatsapp', name: 'WhatsApp', state: b.whatsapp, lines: [
      b.account && `<div class="conn-acc">${b.account.name ? `${esc(b.account.name)} · ` : ''}+${esc(b.account.number)}</div>`,
      connWhy(b.whatsapp, b.detail),
      `<div class="muted small">${agoSpan(b.since)}${b.reconnects ? ` · ${plural(b.reconnects, 'reconexão', 'reconexões')}` : ''}</div>`,
    ] }) +
    (tg ? connHtml({ app: 'telegram', ic: 'telegram', name: 'Telegram', state: tg.value, lines: [
      tg.account && `<div class="conn-acc">${tg.account.name ? `${esc(tg.account.name)} · ` : ''}@${esc(tg.account.username)}</div>`,
      connWhy(tg.value, tg.detail),
      `<div class="muted small">${agoSpan(tg.since)}</div>`,
    ] }) : '') +
    connHtml({ app: 'bot', ic: 'bot', name: 'Bot', lines: [
      `<div class="muted small">ligado ${agoSpan(b.startedAt)} · ${num(b.memoryMB)} MB de RAM</div>`,
    ] }) + cardActions(
      `<button data-acao="reconectar">${icon('link')}Reconectar o WhatsApp</button>` +
      `<button data-acao="reiniciar" ${st.controls.restart ? '' : 'disabled'}>${icon('power')}Reiniciar o bot</button>` +
      (st.controls.restart ? '' : '<span class="act-note">Para reiniciar pelo painel, ligue o bot com <span class="mono">npm run start:forever</span>.</span>')));

  const ia = st.ai;
  const lastStats = ia.last ? [aiText(ia.last), ia.last.sec != null ? `${String(ia.last.sec).replace('.', ',')} s` : ''].filter(Boolean).join(' · ') : '';
  const lastRow = ia.last && ['Última resposta', `${agoSpan(ia.last.at)}${lastStats ? `<div class="muted small">${esc(lastStats)}</div>` : ''}`];
  $('ia-host').textContent = ia.cloud && ia.cloud.name ? ia.cloud.name : ia.server;
  if (ia.cloud) { // um modelo da internet responde, e o do servidor é a reserva
    const { model, ready, why, search } = ia.cloud;
    const spare = !ia.ok ? `<span style="color:var(--err)">fora do ar</span><div class="muted small">${esc(ia.error)}</div>`
      : `${esc(ia.configuredModel || 'nenhuma')}<div class="muted small">${ia.loaded.some((m) => m.model === ia.configuredModel && m.state === 'ready') ? 'na GPU' : 'sobe quando precisar'}</div>`;
    setHTML($('card-ia'), `<div class="svc-top"><span class="svc-model">${esc(model)}</span><span class="pill ${ready ? 'ok' : 'err'}">${ready ? 'na internet' : 'parado'}</span></div>` + rowsHtml([
      !ready && ['Por quê', esc(why)],
      ready && search && !search.ready && ['Internet', `sem busca<div class="muted small">${esc(search.why)}</div>`],
      ['Reserva', spare],
      lastRow,
    ]) + (ia.ok && ia.loaded.some((m) => m.state !== 'stopped') ? cardActions(`<button data-acao="tirar-ia">${icon('eject')}Tirar a reserva da GPU</button>`) : ''));
  } else if (!ia.ok) {
    setHTML($('card-ia'), `<div class="svc-top"><span class="pill err">fora do ar</span></div><p class="muted small" style="margin:0">${esc(ia.error)}</p>`);
  } else {
    const active = ia.loaded.filter((m) => m.state !== 'stopped');
    const mine = active.some((m) => m.model === ia.configuredModel);
    const top = active.length
      ? active.map((m) => `<span class="svc-model">${esc(m.model)}</span><span class="pill ${m.state === 'ready' ? 'ok' : 'run'}">${m.state === 'ready' ? 'na GPU' : 'subindo'}</span>`).join('')
      : '<span class="svc-model muted">Nenhum modelo na GPU</span>';
    setHTML($('card-ia'), `<div class="svc-top">${top}</div>` + rowsHtml([
      ['Modelo do bot', `${esc(ia.configuredModel || '(AI_MODEL vazio)')}${!mine && ia.configuredModel ? '<div class="muted small">sobe no próximo pedido</div>' : ''}`],
      ia.unloadAt && ['Sai da GPU', `em ~${dur(ia.unloadAt - now).replace(/ \d+ s$/, '')} sem uso`],
      ia.unloadedForMedia && !mine && ['Por quê', 'saiu para gerar mídia e volta quando a fila esvaziar'],
      lastRow,
    ]) + (active.length ? cardActions(`<button data-acao="tirar-ia">${icon('eject')}Tirar da GPU</button>`) : ''));
  }

  const c = st.comfy;
  $('comfy-host').textContent = c.server;
  if (!c.ok) {
    setHTML($('card-comfy'), `<div class="svc-top"><span class="pill err">fora do ar</span></div><p class="muted small" style="margin:0 0 6px">${esc(c.error)}</p><p class="muted small" style="margin:0">Sem ele, !Meme, !Figurinha, !Video e !Musica avisam o grupo até voltar.</p>`);
  } else {
    const q = c.queue;
    const run = q ? q.running.bot + q.running.others : 0;
    const pend = q ? q.pending.bot + q.pending.others : 0;
    const others = q ? q.running.others + q.pending.others : 0;
    setHTML($('card-comfy'),
      `<div class="svc-top"><span class="pill ${run ? 'run' : 'ok'}">${run ? 'gerando' : 'no ar'}</span><span class="muted small">v${esc(c.version || '?')}</span></div>` +
      rowsHtml([
        ['Fila dele', q ? `${run ? `${run} gerando` : 'parada'}${pend ? ` · ${pend} esperando` : ''}` : '—'],
        others && ['De fora do bot', `<span style="color:var(--warn)">${others} pedido(s)</span>`],
        c.gpu && ['VRAM reservada', `${gb(c.gpu.vramComfy || 0)} GB`],
        ['Usado por', '!Meme, !Figurinha, !Video e !Musica'],
      ]) + cardActions(`<button data-acao="liberar-comfy">${icon('eject')}Liberar a VRAM</button>`));
  }
}

// --- fila da GPU
const cardActions = (html) => `<div class="card-actions">${html}</div>`;
function renderQueue(st) {
  const items = [];
  const job = st.controls.comfyJob;
  st.queue.running.forEach((r) => items.push(queueItem(r, 'now', job)));
  st.queue.waiting.forEach((r, i) => items.push(queueItem(r, i + 1, job)));
  let html = items.length ? items.join('') : '<div class="empty">Fila vazia. O próximo pedido de IA começa na hora.</div>';
  if (st.active.length) {
    html += `<div class="muted small" style="margin-top:10px">Respondendo fora da fila: ${st.active.map((r) => `${esc(r.command)} (${esc(r.user || '?')})`).join(', ')}</div>`;
  }
  setHTML($('queue'), html);
}

function queueItem(r, pos, job) {
  const isNow = pos === 'now';
  const what = `${r.command} de ${r.user || (r.system ? 'bot' : '?')}`;
  let act = '<span></span>';
  if (!isNow) act = `<button class="ghost small danger q-act" data-acao="cancelar" data-rid="${esc(r.id)}" data-what="${esc(what)}" aria-label="${esc(`Cancelar ${what}`)}">${icon('x')}<span>Cancelar</span></button>`;
  else if (job != null && job === r.id) act = `<button class="ghost small danger q-act" data-acao="interromper" data-rid="${esc(r.id)}" data-what="${esc(what)}" aria-label="${esc(`Interromper ${what}`)}">${icon('stop')}<span>Interromper</span></button>`;
  const time = isNow
    ? `<div class="small">${esc(r.stage || 'na GPU')}</div><div class="muted small">${since(r.gpu.startedAt)} na GPU</div>`
    : `<div class="muted small">esperando há ${since(r.gpu.queuedAt)}</div>`;
  return `<div class="queue-item" data-id="${esc(r.id)}">` +
    `<div class="queue-pos ${isNow ? 'now' : ''}">${isNow ? '<span class="spin sm"></span>' : pos}</div>` +
    `<div style="min-width:0"><div><span class="cmd">${esc(r.command)}</span> <span class="muted">· ${esc(r.user || (r.system ? 'bot' : '?'))}${r.chat ? ` · ${esc(r.chat)}` : ''}</span></div>` +
    (r.args ? `<div class="args small">${esc(r.args)}</div>` : '') + `</div>` +
    `<div style="text-align:right">${time}</div>${act}</div>`;
}

// --- botões de controle (cartões e fila): confirmam antes e mostram o que o bot respondeu
const ACTIONS = {
  reconectar: { title: 'Reconectar o WhatsApp?', text: 'O bot fecha e abre a conexão de novo. Leva uns 30 segundos; mensagens que chegarem nesse meio-tempo podem ficar sem resposta.', ok: 'Reconectar' },
  reiniciar: { title: 'Reiniciar o bot?', text: 'O bot fecha tudo e liga de novo em uns 15 segundos. Pedidos em andamento se perdem.', ok: 'Reiniciar', danger: true },
  'tirar-ia': { title: 'Tirar a IA de texto da GPU?', text: 'Libera a VRAM agora. O próximo comando de IA carrega o modelo de novo e por isso demora mais.', ok: 'Tirar da GPU' },
  'liberar-comfy': { title: 'Liberar a VRAM do ComfyUI?', text: 'O ComfyUI descarrega os modelos de imagem, música e vídeo. A próxima mídia demora mais para começar.', ok: 'Liberar' },
  cancelar: { title: 'Cancelar o pedido {o}?', text: 'Ele sai da fila. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.', ok: 'Cancelar o pedido', cancel: 'Voltar', danger: true },
  interromper: { title: 'Interromper {o}?', text: 'O ComfyUI para o que está gerando agora. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.', ok: 'Interromper', cancel: 'Voltar', danger: true },
};

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-acao]');
  if (!b || b.disabled) return;
  const a = ACTIONS[b.dataset.acao];
  if (!a || !(await confirmDlg({ ...a, title: a.title.replace('{o}', b.dataset.what || '') }))) return;
  b.disabled = true;
  try {
    const r = await api('/api/controle', { acao: b.dataset.acao, id: b.dataset.rid ? Number(b.dataset.rid) : undefined });
    toast(r.message, false, 6000);
  } catch (err) { toast(err.message, true); }
  b.disabled = false;
  loadState();
});

// --- hoje: pedidos por hora e por comando
function renderToday(t) {
  const byHour = t.byHour || [];
  const max = Math.max(1, ...byHour);
  const cols = byHour.map((n, h) => {
    const label = `${h}h: ${n} pedido${n === 1 ? '' : 's'}`;
    return `<div class="hcol${h === t.hour ? ' now' : ''}${h > t.hour ? ' future' : ''}" tabindex="0" data-tip="${label}" aria-label="${label}">` +
      `<span style="height:${n ? Math.max(5, (n / max) * 100).toFixed(1) : 0}%"></span></div>`;
  }).join('');
  const top = Object.entries(t.byCommand).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const most = top.length ? top[0][1] : 1;
  const list = top.length
    ? `<div class="barlist">${top.map(([k, n]) => `<span class="bl-name">${esc(k)}</span><span class="bl-track"><span style="width:${((n / most) * 100).toFixed(1)}%"></span></span><b>${num(n)}</b>`).join('')}</div>`
    : '<div class="empty" style="padding-bottom:0">Nenhum pedido hoje ainda.</div>';
  setHTML($('today'),
    `<div class="section-label"><span>Pedidos por hora</span><span>pico: ${num(Math.max(0, ...byHour))}</span></div>` +
    `<div class="hours" role="img" aria-label="Pedidos por hora hoje">${cols}</div>` +
    `<div class="haxis"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>` +
    `<div class="section-label" style="margin-top:18px"><span>Por comando</span></div>${list}`);
}
