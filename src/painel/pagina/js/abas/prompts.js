/** Aba Prompts: a persona, a tarefa de cada comando de IA e o teste. */
import { $, clamp, dur, esc, icon, setHTML, syncClock } from '../base.js';
import { addTab, markDirty, tab } from '../menu.js';
import { confirmDlg, toast } from '../pecas.js';
import { api } from '../api.js';
import { aiText } from '../pedidos.js';

addTab('prompts', {
  title: 'Prompts', desc: 'O jeito do bot falar e a tarefa de cada comando de IA. Dá para testar antes de salvar.',
  load: loadPrompts, unsaved: () => dirtyPrompts().length,
});

const PR_GROUPS = ['Jeito do bot', 'Pesquisa e resumo', 'Zoeira', 'Utilidades', 'Jogos', 'Mídia'];
let prList = null, prSel = null, prMax = 20000, prBotModel = '';
let prModels = null; // o /api/modelos, para escolher o modelo do teste
const prDraft = {}; // chave → texto editado e ainda não salvo
const prSample = {}; // chave → mensagem de exemplo editada
let prTest = null; // o último teste (um por vez)
let prPersonaCmd = 'pesquisa'; // o comando usado no teste da persona
const prIsPersona = (p) => p.key === 'persona';
const prSampleKey = (p) => (prIsPersona(p) ? `persona:${prPersonaCmd}` : p.key);
const prOf = (key) => prList && prList.find((p) => p.key === key);
const prDirty = (key) => prDraft[key] !== undefined && prOf(key) && prDraft[key] !== prOf(key).text;
function dirtyPrompts() { return prList ? prList.filter((p) => prDirty(p.key)).map((p) => p.key) : []; }

async function loadPrompts() {
  try {
    const [d, m] = await Promise.all([api('/api/prompts'), api('/api/modelos').catch(() => null)]);
    applyPrompts(d);
    if (m) prModels = m;
    $('pr-error').innerHTML = '';
    if (!prSel || !prOf(prSel)) prSel = prList[0] && prList[0].key;
    renderPromptList(); renderPromptEditor();
  } catch (err) { $('pr-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

function applyPrompts(d) {
  prList = d.prompts; prMax = d.maxLength; prBotModel = d.model;
  for (const k of Object.keys(prDraft)) if (!prDirty(k)) delete prDraft[k];
}

function renderPromptList() {
  markDirty('prompts', dirtyPrompts().length);
  const groups = [...new Set([...PR_GROUPS, ...prList.map((p) => p.group)])];
  $('pr-list').innerHTML = groups.map((g) => {
    const items = prList.filter((p) => p.group === g);
    if (!items.length) return '';
    return `<div class="pr-group">${esc(g)}</div>` + items.map((p) => {
      const tag = prDirty(p.key) ? '<span class="tag warn">não salvo</span>' : p.source === 'painel' ? '<span class="tag edit">alterado</span>' : '';
      return `<button class="pr-item ${p.key === prSel ? 'active' : ''}" data-pr="${esc(p.key)}">${esc(p.label)}${tag}</button>`;
    }).join('');
  }).join('');
}

function prSourcePill(p) {
  if (p.source === 'painel') return '<span class="pill plain warn">alterado no painel</span>';
  if (p.source === 'env') return `<span class="pill plain">do .env (${esc(p.envVar)})</span>`;
  return '<span class="pill plain">padrão</span>';
}

/** Onde a persona do bot entra: nos comandos que falam com o grupo, antes do texto de cada um. */
function prPersonaHTML(p) {
  if (!prOf('persona')) return ''; // bot de antes da persona: ainda não reiniciou
  if (prIsPersona(p)) {
    const users = prList.filter((x) => x.persona);
    if (!users.length) return '';
    const links = users.map((x) => `<button class="link small" data-pr-go="${esc(x.key)}">${esc(x.label)}</button>`);
    return `<p class="muted small" style="margin:0 0 12px">Usada por ${links.slice(0, -1).join(', ')} e ${links[links.length - 1]}. Os outros comandos são técnicos e não mudam de jeito.</p>`;
  }
  return p.persona
    ? `<p class="muted small" style="margin:0 0 12px">A <button class="link small" data-pr-go="persona">Persona do bot</button> entra antes deste texto. Aqui fica só a tarefa do comando.</p>`
    : `<p class="muted small" style="margin:0 0 12px">Comando técnico: a persona do bot não entra aqui.</p>`;
}

/** As opções de modelo do teste: os do servidor e, por serviço, os da internet. */
function prModelOptions() {
  const opt = (id, label) => `<option value="${esc(id)}" ${id === prBotModel ? 'selected' : ''}>${esc(label)}${id === prBotModel ? ' · o do bot' : ''}</option>`;
  const local = prModels && prModels.text.ok ? prModels.text.models.map((m) => m.id) : [];
  const cloud = (prModels && prModels.cloud ? prModels.cloud.services : []).filter((s) => s.models.length);
  const known = local.includes(prBotModel) || cloud.some((s) => s.models.some((m) => `${s.id}/${m.id}` === prBotModel));
  return (known || !prBotModel ? '' : opt(prBotModel, prBotModel)) + local.map((id) => opt(id, id)).join('') +
    cloud.map((s) => `<optgroup label="${esc(s.name)}">${s.models.map((m) => opt(`${s.id}/${m.id}`, m.name)).join('')}</optgroup>`).join('');
}

function renderPromptEditor() {
  const p = prOf(prSel);
  if (!p) { $('pr-editor').innerHTML = '<div class="card empty">Nenhum prompt.</div>'; return; }
  const backTo = p.baseFromEnv ? 'voltar ao .env' : 'restaurar o padrão';
  const fields = p.json ? p.json.map((f) => `<span class="mono">"${esc(f)}"</span>`).join(', ') : '';
  const persona = prIsPersona(p);
  const tested = persona ? prOf(prPersonaCmd) || p : p; // de quem é a mensagem de exemplo
  $('pr-editor').innerHTML =
    `<div class="card flush">` +
    `<div class="card-head"><h2>${icon('prompt')}${esc(p.label)}</h2><span class="right">${prSourcePill(p)}</span></div>` +
    `<div class="card-body">` +
    `<p class="muted" style="margin:0 0 12px">${esc(p.help)}</p>` +
    prPersonaHTML(p) +
    (p.json ? `<div class="notice small">O bot lê a resposta como JSON, com ${fields}. Mantenha esses campos no prompt, senão o comando não entende a resposta.</div>` : '') +
    `<div class="editor">` +
    `<div class="editor-bar">${icon('code')}<span>Prompt do sistema</span><span style="margin-left:auto" id="pr-count"></span><div class="meter" id="pr-meter"><span></span></div></div>` +
    `<textarea id="pr-text" class="code" rows="16" spellcheck="false" aria-label="${esc(`Prompt: ${p.label}`)}"></textarea>` +
    `<div class="editor-foot">${icon('shield')}<span>As regras de segurança contra prompt injection entram sempre, depois deste texto.</span></div>` +
    `</div>` +
    (p.source === 'painel' ? `<details class="small" style="margin-top:12px"><summary>ver o texto ${p.baseFromEnv ? 'do .env' : 'padrão'}</summary><pre class="answer">${esc(p.base)}</pre></details>` : '') +
    `</div>` +
    `<div class="card-foot">` +
    (p.source === 'painel' ? `<button class="link small" id="pr-restore">${backTo}</button>` : '') +
    `<span><span class="kbd">⌘ S</span> salva</span>` +
    `<span style="margin-left:auto"></span><button id="pr-discard">Descartar</button><button class="primary" id="pr-save">Salvar</button>` +
    `</div>` +
    `</div>` +
    `<div class="card flush">` +
    `<div class="card-head"><h2>${icon('flask')}Testar</h2><span class="right">não gasta a cota de ninguém</span></div>` +
    `<div class="card-body">` +
    `<p class="muted small" style="margin:0 0 10px">${persona ? 'Manda a persona acima, mesmo sem salvar, junto com a tarefa de um comando.' : 'Manda o texto acima, mesmo sem salvar, com a mensagem de exemplo abaixo, no formato que o comando usa.'}</p>` +
    `<div class="composer"><textarea id="pr-sample" rows="3" aria-label="Mensagem de exemplo"></textarea>` +
    `<div class="composer-bar">` +
    (persona ? `<span>Comando</span><select id="pr-command" aria-label="Comando do teste">${prList.filter((x) => x.persona).map((x) => `<option value="${esc(x.key)}" ${x.key === prPersonaCmd ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` : '') +
    `<span>Modelo</span>` +
    `<select id="pr-model" aria-label="Modelo do teste">${prModelOptions()}</select>` +
    `<button class="primary" id="pr-test"></button></div></div>` +
    `<div id="pr-result"></div>` +
    `</div></div>`;
  $('pr-text').value = prDraft[p.key] !== undefined ? prDraft[p.key] : p.text;
  $('pr-sample').value = prSample[prSampleKey(p)] !== undefined ? prSample[prSampleKey(p)] : tested.sample;
  updatePromptState();
  renderTest();
}

function updatePromptState() {
  const p = prOf(prSel); if (!p || !$('pr-text')) return;
  const len = $('pr-text').value.length;
  const share = len / prMax;
  $('pr-count').innerHTML = `<span style="${len > prMax ? 'color:var(--err)' : ''}">${len.toLocaleString('pt-BR')} de ${prMax.toLocaleString('pt-BR')} caracteres</span>`;
  $('pr-meter').className = `meter ${share > 1 ? 'crit' : share >= 0.9 ? 'warn' : ''}`;
  $('pr-meter').firstChild.style.width = `${(clamp(share, 0, 1) * 100).toFixed(1)}%`;
  const dirty = prDirty(p.key);
  $('pr-save').disabled = !dirty;
  $('pr-discard').disabled = !dirty;
  const busy = prTest && (prTest.state === 'fila' || prTest.state === 'rodando');
  $('pr-test').disabled = !!busy;
  const label = busy ? '<span class="spin sm"></span><span>Testando…</span>' : `${icon('play')}<span>Testar</span>`;
  if ($('pr-test')._html !== label) { $('pr-test').innerHTML = label; $('pr-test')._html = label; }
}

$('pr-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-pr]'); if (!b) return;
  prSel = b.dataset.pr;
  renderPromptList(); renderPromptEditor();
});

$('pr-editor').addEventListener('input', (ev) => {
  if (ev.target.id === 'pr-text') {
    prDraft[prSel] = ev.target.value;
    updatePromptState();
    renderPromptList();
  } else if (ev.target.id === 'pr-sample') prSample[prSampleKey(prOf(prSel))] = ev.target.value;
});

$('pr-editor').addEventListener('change', (ev) => {
  if (ev.target.id !== 'pr-command') return;
  prPersonaCmd = ev.target.value; // cada comando tem a sua mensagem de exemplo
  const key = `persona:${prPersonaCmd}`;
  $('pr-sample').value = prSample[key] !== undefined ? prSample[key] : prOf(prPersonaCmd).sample;
});

$('pr-editor').addEventListener('keydown', (ev) => {
  if (ev.target.id === 'pr-text' && (ev.metaKey || ev.ctrlKey) && ev.key === 's') { ev.preventDefault(); savePrompt(); }
});

$('pr-editor').addEventListener('click', (ev) => {
  const el = ev.target.closest('button') || ev.target;
  const id = el.id;
  if (id === 'pr-save') savePrompt();
  else if (id === 'pr-discard') { delete prDraft[prSel]; renderPromptList(); renderPromptEditor(); }
  else if (id === 'pr-restore') restorePrompt();
  else if (id === 'pr-test') runPromptTest();
  else if (el.dataset && el.dataset.prGo) { prSel = el.dataset.prGo; renderPromptList(); renderPromptEditor(); }
  else if (el.dataset && el.dataset.showTest) { prSel = el.dataset.showTest; renderPromptList(); renderPromptEditor(); }
});

async function savePrompt() {
  const p = prOf(prSel); if (!p || !prDirty(p.key)) return;
  try {
    const d = await api('/api/prompts', { key: p.key, text: prDraft[p.key] });
    delete prDraft[p.key];
    applyPrompts(d);
    renderPromptList(); renderPromptEditor();
    toast(prOf(p.key).source === 'painel' ? (prIsPersona(p) ? 'Salvo. Os próximos pedidos já usam esta persona.' : `Salvo. O próximo ${p.label} já usa este prompt.`) : 'Igual ao padrão: voltou ao padrão.');
  } catch (err) { toast(`Não salvei: ${err.message}`, true); }
}

async function restorePrompt() {
  const p = prOf(prSel); if (!p) return;
  const what = p.baseFromEnv ? 'o texto do .env' : 'o texto padrão';
  if (!(await confirmDlg({ title: `Voltar ${prIsPersona(p) ? 'a persona do bot' : `o prompt do ${p.label}`} para ${what}?`, text: 'O texto salvo no painel é apagado.', ok: 'Voltar' }))) return;
  try {
    const d = await api('/api/prompts', { key: p.key, text: null });
    delete prDraft[p.key];
    applyPrompts(d);
    renderPromptList(); renderPromptEditor();
    toast('Pronto, voltou.');
  } catch (err) { toast(err.message, true); }
}

async function runPromptTest() {
  const p = prOf(prSel); if (!p) return;
  try {
    const d = await api('/api/prompts/testar', { key: p.key, text: $('pr-text').value, sample: $('pr-sample').value, model: $('pr-model').value, command: prIsPersona(p) ? prPersonaCmd : undefined });
    prTest = d.test;
    renderTest(); updatePromptState(); pollTest();
  } catch (err) { toast(err.message, true); }
}

function pollTest() {
  clearTimeout(pollTest.timer);
  if (!prTest || prTest.state === 'ok' || prTest.state === 'erro') return;
  pollTest.timer = setTimeout(async () => {
    try {
      const d = await api(`/api/prompts/teste?id=${prTest.id}`);
      syncClock(d.now);
      prTest = d.test;
    } catch { /* tenta de novo */ }
    if (tab === 'prompts') { renderTest(); updatePromptState(); }
    pollTest();
  }, 1000);
}

function renderTest() {
  const box = $('pr-result'); if (!box) return;
  const t = prTest;
  if (!t) { setHTML(box, ''); return; }
  const name = (key) => (prOf(key) || {}).label || key;
  const label = t.command ? `${name(t.key)} no ${name(t.command)}` : name(t.key);
  if (t.key !== prSel) {
    setHTML(box, `<p class="small muted" style="margin:12px 0 0">Último teste: ${esc(label)} (${t.state === 'ok' ? 'pronto' : t.state === 'erro' ? 'falhou' : 'em andamento'}). <button class="link small" data-show-test="${esc(t.key)}">ver</button></p>`);
    return;
  }
  const bot = `<span class="avatar bot">${icon('bot')}</span>`;
  let head, body = '';
  if (t.state === 'fila') {
    head = `<span class="pill run">na fila</span><span class="muted small">${t.position ? `${t.position}º da fila · ` : ''}esperando há <span data-since="${t.createdAt}"></span></span>`;
    body = `<div class="chat">${bot}<div class="bubble typing" aria-label="esperando"><i></i><i></i><i></i></div></div>`;
  } else if (t.state === 'rodando') {
    head = `<span class="pill run">gerando</span><span class="muted small">${esc(t.stage || t.model)} · <span data-since="${t.startedAt}"></span></span>`;
    body = `<div class="chat">${bot}<div class="bubble typing" aria-label="gerando"><i></i><i></i><i></i></div></div>`;
  } else if (t.state === 'ok') {
    const stats = [t.command && name(t.command), t.model, aiText(t.ai), t.startedAt ? dur(t.endedAt - t.startedAt) : ''].filter(Boolean).join(' · ');
    const json = t.json ? (t.json.ok ? '<span class="pill ok">JSON no formato certo</span>' : `<span class="pill err">${esc(t.json.error)}</span>`) : '';
    head = `<span class="pill ok">pronto</span>${json}<span class="muted small">${esc(stats)}</span>`;
    body = `<div class="chat">${bot}<div class="bubble ${t.json ? 'mono' : ''}">${esc(t.answer) || '<span class="muted">(resposta vazia)</span>'}</div></div>`;
  } else {
    head = `<span class="pill err">falhou</span><span class="small">${esc(t.error)}</span>`;
  }
  setHTML(box, `<div class="row" style="margin-top:14px">${head}</div>${body}`);
}
