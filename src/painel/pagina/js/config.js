/**
 * As opções que Grupos, Cotas e Comandos editam juntas: o que está valendo (cfg), o rascunho (draft)
 * e como salvar ou voltar ao valor do .env.
 */
import { $, esc, signal } from './base.js';
import { tabs } from './menu.js';
import { confirmDlg, toast } from './pecas.js';
import { api } from './api.js';

export let cfg = null; // o que está valendo no bot
export let draft = null; // o que está sendo editado
export const configShown = signal(); // cfg e draft prontos: as abas redesenham
export const draftChanged = signal(); // o rascunho mudou: as barras de salvar acompanham

function parseGroupCommands(raw) {
  const map = new Map();
  for (const entry of String(raw || '').split(';')) {
    const e = entry.trim(); const i = e.indexOf(':');
    if (i <= 0) continue;
    map.set(e.slice(0, i).trim().toLowerCase(), new Set(e.slice(i + 1).split(',').map((s) => s.trim().toLowerCase().replace(/^!/, '')).filter(Boolean)));
  }
  return map;
}

const splitList = (raw) => String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
export function draftFrom(c) {
  const o = c.options;
  const groups = splitList(o.ALLOWED_GROUPS.value);
  return {
    mode: groups.length ? 'some' : 'all',
    allowed: new Set(groups),
    commands: parseGroupCommands(o.GROUP_COMMANDS.value),
    allowDirect: o.ALLOW_DIRECT.value.trim().toLowerCase() === 'true',
    welcome: o.WELCOME_GOODBYE.value.trim() === '' ? true : o.WELCOME_GOODBYE.value.trim().toLowerCase() === 'true',
    maxPerDay: String(c.quota.maxPerDay),
    maxPending: String(c.quota.maxPending),
    admins: splitList(o.ADMIN_IDS.value),
    pix: c.pixKey || '',
    cmds: Object.fromEntries(c.commandNames.map((x) => [x.key, x.value])),
    resumo: String(c.limits.RESUMO_MAX_MESSAGES),
    historia: String(c.limits.HISTORIA_MAX_MESSAGES),
  };
}

// rascunho → texto no formato do .env (só o que mudou vai para o bot)
function serialize(d) {
  return {
    // em ordem, para desligar e religar a mesma coisa não contar como alteração
    ALLOWED_GROUPS: d.mode === 'all' ? '' : [...d.allowed].sort().join(','),
    GROUP_COMMANDS: [...d.commands.entries()].filter(([, set]) => !set.has('all')).map(([id, set]) => `${id}:${[...set].sort().join(',')}`).sort().join(';'),
    ALLOW_DIRECT: String(d.allowDirect),
    WELCOME_GOODBYE: String(d.welcome),
    MAX_PER_DAY: String(d.maxPerDay).trim(),
    MAX_PENDING_PER_PERSON: String(d.maxPending).trim(),
    ADMIN_IDS: d.admins.join(','),
    PIX_KEY: String(d.pix).trim(),
    RESUMO_MAX_MESSAGES: String(d.resumo).trim(),
    HISTORIA_MAX_MESSAGES: String(d.historia).trim(),
    ...Object.fromEntries(Object.entries(d.cmds).map(([k, v]) => [k, String(v).trim().toLowerCase()])),
  };
}

export const GROUP_KEYS = ['ALLOWED_GROUPS', 'GROUP_COMMANDS', 'ALLOW_DIRECT', 'WELCOME_GOODBYE'];
export const QUOTA_KEYS = ['MAX_PER_DAY', 'MAX_PENDING_PER_PERSON', 'ADMIN_IDS', 'PIX_KEY'];
export let CMD_KEYS = []; // os nomes dos comandos (vêm do bot) e as duas opções de leitura

/** Quais destas opções estão diferentes no rascunho. */
export function changedKeys(keys) {
  if (!cfg || !draft) return [];
  const now = serialize(draftFrom(cfg)), next = serialize(draft);
  return keys.filter((k) => now[k] !== next[k]);
}

export async function loadConfig(refresh = false) {
  try {
    const c = await api(`/api/config${refresh ? '?atualizar=1' : ''}`);
    const keepDraft = draft && cfg && (changedKeys(GROUP_KEYS).length || changedKeys(QUOTA_KEYS).length || changedKeys(CMD_KEYS).length);
    cfg = c;
    CMD_KEYS = [...c.commandNames.map((x) => x.key), 'RESUMO_MAX_MESSAGES', 'HISTORIA_MAX_MESSAGES'];
    if (!keepDraft) draft = draftFrom(c);
    $('cfg-error').innerHTML = $('cfg-error2').innerHTML = $('cfg-error3').innerHTML = '';
    renderConfig();
  } catch (err) {
    $('cfg-error').innerHTML = $('cfg-error2').innerHTML = $('cfg-error3').innerHTML = `<div class="notice err">${esc(err.message)}</div>`;
  }
}

/** De onde vem o valor da opção, com o botão de voltar ao .env (HTML). */
export function sourceText(key, options = cfg.options) {
  const o = options[key];
  if (o.source === 'painel') {
    const env = o.env == null || o.env === '' ? '(vazio)' : `"${o.env.length > 60 ? o.env.slice(0, 60) + '…' : o.env}"`;
    return `Alterado no painel (no .env: ${esc(env)}) · <button class="link small" data-reset="${key}">voltar ao .env</button>`;
  }
  return o.source === 'env' ? 'Valor do .env' : 'Padrão (não definido no .env)';
}

function renderConfig() {
  if (!cfg) return;
  for (const key of [...GROUP_KEYS, ...QUOTA_KEYS]) { const el = $(`src-${key}`); if (el) el.innerHTML = sourceText(key); }
  configShown();
  draftChanged();
}

/** Desfaz o que ainda não foi salvo. */
export function discard() { draft = draftFrom(cfg); renderConfig(); }

export const answersIn = (d, id) => d.mode === 'all' || d.allowed.has(id);
/** As chaves liberadas no grupo, em ordem; null = todos os comandos, inclusive os que ainda vão existir. */
export function ruleOf(d, id) {
  const set = d.commands.get(id.toLowerCase());
  return !set || set.has('all') ? null : cfg.commands.map((c) => c.key).filter((k) => set.has(k));
}

/** Zera a cota de hoje de uma pessoa. */
export async function resetQuota(id) { cfg = await api('/api/cota/zerar', { id }); }

// "voltar ao .env": o botão aparece em várias abas, e a dona da opção sabe como salvar
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest && ev.target.closest('[data-reset]');
  if (!t) return;
  const key = t.dataset.reset;
  if (!(await confirmDlg({ title: draft && key in draft.cmds ? `Voltar o nome ${cfg.commandNames.find((x) => x.key === key).value} ao do .env?` : `Voltar ${key} ao valor do .env?`, text: 'O valor salvo no painel é apagado e volta a valer o do .env (ou o padrão, se o .env não tiver).', ok: 'Voltar ao .env' }))) return;
  const owner = [...tabs.values()].find((x) => x.owns && x.owns(key));
  await (owner ? owner.reset(key) : save({ [key]: null }));
});

export async function save(changes, onFail = (why) => toast(`Não salvei: ${why}`, true)) {
  try {
    cfg = await api('/api/config', { changes });
    draft = draftFrom(cfg);
    renderConfig();
    toast('Salvo. Já está valendo no bot.');
    return true;
  } catch (err) { onFail(err.message); return false; }
}

/** Salva só o que mudou nestas opções. */
export async function saveKeys(keys, onFail) {
  const next = serialize(draft);
  const changes = {};
  for (const k of changedKeys(keys)) changes[k] = next[k];
  return Object.keys(changes).length ? save(changes, onFail) : true;
}
