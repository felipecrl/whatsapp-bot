/** Aba Conectores: os serviços da internet. Aqui, os que o bot consulta; os de IA ficam no conectores-ia.js. */
import { $, esc, fold, icon, num, plural, setHTML } from '../base.js';
import { addTab } from '../menu.js';
import { confirmDlg, groupAvatar, membersText, toast } from '../pecas.js';
import { api } from '../api.js';
import { loadServices } from './conectores-ia.js';

addTab('conectores', {
  title: 'Conectores', desc: 'Serviços da internet que o bot usa para responder melhor.',
  load: loadConnectors, refresh: () => loadConnectors(true), every: 5,
});

let conns = null; // { connectors, groups, maxTools }
let cd = null; // gaveta aberta: { id, on, some, picked, tools, found, busy, msg, err }
const connOf = (id) => conns.connectors.find((c) => c.id === id);
async function loadConnectors(quiet) {
  loadServices(quiet);
  try {
    conns = await api('/api/conectores');
    $('cn-error').innerHTML = '';
    renderConnectors();
  } catch (err) {
    if (quiet && conns) return;
    // a página é lida do disco a cada abertura: depois de atualizar, ela pode ser mais nova que o bot
    $('cn-error').innerHTML = `<div class="notice err">${err.message === 'rota desconhecida' ? 'Reinicie o bot para usar esta aba.' : esc(err.message)}</div>`;
  }
}

function connPill(c) {
  if (!c.on) return '';
  if (c.last && c.last.error) return '<span class="pill err">com problema</span>';
  return c.last ? '<span class="pill ok">funcionando</span>' : '<span class="pill ok">ligado</span>';
}

const connUse = (c) => (c.monthlyFree ? `${num(c.usage.cost)} de ${num(c.monthlyFree)} ${c.unit} no mês` : plural(c.usage.calls, 'uso no mês', 'usos no mês'));
const connHelp = (c) => (c.mcp ? `${c.site.replace(/^https?:\/\//, '')} · ${plural(c.mcp.use.length, 'ferramenta marcada', 'ferramentas marcadas')} de ${num(c.mcp.tools.length)}` : c.help);
function renderConnectors() {
  $('cn-card').hidden = false;
  $('cn-search').hidden = conns.connectors.length <= 8;
  const q = $('cn-search').hidden ? '' : fold($('cn-q').value.trim());
  const shown = conns.connectors.filter((c) => fold(`${c.name} ${c.site}`).includes(q));
  setHTML($('cn-list'), !shown.length ? '<div class="empty">Nenhum serviço com esse nome.</div>' : shown.map((c) => `<div class="grp" data-conn="${esc(c.id)}"><span class="cn-ic">${icon(c.mcp ? 'plug' : 'globe')}</span>` +
    `<div class="grp-main"><button type="button" class="grp-open" data-act="open"><span class="grp-name"><span>${esc(c.name)}</span>${connPill(c)}</span></button>` +
    `<div class="grp-sub">${esc(connHelp(c))}${c.mcp ? '' : ` Usado no ${esc(c.usedBy.join(', '))}.`}</div></div>` +
    `${c.on ? `<span class="cn-use">${connUse(c)}</span>` : ''}` +
    `<label class="switch"><input type="checkbox" data-act="on" aria-label="Ligar o ${esc(c.name)}" ${c.on ? 'checked' : ''}><span></span></label>${icon('right')}</div>`).join(''));
}

$('cn-list').addEventListener('click', (ev) => { if (ev.target.closest('[data-act=open]')) openConnector(ev.target.closest('[data-conn]').dataset.conn); });
$('cn-list').addEventListener('change', async (ev) => {
  const el = ev.target, c = connOf(el.closest('[data-conn]').dataset.conn), on = el.checked;
  const go = !on || await confirmDlg({ title: `Ligar o ${c.name}?`, text: `O que sai do bot para o serviço: ${c.sends.charAt(0).toLowerCase()}${c.sends.slice(1)}`, ok: 'Ligar' });
  try {
    if (go) { conns = await api('/api/conectores', { id: c.id, on }); toast(on ? `${c.name} ligado.` : `${c.name} desligado.`); }
  } catch (err) { toast(err.message, true); }
  $('cn-list')._html = null; // o botão volta para o que está valendo
  renderConnectors();
});

$('cn-q').addEventListener('input', renderConnectors);

// ----- Adicionar um serviço MCP -----
const IDEAS = [
  { name: 'Voos', by: 'Kiwi.com', url: 'https://mcp.kiwi.com' },
  { name: 'Hotéis', by: 'Trivago', url: 'https://mcp.trivago.com/mcp' },
  { name: 'Previsão do tempo', by: 'Sidetrip, com dados do Open-Meteo', url: 'https://demo-weather.sidetrip.ai/mcp' },
];
$('ad-ideas').innerHTML = IDEAS.map((i, n) => `<button type="button" class="cn-idea" data-idea="${n}"><span class="grp-main"><b>${esc(i.name)}</b><span class="grp-sub">${esc(i.by)}</span></span><span class="link small">Preencher</span></button>`).join('');
$('cn-add').addEventListener('click', () => { $('ad-form').reset(); $('ad-msg').textContent = ''; $('adlg').showModal(); });
$('adlg').addEventListener('click', (ev) => {
  if (ev.target === $('adlg') || ev.target.closest('[data-act=close]')) return $('adlg').close();
  const b = ev.target.closest('[data-idea]'); if (!b) return;
  const idea = IDEAS[b.dataset.idea];
  $('ad-url').value = idea.url; $('ad-name').value = idea.name; $('ad-key').value = ''; $('ad-msg').textContent = '';
  $('ad-go').focus();
});

$('adlg').addEventListener('close', () => { $('ad-key').value = ''; });
$('ad-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const go = $('ad-go'); if (go.disabled) return;
  go.disabled = true; go.textContent = 'Conectando…'; $('ad-msg').textContent = '';
  try {
    conns = await api('/api/conectores/adicionar', { url: $('ad-url').value, name: $('ad-name').value, key: $('ad-key').value, header: $('ad-header').value });
    $('adlg').close();
    renderConnectors();
    openConnector(conns.added, 'Conectado. Confira as ferramentas, ligue e salve.');
  } catch (err) { $('ad-msg').textContent = err.message === 'rota desconhecida' ? 'Reinicie o bot para adicionar serviços.' : `Não deu: ${err.message}`; }
  go.disabled = false; go.textContent = 'Conectar';
});

function openConnector(id, msg = '') {
  const c = connOf(id);
  cd = { id, on: c.on, some: !!c.groups, picked: new Set(c.groups || []), tools: c.mcp && new Set(c.mcp.use), found: null, busy: false, msg, err: false };
  renderConnDlg();
  $('cdlg').showModal();
  $('cd-body').scrollTop = 0;
}

const TOOL_NOTE = { 'nao-diz': 'O serviço não informa se ela altera alguma coisa. ', altera: 'Altera coisas no serviço, por isso o bot não usa. ' };
/** A lista de ferramentas de um serviço MCP, para marcar as que a IA pode usar. */
function toolsSection(c) {
  const { tools } = c.mcp;
  return `<div class="dlg-section"><div class="section-label"><span><b>Ferramentas que a IA pode usar</b></span><span id="cd-tn"></span></div>` +
    (tools.length > 8 ? `<div class="gd-tools"><label class="search">${icon('search')}<input type="search" id="cd-tq" placeholder="Buscar" aria-label="Buscar ferramenta"></label></div>` : '') +
    tools.map((t) => `<label class="gp cn-tool ${t.kind === 'altera' ? 'no' : ''}" data-tfind="${esc(fold(`${t.title} ${t.name}`))}"><input type="checkbox" data-act="tool" data-id="${esc(t.name)}" ${cd.tools.has(t.name) ? 'checked' : ''} ${t.kind === 'altera' ? 'disabled' : ''}>` +
      `<span class="grp-main"><b>${esc(t.title)}</b><span class="grp-sub">${esc(TOOL_NOTE[t.kind] || '')}${esc(t.text)}</span></span></label>`).join('') + `</div>`;
}

const KEY_FROM = { painel: 'Chave salva no painel.', env: 'Usando a chave do .env.' };
function renderConnDlg() {
  const c = connOf(cd.id);
  setHTML($('cd-head'), `<span class="cn-ic">${icon(c.mcp ? 'plug' : 'globe')}</span><div class="grp-main"><div class="dlg-title" id="cd-title">${esc(c.name)}</div><div class="grp-sub">${esc(c.help)}</div></div>`);
  const typed = $('cd-key') ? $('cd-key').value : '', query = $('cd-query') ? $('cd-query').value : '';
  const choice = (value, title, sub) => `<label class="choice"><input type="radio" name="cd-where" value="${value}" ${(value === 'some') === cd.some ? 'checked' : ''}><span class="radio"></span>` +
    `<span class="choice-main"><span class="choice-title">${title}</span><span class="choice-sub">${sub}</span></span></label>`;
  const list = conns.groups.groups || [];
  const share = c.monthlyFree ? Math.min(1, c.usage.cost / c.monthlyFree) : 0;
  $('cd-body').innerHTML =
    (c.on && c.last && c.last.error ? `<div class="notice err">Na última vez não deu: ${esc(c.last.error)}. ${c.mcp ? 'Quando ele falha, o bot procura a resposta de outro jeito.' : 'Enquanto isso, o bot responde de memória.'}</div>` : '') +
    `<label class="gd-answer">Ligado<span class="switch"><input type="checkbox" id="cd-on" ${cd.on ? 'checked' : ''}><span></span></span></label>` +
    `<div class="muted small"><b>O que sai do bot:</b> ${esc(c.sends)}</div>` +
    (c.mcp ? toolsSection(c) : '') +
    `<div class="dlg-section"><label for="cd-key"><b>Chave de acesso</b></label>` +
      `<div class="cn-key"><input type="password" id="cd-key" autocomplete="off" spellcheck="false" placeholder="${c.key ? 'Cole aqui para trocar' : 'Cole a chave aqui'}"></div>` +
      `<div class="muted small">${c.key ? `${KEY_FROM[c.key]} ${c.key === 'painel' ? '<button type="button" class="link small danger" data-act="forget">Apagar</button>' : ''}` : esc(c.keyHelp)} ` +
      `<a href="${esc(c.site)}" target="_blank" rel="noopener noreferrer">Abrir o site</a></div></div>` +
    `<div class="dlg-section"><div style="margin-bottom:10px"><b>Onde vale</b></div><div class="choices two" role="radiogroup" aria-label="Onde vale">` +
      `${choice('all', 'Em todos os grupos', 'E nas conversas diretas, se estiverem liberadas.')}${choice('some', 'Só nos escolhidos', c.mcp ? 'Nos outros, a IA não usa este serviço.' : 'Nos outros, o bot responde de memória.')}</div>` +
      (cd.some ? (list.length
        ? `<div class="gd-tools"><label class="search">${icon('search')}<input type="search" id="cd-q" placeholder="Buscar" aria-label="Buscar grupo"></label></div>` +
          list.map((g) => `<label class="gp" data-find="${esc(fold(g.name))}"><input type="checkbox" data-act="pick" data-id="${esc(g.id.toLowerCase())}" ${cd.picked.has(g.id.toLowerCase()) ? 'checked' : ''}>${groupAvatar(g)}<span class="grp-main"><b>${esc(g.name)}</b><span class="grp-sub">${membersText(g)}</span></span></label>`).join('')
        : `<div class="empty">Não consegui listar os grupos agora${conns.groups.error ? `: ${esc(conns.groups.error)}` : ''}.</div>`) : '') + `</div>` +
    `<div class="dlg-section"><div class="section-label"><span>Uso neste mês: ${c.mcp ? plural(c.usage.calls, 'consulta', 'consultas') : plural(c.usage.calls, 'busca', 'buscas')}</span><span>${c.mcp ? '' : connUse(c)}</span></div>` +
      (c.monthlyFree ? `<div class="meter ${share >= 0.95 ? 'crit' : share >= 0.75 ? 'warn' : ''}"><span style="width:${(share * 100).toFixed(1)}%"></span></div>` : '') + `</div>` +
    `<div class="dlg-section"><label for="cd-query"><b>Testar</b></label><div class="cn-key"><input type="text" id="cd-query" maxlength="300" placeholder="${c.mcp ? 'Uma pergunta que ele saberia responder' : 'Ex.: quem foi o campeão brasileiro de 2026?'}"><button type="button" data-act="test">${c.mcp ? 'Testar' : 'Buscar'}</button></div><div id="cd-found"></div></div>` +
    (c.mcp ? `<div class="dlg-section cn-end"><button type="button" data-act="refresh">Atualizar ferramentas</button><button type="button" class="danger" data-act="remove">Remover serviço</button></div>` : '');
  $('cd-key').value = typed; $('cd-query').value = query;
  renderFound(); syncConnDlg();
}

function renderFound() {
  const el = $('cd-found'); if (!el) return;
  if (connOf(cd.id).mcp && !cd.busy && cd.found) {
    const p = cd.found.picked;
    el.innerHTML = !p ? '<div class="muted small">A IA não usaria este serviço para essa pergunta.</div>'
      : `<div class="small">A IA escolheu <b>${esc(p.title)}</b> com ${esc(Object.entries(p.args).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ') || 'nenhum dado')}.${p.failed ? ' O serviço não conseguiu responder:' : ' O serviço respondeu:'}</div><div class="cn-out small">${esc(p.text)}</div>`;
    return;
  }
  el.innerHTML = cd.busy ? `<div class="muted small"><span class="spin sm"></span> ${connOf(cd.id).mcp ? 'a IA está escolhendo…' : 'buscando…'}</div>`
    : !cd.found ? '' : cd.found.length
      ? `<ul class="cn-found">${cd.found.map((r) => `<li>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(r.title || r.site)}</b></a>` : `<b>${esc(r.title)}</b>`}<div class="muted small">${esc(r.site)}</div><div class="small">${esc(r.text)}</div></li>`).join('')}</ul>`
      : '<div class="muted small">Nenhum resultado para isso.</div>';
}

/** O que mudou na gaveta e ainda não foi salvo. */
function connChanges() {
  const c = connOf(cd.id), out = {};
  if (cd.on !== c.on) out.on = cd.on;
  if ($('cd-key').value.trim()) out.key = $('cd-key').value.trim();
  const now = cd.some ? [...cd.picked].sort() : null, was = c.groups ? [...c.groups].sort() : null;
  if (JSON.stringify(now) !== JSON.stringify(was)) out.groups = now;
  if (c.mcp && JSON.stringify([...cd.tools].sort()) !== JSON.stringify([...c.mcp.use].sort())) out.tools = [...cd.tools];
  return out;
}

function syncConnDlg() {
  const q = $('cd-q') ? fold($('cd-q').value.trim()) : '';
  for (const el of $('cd-body').querySelectorAll('[data-find]')) el.hidden = !!q && !el.dataset.find.includes(q);
  const tq = $('cd-tq') ? fold($('cd-tq').value.trim()) : '';
  for (const el of $('cd-body').querySelectorAll('[data-tfind]')) el.hidden = !!tq && !el.dataset.tfind.includes(tq);
  if ($('cd-tn')) $('cd-tn').textContent = `${num(cd.tools.size)} de ${num(connOf(cd.id).mcp.tools.length)}`;
  $('cd-foot').innerHTML = (cd.msg ? `<div class="gd-msg ${cd.err ? 'err' : ''}" role="status">${esc(cd.msg)}</div>` : '') +
    `<span class="grow"></span><button type="button" data-act="close">Fechar</button><button type="button" class="primary" data-act="save" ${Object.keys(connChanges()).length ? '' : 'disabled'}>Salvar</button>`;
}

/** Envia a mudança e redesenha a gaveta com o que ficou valendo. */
async function sendConn(changes, done) {
  try {
    conns = await api('/api/conectores', { id: cd.id, ...changes });
    const c = connOf(cd.id);
    if (changes.key !== undefined) $('cd-key').value = '';
    cd = { ...cd, on: c.on, some: !!c.groups, picked: new Set(c.groups || []), tools: c.mcp && new Set(c.mcp.use), msg: done, err: false };
    renderConnectors(); renderConnDlg();
  } catch (err) { cd.msg = `Não salvei: ${err.message}`; cd.err = true; syncConnDlg(); }
}

$('cd-body').addEventListener('input', (ev) => { if (['cd-key', 'cd-q', 'cd-tq'].includes(ev.target.id)) { cd.msg = ''; syncConnDlg(); } });
$('cd-body').addEventListener('change', (ev) => {
  const el = ev.target;
  cd.msg = '';
  if (el.id === 'cd-on') cd.on = el.checked;
  else if (el.name === 'cd-where') { cd.some = el.value === 'some'; renderConnDlg(); $('cd-body').querySelector('[name=cd-where]:checked').focus(); return; }
  else if (el.dataset.act === 'pick') { if (el.checked) cd.picked.add(el.dataset.id); else cd.picked.delete(el.dataset.id); }
  else if (el.dataset.act === 'tool') { if (el.checked) cd.tools.add(el.dataset.id); else cd.tools.delete(el.dataset.id); }
  else return;
  syncConnDlg();
});

$('cd-body').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'cd-query') testConn(); });
async function testConn() {
  const query = $('cd-query').value.trim();
  if (!query || cd.busy) return;
  const ch = connChanges();
  if (ch.key || ch.tools) { cd.msg = 'Salve antes de testar.'; cd.err = true; return syncConnDlg(); }
  const mine = cd;
  cd.busy = true; cd.msg = ''; renderFound(); syncConnDlg();
  let d = null, why = '';
  try { d = await api('/api/conectores/testar', { id: cd.id, query }); } catch (err) { why = err.message; }
  if (cd !== mine) return; // fechou ou trocou de conector no meio
  cd.busy = false; cd.found = !d ? null : d.found || { picked: d.picked };
  if (d) { conns = d; renderConnectors(); renderConnDlg(); } else { cd.msg = `O teste falhou: ${why}`; cd.err = true; renderFound(); syncConnDlg(); loadConnectors(true); }
}

$('cdlg').addEventListener('click', async (ev) => {
  if (ev.target === $('cdlg')) return $('cdlg').close();
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  if (b.dataset.act === 'close') $('cdlg').close();
  else if (b.dataset.act === 'test') testConn();
  else if (b.dataset.act === 'save') { b.disabled = true; await sendConn(connChanges(), 'Salvo. Já está valendo no bot.'); }
  else if (b.dataset.act === 'refresh') {
    b.disabled = true;
    const { id } = cd;
    try {
      conns = await api('/api/conectores/atualizar', { id });
      renderConnectors();
      if (cd && cd.id === id) { const { scrollTop } = $('cd-body'); cd = { ...cd, on: connOf(id).on, tools: new Set(connOf(id).mcp.use), msg: 'Ferramentas atualizadas.', err: false }; renderConnDlg(); $('cd-body').scrollTop = scrollTop; }
    } catch (err) { if (cd && cd.id === id) { cd.msg = `Não atualizei: ${err.message}`; cd.err = true; b.disabled = false; syncConnDlg(); } }
  } else if (b.dataset.act === 'remove') {
    const { id } = cd, { name } = connOf(id);
    if (!await confirmDlg({ title: `Remover ${name}?`, text: 'O serviço sai do bot, com a chave e as escolhas dele. Para voltar, é só adicionar de novo.', ok: 'Remover', danger: true })) return;
    try { conns = await api('/api/conectores/remover', { id }); $('cdlg').close(); renderConnectors(); toast(`${name} removido.`); } catch (err) { toast(err.message, true); }
  } else if (b.dataset.act === 'forget') {
    if (await confirmDlg({ title: 'Apagar a chave?', text: 'O bot deixa de usar esta chave agora. No site do serviço ela continua existindo.', ok: 'Apagar', danger: true })) await sendConn({ key: null }, 'Chave apagada.');
  }
});

$('cd-close').addEventListener('click', () => $('cdlg').close());
$('cdlg').addEventListener('close', () => { $('cd-body').innerHTML = ''; cd = null; });
