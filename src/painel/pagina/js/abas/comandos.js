/** Aba Comandos: o que cada um faz e o nome dele. */
import { $, esc, fold, icon, num, plural, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import {
  answersIn, cfg, changedKeys, CMD_KEYS, configShown, discard, draft, draftChanged, loadConfig, ruleOf,
  save, saveKeys, sourceText,
} from '../config.js';
import { CMD_INFO, cmdCats, cmdInfo } from '../comandos-info.js';

addTab('comandos', {
  title: 'Comandos', desc: 'O que cada comando faz, as opções que ele aceita e o nome dele.',
  load: loadConfig, unsaved: () => changedKeys(CMD_KEYS).length,
  owns: () => $('kdlg').open, reset: resetName,
});

configShown.on(() => {
  renderCommands();
  if ($('kdlg').open) renderCmdDlg();
});

draftChanged.on(() => {
  const keys = changedKeys(CMD_KEYS);
  $('savebar-comandos').hidden = !keys.length;
  if (keys.length) $('savebar-comandos-text').textContent = commandChangesText(keys);
  markDirty('comandos', keys.length);
});

const CMD_RE = /^![\p{L}\p{N}_-]{2,24}$/u;
const FIXED_ALIASES = ['!vote', '!voto', '!sticker', '!música', '!vídeo', '!dólar', '!decisao', '!horoscopo'];
const normCmd = (v) => String(v).trim().toLowerCase();
// só confere o que mudou: um nome antigo fora da regra não trava o resto
function commandErrors() {
  const now = Object.fromEntries(cfg.commandNames.map((x) => [x.key, x.value]));
  const errs = {};
  for (const [k, raw] of Object.entries(draft.cmds)) {
    const v = normCmd(raw);
    if (v === normCmd(now[k])) continue;
    if (!CMD_RE.test(v)) errs[k] = 'Comece com ! e use de 2 a 24 letras, números, - ou _, sem espaço.';
    else if (FIXED_ALIASES.includes(v)) errs[k] = `${v} já é um atalho fixo do bot.`;
    else {
      const other = Object.keys(draft.cmds).find((o) => o !== k && normCmd(draft.cmds[o]) === v);
      if (other) errs[k] = `Já é o nome de “${cmdInfo(other).help || other}”.`;
    }
  }
  return errs;
}

const FOLD_ABOVE = 40; // com mais comandos que isso, as categorias começam fechadas
const kOpen = new Map(); // categoria → aberta ou fechada pelo clique
const catOpen = (name) => (kOpen.has(name) ? kOpen.get(name) : cfg.commandNames.length <= FOLD_ABOVE);
function renderCommands() {
  if (!cfg || !draft) return;
  $('opt-RESUMO_MAX_MESSAGES').value = draft.resumo;
  $('opt-HISTORIA_MAX_MESSAGES').value = draft.historia;
  for (const k of ['RESUMO_MAX_MESSAGES', 'HISTORIA_MAX_MESSAGES']) $(`src-${k}`).innerHTML = sourceText(k);
  renderCommandList();
}

function renderCommandList() {
  const q = fold($('k-search').value.trim());
  const errs = commandErrors(), changed = new Set(changedKeys(cfg.commandNames.map((x) => x.key)));
  const cats = cmdCats();
  const html = cats.map(([name, ic, keys]) => {
    const shown = q ? keys.filter((k) => cmdFind(k, name).includes(q)) : keys;
    if (!shown.length) return '';
    const open = !!q || catOpen(name);
    const head = `${icon(ic)}${esc(name)} <span class="n">${num(shown.length)}</span>`;
    return (q ? `<div class="grp-sec cmd-sec">${head}</div>`
      : `<button type="button" class="grp-sec cmd-sec" data-act="cat" data-cat="${esc(name)}" aria-expanded="${open}">${head}` +
        (open ? '' : `${shown.some((k) => changed.has(k)) ? '<i title="alterado, falta salvar"></i>' : ''}<span class="cmd-peek">${esc(shown.map((k) => draft.cmds[k]).join('  '))}</span>`) + `${icon('right')}</button>`) +
      (open ? `<div class="grp-list">${shown.map((k) => commandRow(k, q, errs[k], changed.has(k))).join('')}</div>` : '');
  }).join('');
  setHTML($('cmds'), html || `<div class="empty">Nenhum comando com “${esc($('k-search').value.trim())}”.</div>`);
  const anyOpen = cats.some(([name]) => catOpen(name));
  $('k-fold').hidden = !!q;
  $('k-fold').textContent = anyOpen ? 'Fechar tudo' : 'Abrir tudo';
}

/** O texto em que a busca procura: nome, atalhos, descrição, opções e categoria. */
function cmdFind(k, cat) {
  const c = cmdInfo(k);
  return fold([draft.cmds[k], ...cmdAlso(k), c.help, c.note || '', ...(c.opts || []).flat(), cat].join(' '));
}

/** Os outros nomes do comando; alguns acompanham o nome salvo (!zoa → !zoar). */
function cmdAlso(k) {
  const also = cmdInfo(k).also || [];
  return typeof also === 'function' ? also(cfg.commandNames.find((x) => x.key === k).value) : also;
}

const OPTS_AT_ONCE = 4; // opções por linha da lista; a gaveta mostra todas
function commandRow(k, q, err, changed) {
  const c = cmdInfo(k), hit = (o) => !!q && fold(o).includes(q);
  const opts = (c.opts || []).map(([o]) => o).sort((a, b) => hit(b) - hit(a)); // a opção buscada vem na frente
  const more = opts.length - OPTS_AT_ONCE;
  const chips = opts.slice(0, OPTS_AT_ONCE).map((o) => `<span class="cmd-opt ${hit(o) ? 'hit' : ''}">${esc(o)}</span>`).join('') + (more > 0 ? `<span class="cmd-opt">+${more}</span>` : '');
  const tag = c.tag || { livre: 'grátis', admin: 'só admins' }[c.cost] || '';
  return `<div class="grp cmd" data-cmd="${esc(k)}"><div class="grp-main">` +
    `<button type="button" class="grp-open" data-act="open" aria-label="${esc([draft.cmds[k], c.help, opts.length ? `opções: ${opts.join(', ')}` : '', tag].filter(Boolean).join(', '))}">` +
    `<span class="grp-name"><span class="mono">${esc(draft.cmds[k] || '(sem nome)')}</span>${changed ? '<i title="alterado, falta salvar"></i>' : ''}${chips ? `<span class="cmd-opts">${chips}</span>` : ''}</span></button>` +
    `<div class="grp-sub ${err ? 'bad' : ''}">${esc(err || c.help || k)}</div></div>${tag ? `<span class="cmd-tag">${tag}</span>` : ''}${icon('right')}</div>`;
}

/** "2 nomes e 1 opção alterados · falta salvar" */
function commandChangesText(keys) {
  const opts = keys.filter((k) => /_MAX_MESSAGES$/.test(k)).length, names = keys.length - opts;
  return `${[names && plural(names, 'nome alterado', 'nomes alterados'), opts && plural(opts, 'opção alterada', 'opções alteradas')].filter(Boolean).join(' e ')} · falta salvar`;
}

$('k-search').addEventListener('input', () => { if (cfg && draft) renderCommandList(); });
$('k-fold').addEventListener('click', () => {
  const open = $('k-fold').textContent === 'Abrir tudo';
  for (const [name] of cmdCats()) kOpen.set(name, open);
  renderCommandList();
});

$('cmds').addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'open') return openCommand(el.closest('[data-cmd]').dataset.cmd);
  kOpen.set(el.dataset.cat, el.getAttribute('aria-expanded') !== 'true');
  renderCommandList();
  $('cmds').querySelector(`[data-cat="${CSS.escape(el.dataset.cat)}"]`).focus(); // a lista foi redesenhada
});

$('opt-RESUMO_MAX_MESSAGES').addEventListener('input', (ev) => { draft.resumo = ev.target.value; draftChanged(); });
$('opt-HISTORIA_MAX_MESSAGES').addEventListener('input', (ev) => { draft.historia = ev.target.value; draftChanged(); });
$('k-save').addEventListener('click', () => {
  const bad = Object.keys(commandErrors())[0];
  if (!bad) return saveKeys(CMD_KEYS);
  openCommand(bad); $('kd-name').focus();
});

$('k-discard').addEventListener('click', discard);

// --- gaveta de um comando: como usar, as opções e o nome
let kd = null; // { key, msg, err }
function openCommand(key) {
  kd = { key, msg: '', err: false };
  renderCmdDlg();
  $('kdlg').showModal();
  $('kd-body').scrollTop = 0;
}

function cmdGroupsText(k) {
  const key = cfg.commandNames.find((x) => x.key === k).group;
  if (!cfg.groups.ok) return '';
  const on = cfg.groups.groups.filter((g) => answersIn(draft, g.id));
  const n = key ? on.filter((g) => { const rule = ruleOf(draft, g.id); return !rule || rule.includes(key); }).length : on.length;
  if (!on.length) return 'O bot não responde em nenhum grupo';
  if (n === on.length) return n === 1 ? 'No único grupo em que o bot responde' : `Nos ${num(n)} grupos em que o bot responde`;
  return n ? `Em ${num(n)} dos ${num(on.length)} grupos em que o bot responde` : 'Em nenhum grupo';
}

function renderCmdDlg() {
  const k = kd.key, c = cmdInfo(k), saved = cfg.commandNames.find((x) => x.key === k);
  if (!saved) return $('kdlg').close();
  const [cat, ic] = cmdCats().find(([, , keys]) => keys.includes(k));
  setHTML($('kd-head'), `<span class="kd-tile">${icon(ic)}</span><div class="grp-main"><div class="dlg-title mono" id="kd-title">${esc(saved.value)}</div><div class="grp-sub">${esc([c.help, cat].filter(Boolean).join(' · '))}</div></div>`);
  const cost = { livre: 'Grátis, não gasta cota', admin: 'Só para admins, sem gastar cota' }[c.cost] || c.cost || 'Gasta 1 por pedido';
  const section = (title, html) => `<div class="dlg-section"><div class="section-label">${title}</div>${html}</div>`;
  const line = (rest) => `<p class="kd-use">${esc(`${saved.value} ${rest}`.trim())}</p>`;
  const known = !!CMD_INFO[k], where = cmdGroupsText(k), also = cmdAlso(k);
  $('kd-body').innerHTML =
    section('Como usar', line(c.args || '') + (c.note ? `<p class="kd-note">${esc(c.note)}</p>` : '')) +
    (c.opts ? section('Opções', `<dl class="kd-opts">${c.opts.map(([o, what]) => `<dt><span class="cmd-opt">${esc(o)}</span></dt><dd>${esc(what)}</dd>`).join('')}</dl>`) : '') +
    (c.ex ? section(c.ex.length > 1 ? 'Exemplos' : 'Exemplo', c.ex.map(line).join('')) : '') +
    `<div class="dlg-section"><dl class="facts">${known ? `<div><dt>Cota</dt><dd>${esc(cost)}</dd></div>` : ''}${where ? `<div><dt>Onde funciona</dt><dd>${where} · <a href="#grupos" data-act="groups">ver grupos</a></dd></div>` : ''}</dl></div>` +
    section('Nome do comando', `<input type="text" class="kd-name" id="kd-name" value="${esc(draft.cmds[k])}" placeholder="${esc(saved.fallback.toLowerCase())}" spellcheck="false" autocomplete="off" autocapitalize="off" maxlength="25" aria-label="Nome do comando" aria-describedby="kd-err">` +
      `<div class="kd-err" id="kd-err" hidden></div><div class="source muted">${sourceText(k)}</div>` +
      `<p class="kd-note">O nome novo vale na hora, nos grupos e no menu do bot. Maiúsculas não importam.${also.length ? ` Também funciona como <span class="mono">${also.map(esc).join('</span> e <span class="mono">')}</span>.` : ''}</p>`);
  syncCmdDlg();
}

/** Erro do nome e rodapé, sem redesenhar o campo em que se está digitando. */
function syncCmdDlg() {
  const err = commandErrors()[kd.key] || '';
  $('kd-name').classList.toggle('bad', !!err);
  $('kd-name').setAttribute('aria-invalid', String(!!err));
  $('kd-err').hidden = !err; $('kd-err').textContent = err;
  setHTML($('kd-foot'), (kd.msg ? `<div class="gd-msg ${kd.err ? 'err' : ''}" role="status">${esc(kd.msg)}</div>` : '') +
    `<span class="grow"></span><button type="button" data-act="close">Fechar</button><button type="button" class="primary" data-act="save" ${changedKeys(CMD_KEYS).length && !err ? '' : 'disabled'}>Salvar</button>`);
}

function cmdMsg(text, err = false) { kd.msg = text; kd.err = err; syncCmdDlg(); }
// o aviso da página fica atrás da gaveta: aqui, o resultado aparece no rodapé dela
async function saveCmdDlg() {
  const bad = Object.keys(commandErrors()).find((k) => k !== kd.key);
  if (bad) return cmdMsg(`Não salvei: o nome ${draft.cmds[bad] || '(vazio)'}, de “${cmdInfo(bad).help || bad}”, também foi mudado e não vale. Corrija ou descarte antes.`, true);
  $('kd-foot').querySelector('[data-act=save]').disabled = true;
  if (await saveKeys(CMD_KEYS, (why) => { $('kd-foot')._html = null; cmdMsg(`Não salvei: ${why}`, true); })) $('kdlg').close();
}

async function resetName(key) {
  if (await save({ [key]: null }, (why) => cmdMsg(`Não mudei: ${why}`, true))) cmdMsg('Voltou ao valor do .env. Já está valendo no bot.');
}

$('kd-body').addEventListener('input', (ev) => {
  if (ev.target.id !== 'kd-name') return;
  draft.cmds[kd.key] = ev.target.value; kd.msg = '';
  syncCmdDlg(); renderCommandList(); draftChanged();
});

$('kd-body').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.target.id !== 'kd-name') return;
  const b = $('kd-foot').querySelector('[data-act=save]');
  if (!b.disabled) b.click();
});

$('kdlg').addEventListener('click', (ev) => {
  if (ev.target === $('kdlg')) return $('kdlg').close();
  const act = (ev.target.closest('[data-act]') || { dataset: {} }).dataset.act;
  if (act === 'save') saveCmdDlg();
  else if (act === 'close' || act === 'groups') $('kdlg').close();
});

$('kd-close').addEventListener('click', () => $('kdlg').close());
$('kdlg').addEventListener('close', () => { // o foco volta para o comando na lista (que foi redesenhada)
  const el = kd && $('cmds').querySelector(`[data-cmd="${CSS.escape(kd.key)}"] [data-act=open]`);
  if (el) el.focus({ preventScroll: true });
});
