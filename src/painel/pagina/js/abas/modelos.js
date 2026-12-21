/** Aba Modelos: o modelo e os ajustes de cada tarefa. */
import { $, cap, esc, fold, icon, num, plural, setHTML, usd } from '../base.js';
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

const CLOUD_KEYS = ['AI_CLOUD_MODEL', 'AI_CLOUD_LIMIT_USD', 'AI_CLOUD_SEARCH', 'AI_CLOUD_GROUP_MESSAGES'];
// As tarefas de mídia que um serviço da internet também faz: o tipo (no servidor), a opção, a unidade do preço e as frases
const MEDIA_TASKS = {
  IMAGE_MODEL: {
    kind: 'image', key: 'IMAGE_CLOUD_MODEL', unit: 'imagem', what: 'de imagem', photos: true, doing: 'desenhando', does: 'desenha',
    saves: 'o !Meme e a !Figurinha passam a ser desenhados pelo', hint: 'O Gemini, o GPT e o OpenRouter também desenham.',
  },
  MUSIC_MODEL: {
    kind: 'music', key: 'MUSIC_CLOUD_MODEL', unit: 'música', what: 'de música', doing: 'cantando', does: 'canta',
    saves: 'o !Musica passa a ser cantado pelo', hint: 'O Gemini também compõe, com o Lyria.',
  },
  // o vídeo é cobrado por segundo: o preço aparece para a duração escolhida
  VIDEO_FAST_MODE: {
    kind: 'video', key: 'VIDEO_CLOUD_MODEL', unit: 'vídeo', perSecond: true, what: 'de vídeo', doing: 'filmando', does: 'faz o vídeo',
    saves: 'o !Video passa a ser feito pelo', hint: 'O Gemini (Omni) e o Grok também fazem vídeo, com som.',
  },
  VIDEO_PHOTO_MODEL: {
    kind: 'videoPhoto', key: 'VIDEO_PHOTO_CLOUD_MODEL', unit: 'vídeo', perSecond: true, what: 'de vídeo com foto', doing: 'animando a foto', does: 'anima a foto',
    saves: 'o !Video com foto passa a ser feito pelo', after: ', e a foto vai para o serviço', hint: 'O Gemini (Omni) e o Grok também animam fotos, com som.',
  },
};
const MKEYS = ['AI_MODEL', ...CLOUD_KEYS, ...Object.values(MEDIA_TASKS).map((t) => t.key), 'AI_CLOUD_PHOTOS', 'AI_TEMPERATURE', 'AI_REASONING', 'AI_MAX_TOKENS', 'AI_TIMEOUT_MS', 'AI_WARMUP_AFTER_MEDIA', 'IMAGE_MODEL', 'MUSIC_MODEL', 'VIDEO_FAST_MODE', 'VIDEO_PHOTO_MODEL', ...Object.keys(TASK_OPTS)];
const VIDEO_SPEED = [
  { value: 'true', label: 'Rápido', help: '4 passos, ~1 min a cada 5 s' },
  { value: 'false', label: 'Qualidade', help: '20 passos, ~7 min a cada 5 s' },
];
/** Os modelos (ou modos) do ComfyUI de uma tarefa: o do Vídeo é o modo rápido ou HQ. */
const localChoices = (key) => (key === 'VIDEO_FAST_MODE' ? VIDEO_SPEED : mods.choices[key] || []);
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

// O texto, a imagem e a música podem ser feitos em casa (AI_MODEL, IMAGE_MODEL, MUSIC_MODEL) ou por um serviço da
// internet (AI_CLOUD_MODEL, IMAGE_CLOUD_MODEL, MUSIC_CLOUD_MODEL = "serviço/modelo"; com ele, o de casa vira a reserva).
// Na lista de escolha, os da internet levam este começo. `also`: as opções que só aparecem com o da internet escolhido.
const CLOUD = 'internet:';
const CLOUD_OF = {
  AI_MODEL: { key: 'AI_CLOUD_MODEL', also: CLOUD_KEYS },
  ...Object.fromEntries(Object.entries(MEDIA_TASKS).map(([task, t]) => [task, { key: t.key, also: [t.key, 'AI_CLOUD_LIMIT_USD', ...(t.photos ? ['AI_CLOUD_PHOTOS'] : [])] }])),
};
const services = () => (mods.cloud ? mods.cloud.services : []);
/** A opção com o modelo da internet de uma tarefa, ou null (a tarefa não tem, ou o bot ligado ainda não conhece). */
const cloudKey = (task) => (CLOUD_OF[task] && hasOpt(CLOUD_OF[task].key) ? CLOUD_OF[task].key : null);
/** O modelo de uma tarefa em `from` (mods.values ou mdraft). */
const pickOf = (key, from) => { const ck = cloudKey(key); return ck && from[ck] ? CLOUD + from[ck] : String(from[key]); };
function setPick(key, value) {
  const ck = cloudKey(key);
  if (!ck) { mdraft[key] = value; return; }
  const cloud = value.startsWith(CLOUD);
  mdraft[ck] = cloud ? value.slice(CLOUD.length) : '';
  mdraft[key] = cloud ? mods.values[key] : value;
}

/** Quanto custam 100 respostas comuns do bot: cada uma, uns 1.200 tokens de pedido e 1.000 de resposta. price: por milhão. */
function priceText(price) {
  if (!price) return 'preço não informado';
  return price[0] || price[1] ? `${usd((1200 * price[0] + 1000 * price[1]) / 1e4)} a cada 100 respostas` : 'sem custo';
}

/** O preço de uma imagem, música ou vídeo (o do vídeo é por segundo: aparece o de um vídeo da duração escolhida). */
function mediaPriceText(price, t) {
  if (price === null || price === undefined) return 'preço pelo uso';
  if (!price) return 'sem custo';
  const sec = Number(mods.values.VIDEO_DURATION_SEC) || 5;
  return t.perSecond ? `${usd(price * sec)} por vídeo de ${sec} s` : `${usd(price)} por ${t.unit}`;
}
/** Os modelos de imagem ou de música de cada serviço conectado. */
const mediaOptions = (task) => {
  const t = MEDIA_TASKS[task];
  return services().flatMap((s) => ((s.media && s.media[t.kind] && s.media[t.kind].models) || []).map((m) => ({
    value: `${CLOUD}${s.id}/${m.id}`, label: m.name, service: s.name, find: m.id, price: mediaPriceText(m.price, t), photo: m.photo,
    sub: cap([mediaPriceText(m.price, t), t.photos && !m.photo && 'não edita foto', m.note].filter(Boolean).join(' · ')), title: m.id,
  })));
};
/** Os modelos da internet de uma tarefa. */
const cloudOptions = (key) => (!cloudKey(key) ? [] : MEDIA_TASKS[key] ? mediaOptions(key) : textOptions());
const textOptions = () => services().flatMap((s) => s.models.map((m) => ({
  value: `${CLOUD}${s.id}/${m.id}`, label: m.name, service: s.name, find: m.id,
  sub: cap([priceText(m.price), s.search === false && 'sem busca na internet'].filter(Boolean).join(' · ')), title: m.price ? `${m.id} · por milhão de tokens: ${usd(m.price[0])} o pedido, ${usd(m.price[1])} a resposta` : m.id,
})));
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
    list.push(...cloudOptions(key));
  } else list = [...localChoices(key).map((c) => ({ value: c.value, label: c.label, sub: cap(c.help) })), ...cloudOptions(key)];
  const out = modelPins(key).filter((v) => !list.some((o) => o.value === v));
  const why = (v) => (v.startsWith(CLOUD) ? 'Não está na lista do serviço' : key !== 'AI_MODEL' ? 'Valor do .env, fora da lista' : mods.text.ok ? 'Não está no servidor de IA' : 'Não consegui ler os modelos do servidor');
  return [...out.map((v) => ({ value: v, label: v.startsWith(CLOUD) ? v.slice(CLOUD.length) : v, sub: why(v), bad: true })), ...list];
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
  $('mod-local-note').hidden = !mods.values.AI_CLOUD_MODEL;
  renderModelInfo();
  updateModelBar();
  if ($('mdlg').open) renderModelDlg();
}

const draftService = () => services().find((s) => mdraft.AI_CLOUD_MODEL.startsWith(`${s.id}/`));

/** Por que o modelo da internet escolhido não busca na internet, ou '' se busca. */
function noSearchWhy() {
  const s = draftService(), st = mods.cloud.status;
  if (!s || s.search === undefined) return ''; // o bot ligado ainda é o de antes
  if (!s.search) return `${s.name} não busca na internet`;
  if (mdraft.AI_CLOUD_SEARCH !== 'true') return 'a busca está desligada';
  const saved = ['AI_CLOUD_MODEL', 'AI_CLOUD_SEARCH'].every((k) => mdraft[k] === mods.values[k]);
  return saved && st && st.search && !st.search.ready ? `a busca falhou: ${st.search.why}` : '';
}

const localLabel = (key, value) => (localChoices(key).find((c) => c.value === value) || { label: value || 'nenhuma' }).label;

/** Com um modelo da internet em uso, a linha da tarefa diz de onde ele é, se busca na internet (texto), a reserva e se ele parou. */
function cloudSub(key, o) {
  const ck = cloudKey(key), media = MEDIA_TASKS[key];
  const st = media ? (mods.cloud.mediaStatus || {})[media.kind] : mods.cloud.status;
  if (mdraft[ck] === mods.values[ck] && st && !st.ready) return { bad: true, sub: `Parado: ${st.why}. ${media ? `O ComfyUI está ${media.doing}` : 'A IA local está respondendo'}` };
  if (key !== 'AI_MODEL') return { bad: o.bad, sub: [o.service, o.price, `reserva: ${localLabel(key, mdraft[key])}`].filter(Boolean).join(' · ') };
  const price = (o.sub || '').replace(/ · sem busca na internet$/, '');
  return { bad: o.bad, sub: [o.service, noSearchWhy() ? 'sem busca na internet' : 'busca na internet', price, `reserva: ${mdraft.AI_MODEL || 'nenhuma'}`].filter(Boolean).join(' · ') };
}

/** As linhas "uma por tarefa", com o modelo escolhido; roda também a cada leitura do estado (a GPU muda). */
function renderModelInfo() {
  if (!mods) return;
  const changed = modelChanges();
  const focused = document.activeElement && $('mod-list').contains(document.activeElement) ? document.activeElement.closest('[data-task]').dataset.task : '';
  setHTML($('mod-list'), Object.entries(MODEL_TASKS).map(([key, t]) => {
    const value = pickOf(key, mdraft), cloud = value.startsWith(CLOUD);
    const found = modelOptions(key).find((x) => x.value === value) || { label: 'Nenhum', sub: 'Escolha um modelo', bad: true };
    const o = cloud ? { ...found, ...cloudSub(key, found) } : found;
    const opts = taskOpts(key), sub = [o.sub, ...opts.map(optRow)].filter(Boolean).join(' · ');
    return `<div class="grp mrow" data-task="${key}"><span class="kd-tile">${icon(t.icon)}</span>` +
      `<div class="mrow-what"><button type="button" class="grp-open" data-act="open" aria-label="${esc(`${t.name}, ${o.label}, trocar`)}">${t.name}</button><div class="grp-sub">${t.use}</div></div>` +
      `<div class="mrow-now"><div class="grp-name"><span title="${esc(o.label)}">${esc(o.label)}</span>${[key, ...opts, ...(cloudKey(key) ? CLOUD_OF[key].also : [])].some((k) => changed.includes(k)) ? '<i title="alterado, falta salvar"></i>' : ''}${cloud ? '<span class="pill">internet</span>' : gpuPill(key, value)}</div>` +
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
const MANY = 6; // de cada serviço da internet, quantos aparecem antes do "ver todos"
let md = null; // { key, pins: em uso e escolhido quando a gaveta abriu, all: serviços com a lista inteira aberta, msg, err }
const modelPins = (key) => [pickOf(key, mods.values), pickOf(key, mdraft)].filter((v, i, a) => v && a.indexOf(v) === i);
function openModelTask(key) {
  md = { key, pins: modelPins(key), all: new Set(), msg: '', err: false };
  renderModelDlg();
  $('mdlg').showModal();
  $('md-body').scrollTop = 0;
  if (cloudKey(key) || key === 'AI_MODEL') loadModels(); // um modelo recém-instalado (ou de um serviço recém-conectado) já aparece
}

/** [título, opções] de cada parte da lista: o modelo atual, depois as famílias (qwen, llama…) em ordem. */
function modelGroups(key) {
  const list = modelOptions(key), cloud = list.some((o) => o.service);
  if (list.length <= MODELS_FLAT && !cloud) return [['', list]];
  const groups = new Map(), byName = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true });
  const rest = list.filter((o) => !md.pins.includes(o.value) && !o.service).sort((a, b) => byName(a.label, b.label));
  const family = (o) => (NOT_CHAT.test(o.label) ? '~' : ((/^[a-z]+/i.exec(o.label.split('/').pop()) || [''])[0]).toLowerCase());
  for (const o of rest) { const f = family(o); groups.set(f, [...(groups.get(f) || []), o]); }
  const notChat = groups.get('~') || [];
  groups.delete('~');
  const big = [...groups].filter(([f, items]) => f && items.length > 1).sort((a, b) => byName(a[0], b[0]));
  const alone = [...groups].filter(([f, items]) => !f || items.length === 1).flatMap(([, items]) => items).sort((a, b) => byName(a.label, b.label));
  const now = [md.pins.length > 1 ? 'Atual e escolhido' : 'Atual', list.filter((o) => md.pins.includes(o.value))];
  if (cloud || (key === 'AI_MODEL' && services().length)) { // um grupo por serviço, já do mais novo para o mais antigo
    const local = rest.length <= MODELS_FLAT ? [['No seu servidor', rest]] : [...big.map(([f, items]) => [cap(f), items]), ['Outros do seu servidor', [...alone, ...notChat]]];
    return [now, ...local, ...services().map((s) => [s.name, list.filter((o) => o.service === s.name && !md.pins.includes(o.value)), true])].filter(([, items]) => items.length);
  }
  return [now, ...big.map(([f, items]) => [/^[^aeiouy]{2,4}$/.test(f) ? f.toUpperCase() : cap(f), items]), // gpt → GPT, gemma → Gemma
    [big.length ? 'Outros' : 'Modelos', alone], ['Pelo nome, não são de conversa', notChat]].filter(([, items]) => items.length);
}

function renderModelDlg() {
  const t = MODEL_TASKS[md.key], many = modelOptions(md.key).length > MODELS_FLAT;
  const where = md.key === 'AI_MODEL' ? mods.text.server : mods.comfyServer;
  const media = cloudKey(md.key) && MEDIA_TASKS[md.key];
  const mediaError = (s) => media && s.media && s.media[media.kind] && s.media[media.kind].error;
  const failed = md.key === 'AI_MODEL' ? services().filter((s) => s.error).map((s) => [s.name, s.error])
    : media ? services().filter(mediaError).map((s) => [s.name, mediaError(s)]) : [];
  const ck = cloudKey(md.key);
  setHTML($('md-head'), `<span class="kd-tile">${icon(t.icon)}</span><div class="grp-main"><div class="dlg-title" id="md-title">${t.title}</div><div class="grp-sub">${esc(`${t.use} · ${where}`)}</div></div>`);
  const typed = document.activeElement && document.activeElement.dataset.cloud; // o que alguém está digitando nos ajustes
  md.redraw = true;
  const q = $('md-q') ? $('md-q').value : '', typing = !!$('md-q') && document.activeElement === $('md-q');
  $('md-body').innerHTML = (t.note ? `<p class="kd-note md-note">${t.note}</p>` : '') + `<div class="source muted">${sourceText(ck && mods.values[ck] ? ck : md.key, mods.options)}</div>` +
    failed.map(([name, error]) => `<div class="notice err small" style="margin:12px 0 0">Não consegui ler os modelos ${media ? `${media.what} ` : ''}do serviço ${esc(name)}: ${esc(error)}</div>`).join('') +
    (md.key === 'AI_MODEL' && !mods.text.ok ? `<div class="notice err small" style="margin:12px 0 0">Não consegui ler os modelos do servidor: ${esc(mods.text.error)}</div>` : '') +
    (many ? `<div class="gd-tools"><label class="search">${icon('search')}<input type="search" id="md-q" placeholder="Buscar entre ${num(modelOptions(md.key).length)} modelos" aria-label="Buscar modelo"></label></div>` : '') +
    `<div id="md-list" role="radiogroup" aria-label="${t.title}"></div><div class="empty" id="md-none" hidden>Nenhum modelo com esse nome.</div>` +
    (ck && mods.cloud ? `<div class="muted small mp-hint">${cloudHint(md.key)}</div><div id="md-cloud"></div>` : '') + taskOptsHTML(md.key);
  if (many) { $('md-q').value = q; if (typing) $('md-q').focus(); }
  renderModelList();
  const again = typed && $('md-body').querySelector(`[data-cloud="${typed}"]`);
  if (again) again.focus({ preventScroll: true });
}

/** Abaixo da lista: de onde vêm os modelos da internet, ou que dá para usar um. */
function cloudHint(key) {
  const some = key === 'AI_MODEL' ? services().length > 0 : cloudOptions(key).length > 0;
  if (some) return 'Os preços são estimativas. <a href="#conectores">Conectar outro serviço</a>';
  return `${MEDIA_TASKS[key] ? MEDIA_TASKS[key].hint : 'Também dá para usar o Claude, o GPT, o Gemini e outros.'} <a href="#conectores">Conectar um serviço</a>`;
}

/** A internet do modelo: liga e desliga, ou o aviso de que o serviço dele não tem uma busca. */
function searchOpt(toggle) {
  const s = draftService();
  if (s && s.search === false) {
    return `<div class="notice small mp-net">${esc(s.name)} não busca na internet: os comandos respondem de memória. ` +
      (mods.cloud.firecrawl ? 'Só o !Pesquisa busca, pelo Firecrawl.' : 'Para o !Pesquisa buscar, ligue o Firecrawl na aba <a href="#conectores">Conectores</a>.') + '</div>';
  }
  const st = mods.cloud.status, broken = noSearchWhy().startsWith('a busca falhou');
  return (broken ? `<div class="notice err small mp-net">A busca na internet falhou, e o bot tenta de novo em alguns minutos: ${esc(st.search.why)}</div>` : '') +
    toggle('AI_CLOUD_SEARCH', 'Buscar na internet', 'No !Pesquisa, o modelo busca antes de afirmar um fato e mostra a fonte; nos outros comandos, só quando precisa. Cada busca custa cerca de US$ 0,01.');
}

/** "(texto US$ 1,20, imagem US$ 0,40)", quando já houve gasto com imagem. */
function spentSplit() {
  const by = mods.cloud.spentByKind || {};
  const parts = [['texto', by.text], ['imagem', by.image], ['música', by.music], ['vídeo', by.video]].filter(([, v]) => v);
  return by.image || by.music || by.video ? ` (${parts.map(([name, v]) => `${name} ${usd(v)}`).join(', ')})` : '';
}

/** Os ajustes de quando um modelo da internet está escolhido. */
function renderCloudOpts() {
  const box = $('md-cloud'); if (!box) return;
  const ck = cloudKey(md.key), on = !!mdraft[ck], open = box.childElementCount > 0;
  const svc = on && services().find((s) => mdraft[ck].startsWith(`${s.id}/`));
  const from = svc ? svc.id : '';
  if (on === open && box.dataset.from === from && !md.redraw) return;
  md.redraw = false;
  box.dataset.from = from;
  const row = (key, name, help, control) => `<div class="option"><div class="text"><b>${name}</b><div class="muted small">${help}</div>${key === md.key ? '' : `<div class="source muted">${sourceText(key, mods.options)}</div>`}</div>${control}</div>`;
  const toggle = (key, name, help) => (!hasOpt(key) ? '' : row(key, name, help, `<label class="switch"><input type="checkbox" data-cloud="${key}" aria-label="${name}" ${mdraft[key] === 'true' ? 'checked' : ''}><span></span></label>`));
  const media = MEDIA_TASKS[md.key];
  const limit = row('AI_CLOUD_LIMIT_USD', 'Limite de gasto por mês', `Vale para o texto, a imagem, a música e o vídeo. Já foram ${usd(mods.cloud.spent)} neste mês${spentSplit()}, pela estimativa do bot. No limite, ${media ? `o ComfyUI ${media.does}` : 'a IA local responde'}.`,
    `<span class="num-unit"><span>US$</span><input type="number" data-cloud="AI_CLOUD_LIMIT_USD" min="1" max="1000" step="1" value="${esc(mdraft.AI_CLOUD_LIMIT_USD)}" aria-label="Limite de gasto por mês, em dólares"></span>`);
  if (media) {
    const picked = on && mediaOptions(md.key).find((o) => o.value === CLOUD + mdraft[ck]);
    const photos = !media.photos ? '' : picked && picked.photo === false ? '<div class="notice small mp-net">Esse modelo não edita fotos: o !Meme com foto fica no ComfyUI.</div>'
      : toggle('AI_CLOUD_PHOTOS', 'Mandar fotos ao serviço', 'No !Meme com foto, a foto vai para o serviço editar. Desligado, o meme com foto fica no ComfyUI.');
    box.innerHTML = !on ? '' : `<div class="mp-opts"><div class="mp-sec">Na internet</div>${limit}${photos}` +
      row(md.key, 'Reserva', `O modelo do ComfyUI que ${media.does} quando o da internet falha ou recusa o pedido.`,
        `<select data-cloud="${md.key}" aria-label="Modelo reserva">${localChoices(md.key).map((c) => `<option value="${esc(c.value)}" ${c.value === mdraft[md.key] ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>`) + '</div>';
    return;
  }
  const local = [...new Set([mdraft.AI_MODEL, ...mods.text.models.map((m) => m.id)])].filter(Boolean);
  box.innerHTML = !on ? '' : `<div class="mp-opts"><div class="mp-sec">Ajustes</div>` + limit +
    searchOpt(toggle) +
    toggle('AI_CLOUD_GROUP_MESSAGES', 'Mandar a conversa do grupo', 'O !Resumo, o !Zoa, o !Duelo e o !Musica sem tema leem as mensagens de hoje, com os nomes. Desligado, eles ficam na IA local.') +
    row('AI_MODEL', 'Reserva', 'O modelo do seu servidor que responde quando o da internet falha ou não quer responder.',
      `<select data-cloud="AI_MODEL" aria-label="Modelo reserva">${local.map((id) => `<option ${id === mdraft.AI_MODEL ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select>`) + `</div>`;
}

function taskOptsHTML(task) {
  const keys = taskOpts(task);
  return !keys.length ? '' : `<div class="mp-opts"><div class="mp-sec">Ajustes</div>${keys.map((k) => `<div class="option"><div class="text"><b>${TASK_OPTS[k].name}</b>` +
    `<div class="muted small">${TASK_OPTS[k].help}</div><div class="source muted">${sourceText(k, mods.options)}</div></div>` +
    `<div class="seg" role="group" aria-label="${TASK_OPTS[k].name}" data-opt="${k}">${optChoices(k).map((c) => `<button type="button" value="${esc(c.value)}" aria-pressed="${c.value === mdraft[k]}">${esc(c.label)}</button>`).join('')}</div></div>`).join('')}</div>`;
}

function renderModelList() {
  const box = $('md-list'), focused = box.contains(document.activeElement);
  renderCloudOpts();
  setHTML(box, modelGroups(md.key).map(([title, items, short]) => `<div class="mp-group" ${short && items.length > MANY ? `data-short="${esc(title)}"` : ''}>${title ? `<div class="mp-sec">${esc(title)}<span class="n">${num(items.length)}</span></div>` : ''}` +
    items.map((o) => `<label class="mp" data-find="${esc(fold(`${o.label} ${o.service ? `${o.service} ${o.find}` : o.sub}`))}" title="${esc(o.title || '')}"><input type="radio" name="md-pick" value="${esc(o.value)}"><span class="radio"></span>` +
      `<span class="grp-main"><b>${esc(o.label)}</b>${o.sub ? `<span class="grp-sub ${o.bad ? 'bad' : ''}">${esc(o.sub)}</span>` : ''}</span>` +
      `${pickOf(md.key, mods.values) === String(o.value) ? '<span class="badge use">em uso</span>' : ''}${gpuPill(md.key, o.value)}</label>`).join('') +
    (short && items.length > MANY ? `<button type="button" class="link small mp-all" data-all="${esc(title)}">Ver todos os ${num(items.length)}</button>` : '') + `</div>`).join(''));
  for (const x of box.querySelectorAll('input')) x.checked = x.value === pickOf(md.key, mdraft);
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
    const cut = g.dataset.short && !words.length && !md.all.has(g.dataset.short);
    if (cut) for (const el of [...g.querySelectorAll('.mp')].slice(MANY)) el.hidden = true;
    if (g.dataset.short) g.querySelector('.mp-all').hidden = !cut;
    g.hidden = !here; found += here;
    const n = g.querySelector('.n'); if (n) n.textContent = num(here);
  }
  $('md-none').hidden = !!found;
  const swap = md.key === 'AI_MODEL' && pickOf('AI_MODEL', mdraft) !== pickOf('AI_MODEL', mods.values);
  const cloud = swap && mdraft.AI_CLOUD_MODEL ? modelOptions('AI_MODEL').find((o) => o.value === pickOf('AI_MODEL', mdraft)) : null;
  const media = MEDIA_TASKS[md.key], ck = cloudKey(md.key);
  const made = media && ck && mdraft[ck] && pickOf(md.key, mdraft) !== pickOf(md.key, mods.values)
    ? modelOptions(md.key).find((o) => o.value === pickOf(md.key, mdraft)) : null;
  const msg = md.msg ? `<div class="gd-msg ${md.err ? 'err' : ''}" role="status">${esc(md.msg)}</div>`
    : made ? `<div class="gd-msg note">Ao salvar, ${media.saves} <b>${esc(made.label)}</b>${media.photos && made.photo !== false && mdraft.AI_CLOUD_PHOTOS === 'true' ? ', inclusive com foto' : ''}${media.after || ''}. O ComfyUI fica de reserva.</div>`
    : cloud ? `<div class="gd-msg note">Ao salvar, o bot faz um teste rápido e passa a usar o <b>${esc(cloud.label)}</b> em todos os comandos${mdraft.AI_CLOUD_GROUP_MESSAGES === 'true' ? ', inclusive nos que leem a conversa do grupo' : ''}.</div>`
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
  const { cloud } = ev.target.dataset;
  if (cloud) { mdraft[cloud] = ev.target.type === 'checkbox' ? String(ev.target.checked) : ev.target.value; md.msg = ''; renderModelInfo(); updateModelBar(); return; }
  if (ev.target.name !== 'md-pick') return;
  setPick(md.key, ev.target.value); md.msg = '';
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
  const more = ev.target.closest('[data-all]');
  if (more) { md.all.add(more.dataset.all); syncModelDlg(); return; }
  if (ev.target.closest('a[href^="#"]')) return $('mdlg').close();
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  if (b.dataset.act === 'close') return $('mdlg').close();
  b.disabled = true;
  if (mdraft.AI_CLOUD_MODEL && mdraft.AI_CLOUD_MODEL !== mods.values.AI_CLOUD_MODEL) b.textContent = 'Testando…';
  if (await saveModelDraft((why) => modelMsg(`Não salvei: ${why}`, true))) $('mdlg').close();
});

$('md-close').addEventListener('click', () => $('mdlg').close());
$('mdlg').addEventListener('close', () => { // o foco volta para a tarefa na lista (que foi redesenhada)
  const el = md && $('mod-list').querySelector(`[data-task="${md.key}"] button`);
  if (el) el.focus({ preventScroll: true });
});
