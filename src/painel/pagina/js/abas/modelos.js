/** Aba Modelos: o modelo e os ajustes de cada tarefa. */
import { $, cap, esc, fold, icon, num, plural, setHTML } from '../base.js';
import { addTab, markDirty, tab } from '../menu.js';
import { toast } from '../pecas.js';
import { api } from '../api.js';
import { lastState, loadState, stateRead } from '../estado.js';
import { sourceText } from '../config.js';

addTab('modelos', {
  title: 'Modelos', desc: 'O modelo e os ajustes que o bot usa em cada tarefa.',
  load: loadModels, every: 2, unsaved: () => modelChanges().length,
  owns: (key) => MKEYS.includes(key), reset: (key) => ($('mdlg').open ? resetModel(key) : saveModels({ [key]: null })),
});

stateRead.on(() => { if (tab === 'modelos') renderModelInfo(); }); // o que está na GPU muda

// ajustes que ficam na gaveta de cada tarefa, abaixo do modelo; `row` é como aparecem na linha da tarefa
const TASK_OPTS = {
  IMAGE_ASPECT_RATIO: { task: 'IMAGE_MODEL', name: 'Formato do !Meme', help: 'Com foto, o meme segue o formato da foto. A figurinha é sempre quadrada.', row: (label) => label.toLowerCase() },
  MUSICA_DURATION_SEC: { task: 'MUSIC_MODEL', name: 'Duração', help: 'Automática: o bot calcula pelo ritmo e pela letra. No MiniMax é o tempo máximo: ele para quando a letra acaba. O jingle tem sempre uns 22 s.', row: (label) => (/^\d/.test(label) ? label : `duração ${label.toLowerCase()}`) },
  VIDEO_FORMAT: { task: 'VIDEO_FAST_MODE', name: 'Formato', help: 'Com foto, o vídeo segue o formato da foto.', row: (label) => label.toLowerCase() },
  VIDEO_DURATION_SEC: { task: 'VIDEO_FAST_MODE', name: 'Duração em segundos', help: 'Vale também para o vídeo com foto. Acima de 5 s são dois trechos emendados, e demora mais.', row: (label) => `${label} s` },
};

const MKEYS = ['AI_MODEL', 'AI_TEMPERATURE', 'AI_REASONING', 'AI_MAX_TOKENS', 'AI_TIMEOUT_MS', 'AI_WARMUP_AFTER_MEDIA', 'IMAGE_MODEL', 'MUSIC_MODEL', 'VIDEO_FAST_MODE', 'VIDEO_PHOTO_MODEL', ...Object.keys(TASK_OPTS)];
const VIDEO_SPEED = [
  { value: 'true', label: 'Rápido', help: '4 passos, ~1 min a cada 5 s' },
  { value: 'false', label: 'Qualidade', help: '20 passos, ~7 min a cada 5 s' },
];
// uma linha da lista por tarefa; as opções de cada uma ficam na gaveta (#mdlg)
const MODEL_TASKS = {
  AI_MODEL: { icon: 'sparkles', name: 'Texto', use: 'Todos os comandos de IA', title: 'Modelo de texto', note: 'Ao salvar com a fila da GPU vazia, o bot já carrega o novo modelo.' },
  IMAGE_MODEL: { icon: 'image', name: 'Imagem', use: '!Meme e !Figurinha', title: 'Imagem', note: 'Usado quando quem pede não escolhe outro na mensagem, como em !Meme rapido.' },
  MUSIC_MODEL: { icon: 'music', name: 'Música', use: '!Musica', title: 'Música', note: 'Usado quando quem pede não escolhe outro na mensagem, como em !Musica hq.' },
  VIDEO_FAST_MODE: { icon: 'video', name: 'Vídeo', use: '!Video', title: 'Vídeo', note: 'Usado quando quem pede não escolhe outro na mensagem, como em !Video hq.' },
  VIDEO_PHOTO_MODEL: { icon: 'video', name: 'Vídeo com foto', use: '!Video com foto', title: 'Modelo de vídeo com foto', note: '' },
};

let mods = null; // o que está valendo no bot
let mdraft = null; // o que está sendo editado
function modelChanges() {
  if (!mods || !mdraft) return [];
  return MKEYS.filter((k) => hasOpt(k) && String(mdraft[k]).trim() !== String(mods.values[k]));
}

/** O bot que está rodando pode ser mais antigo que esta página: o que ele não conhece não aparece. */
const hasOpt = (key) => mods.values[key] !== undefined;
const taskOpts = (task) => Object.keys(TASK_OPTS).filter((k) => TASK_OPTS[k].task === task && hasOpt(k));
/** As escolhas de um ajuste. Um valor do .env fora da lista também aparece: "16:9 (Widescreen)" → 16:9 */
function optChoices(key) {
  const list = mods.choices[key], v = mods.values[key];
  return list.some((c) => c.value === v) ? list : [...list, { value: v, label: /^\d+$/.test(v) ? `${v} s` : v.replace(/ \(.*/, '') }];
}

const optRow = (key) => TASK_OPTS[key].row((optChoices(key).find((c) => c.value === mdraft[key]) || { label: mdraft[key] }).label);
async function loadModels() {
  try {
    const m = await api('/api/modelos');
    const keep = modelChanges().length > 0;
    mods = m;
    if (!keep) mdraft = { ...m.values };
    $('mod-error').innerHTML = '';
    renderModels();
  } catch (err) { $('mod-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

/** As opções de uma tarefa: [{ value, label, sub, bad }]. O valor em vigor aparece mesmo fora da lista. */
function modelOptions(key) {
  let list;
  if (key === 'AI_MODEL') {
    list = mods.text.models.map((m) => ({
      value: m.id, label: m.id,
      sub: cap([m.context && `contexto de ${Math.round(m.context / 1024)} mil tokens`, m.reasoning && 'raciocina', m.vision && 'vê imagens'].filter(Boolean).join(' · ')),
    }));
  } else list = (key === 'VIDEO_FAST_MODE' ? VIDEO_SPEED : mods.choices[key]).map((c) => ({ value: c.value, label: c.label, sub: cap(c.help) }));
  const out = [mods.values[key], mdraft[key]].filter((v, i, a) => v && a.indexOf(v) === i && !list.some((o) => o.value === v));
  const why = key !== 'AI_MODEL' ? 'Valor do .env, fora da lista' : mods.text.ok ? 'Não está no servidor de IA' : 'Não consegui ler os modelos do servidor';
  return [...out.map((v) => ({ value: v, label: v, sub: why, bad: true })), ...list];
}

/** Se o modelo de texto está na GPU agora (do /api/estado). O llama-swap já o lista enquanto ele sobe. */
function gpuPill(key, value) {
  if (key !== 'AI_MODEL' || !lastState || !lastState.ai || !lastState.ai.ok) return '';
  const entry = lastState.ai.loaded.find((x) => x.model === value && x.state !== 'stopped');
  return !entry ? '' : entry.state === 'ready' ? '<span class="pill ok">na GPU</span>' : '<span class="pill run">subindo…</span>';
}

function renderModels() {
  if (!mods) return;
  for (const k of MKEYS) { const el = $(`src-${k}`); if (el && hasOpt(k)) el.innerHTML = sourceText(k, mods.options); }
  $('row-AI_REASONING').hidden = !hasOpt('AI_REASONING');
  $('opt-AI_REASONING').checked = mdraft.AI_REASONING === 'true';
  $('mod-hosts').textContent = `IA de texto em ${mods.text.server} · imagem, música e vídeo em ${mods.comfyServer}`;
  $('opt-AI_TEMPERATURE').value = mdraft.AI_TEMPERATURE;
  $('rng-AI_TEMPERATURE').value = mdraft.AI_TEMPERATURE;
  $('opt-AI_MAX_TOKENS').value = mdraft.AI_MAX_TOKENS;
  $('opt-AI_TIMEOUT_MS').value = String(mdraft.AI_TIMEOUT_MS).trim() === '' ? '' : Math.round(Number(mdraft.AI_TIMEOUT_MS) / 1000);
  $('opt-AI_WARMUP_AFTER_MEDIA').checked = mdraft.AI_WARMUP_AFTER_MEDIA === 'true';
  renderModelInfo();
  updateModelBar();
  if ($('mdlg').open) renderModelDlg();
}

/** As linhas "uma por tarefa", com o modelo escolhido; roda também a cada leitura do estado (a GPU muda). */
function renderModelInfo() {
  if (!mods) return;
  const changed = modelChanges();
  const focused = document.activeElement && $('mod-list').contains(document.activeElement) ? document.activeElement.closest('[data-task]').dataset.task : '';
  setHTML($('mod-list'), Object.entries(MODEL_TASKS).map(([key, t]) => {
    const o = modelOptions(key).find((x) => x.value === mdraft[key]) || { label: 'Nenhum', sub: 'Escolha um modelo', bad: true };
    const opts = taskOpts(key), sub = [o.sub, ...opts.map(optRow)].filter(Boolean).join(' · ');
    return `<div class="grp mrow" data-task="${key}"><span class="kd-tile">${icon(t.icon)}</span>` +
      `<div class="mrow-what"><button type="button" class="grp-open" data-act="open" aria-label="${esc(`${t.name}, ${o.label}, trocar`)}">${t.name}</button><div class="grp-sub">${t.use}</div></div>` +
      `<div class="mrow-now"><div class="grp-name"><span title="${esc(o.label)}">${esc(o.label)}</span>${[key, ...opts].some((k) => changed.includes(k)) ? '<i title="alterado, falta salvar"></i>' : ''}${gpuPill(key, mdraft[key])}</div>` +
      `<div class="grp-sub ${o.bad ? 'bad' : ''}" title="${esc(sub)}">${esc(sub)}</div></div>${icon('right')}</div>`;
  }).join(''));
  if (focused) $('mod-list').querySelector(`[data-task="${focused}"] button`).focus();
  if ($('mdlg').open) renderModelList();
}

function updateModelBar() {
  const n = modelChanges().length;
  $('savebar-modelos').hidden = !n;
  $('savebar-modelos-text').textContent = `${plural(n, 'opção alterada', 'opções alteradas')} · falta salvar`;
  markDirty('modelos', n);
}

$('mod-list').addEventListener('click', (ev) => { const row = ev.target.closest('[data-task]'); if (row) openModelTask(row.dataset.task); });
$('view-modelos').addEventListener('input', (ev) => {
  const el = ev.target;
  if (!mdraft) return;
  const key = el.id === 'rng-AI_TEMPERATURE' ? 'AI_TEMPERATURE' : el.id && el.id.startsWith('opt-') ? el.id.slice(4) : '';
  if (!MKEYS.includes(key)) return;
  if (key === 'AI_TIMEOUT_MS') mdraft[key] = el.value.trim() === '' ? '' : String(Math.round(Number(el.value) * 1000)); // a tela mostra segundos
  else mdraft[key] = el.type === 'checkbox' ? String(el.checked) : el.value;
  if (key === 'AI_TEMPERATURE') $(el.type === 'range' ? 'opt-AI_TEMPERATURE' : 'rng-AI_TEMPERATURE').value = el.value;
  updateModelBar();
});

const modelFail = (why) => toast(`Não salvei: ${why}`, true);
async function saveModels(changes, onFail = modelFail) {
  try {
    const m = await api('/api/config', { changes, view: 'modelos' });
    // "voltar ao .env" salva uma opção só: o que ainda não foi salvo nas outras continua escolhido
    const unsaved = modelChanges().filter((k) => !(k in changes)).map((k) => [k, mdraft[k]]);
    mods = m; mdraft = { ...m.values, ...Object.fromEntries(unsaved) };
    renderModels();
    toast(m.preloading ? `Salvo. Carregando ${m.values.AI_MODEL} na GPU…` : 'Salvo. Já está valendo no bot.');
    if (m.preloading) setTimeout(() => { if (tab === 'modelos') loadState(); }, 1500);
    return true;
  } catch (err) { onFail(err.message); return false; }
}

async function saveModelDraft(onFail) {
  const changes = {};
  for (const k of modelChanges()) changes[k] = String(mdraft[k]).trim();
  return Object.keys(changes).length ? saveModels(changes, onFail) : true;
}

$('m-save').addEventListener('click', () => saveModelDraft());
$('m-discard').addEventListener('click', () => { mdraft = { ...mods.values }; renderModels(); });

// --- gaveta de uma tarefa: escolher o modelo. Com muitos, tem busca e a lista vem por família
const MODELS_FLAT = 8; // até aqui, a lista vem direta: sem busca e sem famílias
const NOT_CHAT = /embed|rerank|whisper|(^|[-_./:])(tts|stt|bge|clip|mmproj)([-_./:\d]|$)/i;
let md = null; // { key, pins: em uso e escolhido quando a gaveta abriu, msg, err }
const modelPins = (key) => [mods.values[key], mdraft[key]].filter((v, i, a) => v && a.indexOf(v) === i);
function openModelTask(key) {
  md = { key, pins: modelPins(key), msg: '', err: false };
  renderModelDlg();
  $('mdlg').showModal();
  $('md-body').scrollTop = 0;
  if (key === 'AI_MODEL') loadModels(); // um modelo recém-instalado no servidor já aparece
}

/** [título, opções] de cada parte da lista: o modelo atual, depois as famílias (qwen, llama…) em ordem. */
function modelGroups(key) {
  const list = modelOptions(key);
  if (list.length <= MODELS_FLAT) return [['', list]];
  const groups = new Map(), byName = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true });
  const rest = list.filter((o) => !md.pins.includes(o.value)).sort((a, b) => byName(a.label, b.label));
  const family = (o) => (NOT_CHAT.test(o.label) ? '~' : ((/^[a-z]+/i.exec(o.label.split('/').pop()) || [''])[0]).toLowerCase());
  for (const o of rest) { const f = family(o); groups.set(f, [...(groups.get(f) || []), o]); }
  const notChat = groups.get('~') || [];
  groups.delete('~');
  const big = [...groups].filter(([f, items]) => f && items.length > 1).sort((a, b) => byName(a[0], b[0]));
  const alone = [...groups].filter(([f, items]) => !f || items.length === 1).flatMap(([, items]) => items).sort((a, b) => byName(a.label, b.label));
  return [[md.pins.length > 1 ? 'Atual e escolhido' : 'Atual', list.filter((o) => md.pins.includes(o.value))], ...big.map(([f, items]) => [/^[^aeiouy]{2,4}$/.test(f) ? f.toUpperCase() : cap(f), items]), // gpt → GPT, gemma → Gemma
    [big.length ? 'Outros' : 'Modelos', alone], ['Pelo nome, não são de conversa', notChat]].filter(([, items]) => items.length);
}

function renderModelDlg() {
  const t = MODEL_TASKS[md.key], many = modelOptions(md.key).length > MODELS_FLAT;
  const where = md.key === 'AI_MODEL' ? mods.text.server : mods.comfyServer;
  setHTML($('md-head'), `<span class="kd-tile">${icon(t.icon)}</span><div class="grp-main"><div class="dlg-title" id="md-title">${t.title}</div><div class="grp-sub">${esc(`${t.use} · ${where}`)}</div></div>`);
  const q = $('md-q') ? $('md-q').value : '', typing = !!$('md-q') && document.activeElement === $('md-q');
  $('md-body').innerHTML = (t.note ? `<p class="kd-note md-note">${t.note}</p>` : '') + `<div class="source muted">${sourceText(md.key, mods.options)}</div>` +
    (md.key === 'AI_MODEL' && !mods.text.ok ? `<div class="notice err small" style="margin:12px 0 0">Não consegui ler os modelos do servidor: ${esc(mods.text.error)}</div>` : '') +
    (many ? `<div class="gd-tools"><label class="search">${icon('search')}<input type="search" id="md-q" placeholder="Buscar entre ${num(modelOptions(md.key).length)} modelos" aria-label="Buscar modelo"></label></div>` : '') +
    `<div id="md-list" role="radiogroup" aria-label="${t.title}"></div><div class="empty" id="md-none" hidden>Nenhum modelo com esse nome.</div>` + taskOptsHTML(md.key);
  if (many) { $('md-q').value = q; if (typing) $('md-q').focus(); }
  renderModelList();
}

function taskOptsHTML(task) {
  const keys = taskOpts(task);
  return !keys.length ? '' : `<div class="mp-opts"><div class="mp-sec">Ajustes</div>${keys.map((k) => `<div class="option"><div class="text"><b>${TASK_OPTS[k].name}</b>` +
    `<div class="muted small">${TASK_OPTS[k].help}</div><div class="source muted">${sourceText(k, mods.options)}</div></div>` +
    `<div class="seg" role="group" aria-label="${TASK_OPTS[k].name}" data-opt="${k}">${optChoices(k).map((c) => `<button type="button" value="${esc(c.value)}" aria-pressed="${c.value === mdraft[k]}">${esc(c.label)}</button>`).join('')}</div></div>`).join('')}</div>`;
}

function renderModelList() {
  const box = $('md-list'), focused = box.contains(document.activeElement);
  setHTML(box, modelGroups(md.key).map(([title, items]) => `<div class="mp-group">${title ? `<div class="mp-sec">${esc(title)}<span class="n">${num(items.length)}</span></div>` : ''}` +
    items.map((o) => `<label class="mp" data-find="${esc(fold(`${o.label} ${o.sub}`))}"><input type="radio" name="md-pick" value="${esc(o.value)}"><span class="radio"></span>` +
      `<span class="grp-main"><b>${esc(o.label)}</b>${o.sub ? `<span class="grp-sub ${o.bad ? 'bad' : ''}">${esc(o.sub)}</span>` : ''}</span>` +
      `${String(mods.values[md.key]) === String(o.value) ? '<span class="badge use">em uso</span>' : ''}${gpuPill(md.key, o.value)}</label>`).join('') + `</div>`).join(''));
  for (const x of box.querySelectorAll('input')) x.checked = x.value === mdraft[md.key];
  if (focused && !box.contains(document.activeElement)) { const c = box.querySelector('input:checked'); if (c) c.focus({ preventScroll: true }); }
  syncModelDlg();
}

/** Busca e rodapé, sem redesenhar a lista. Cada palavra da busca pode estar em qualquer parte do nome. */
function syncModelDlg() {
  const words = $('md-q') ? fold($('md-q').value).split(/\s+/).filter(Boolean) : [];
  let found = 0;
  for (const g of $('md-list').querySelectorAll('.mp-group')) {
    let here = 0;
    for (const el of g.querySelectorAll('.mp')) { el.hidden = !words.every((w) => el.dataset.find.includes(w)); here += !el.hidden; }
    g.hidden = !here; found += here;
    const n = g.querySelector('.n'); if (n) n.textContent = num(here);
  }
  $('md-none').hidden = !!found;
  const swap = md.key === 'AI_MODEL' && mdraft.AI_MODEL !== mods.values.AI_MODEL;
  const msg = md.msg ? `<div class="gd-msg ${md.err ? 'err' : ''}" role="status">${esc(md.msg)}</div>`
    : swap ? `<div class="gd-msg note">Ao salvar, o bot passa a usar <b>${esc(mdraft.AI_MODEL)}</b>, que leva uns 10 a 30 s para subir na GPU.</div>` : '';
  setHTML($('md-foot'), `${msg}<span class="grow"></span><button type="button" data-act="close">Fechar</button><button type="button" class="primary" data-act="save" ${modelChanges().length ? '' : 'disabled'}>Salvar</button>`);
}

// o aviso da página fica atrás da gaveta: aqui, o resultado aparece no rodapé dela
function modelMsg(text, err = false) { md.msg = text; md.err = err; $('md-foot')._html = null; syncModelDlg(); }
async function resetModel(key) {
  if (!(await saveModels({ [key]: null }, (why) => modelMsg(`Não mudei: ${why}`, true)))) return;
  md.pins = modelPins(md.key);
  renderModelDlg();
  modelMsg('Voltou ao valor do .env. Já está valendo no bot.');
}

$('md-body').addEventListener('input', (ev) => {
  if (ev.target.id === 'md-q') return syncModelDlg();
  if (ev.target.name !== 'md-pick') return;
  mdraft[md.key] = ev.target.value; md.msg = '';
  renderModelInfo(); updateModelBar();
});

$('mdlg').addEventListener('click', async (ev) => {
  if (ev.target === $('mdlg')) return $('mdlg').close();
  const pick = ev.target.closest('[data-opt] button');
  if (pick) {
    mdraft[pick.parentElement.dataset.opt] = pick.value; md.msg = '';
    for (const x of pick.parentElement.children) x.setAttribute('aria-pressed', String(x === pick));
    renderModelInfo(); updateModelBar();
    return;
  }
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  if (b.dataset.act === 'close') return $('mdlg').close();
  b.disabled = true;
  if (await saveModelDraft((why) => modelMsg(`Não salvei: ${why}`, true))) $('mdlg').close();
});

$('md-close').addEventListener('click', () => $('mdlg').close());
$('mdlg').addEventListener('close', () => { // o foco volta para a tarefa na lista (que foi redesenhada)
  const el = md && $('mod-list').querySelector(`[data-task="${md.key}"] button`);
  if (el) el.focus({ preventScroll: true });
});
