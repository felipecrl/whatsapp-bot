/** Aba Grupos: onde o bot responde e quais comandos cada grupo pode usar. */
import { $, esc, fold, icon, num, plural, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import { APP_NAME, appOf, groupAvatar, kpiTiles, membersText, toast } from '../pecas.js';
import {
  answersIn, cfg, changedKeys, configShown, discard, draft, draftChanged, draftFrom, GROUP_KEYS, loadConfig,
  ruleOf, saveKeys,
} from '../config.js';
import { cmdCats, cmdInfo } from '../comandos-info.js';

addTab('grupos', {
  title: 'Grupos', desc: 'Onde o bot responde e quais comandos cada grupo pode usar.',
  load: loadConfig, unsaved: () => changedKeys(GROUP_KEYS).length,
});

configShown.on(() => {
  sortGroups(); renderGroups();
  if ($('gdlg').open) renderGroupDlg();
});

draftChanged.on(() => {
  const n = changedKeys(GROUP_KEYS).length;
  $('savebar-grupos').hidden = !n;
  if (n) $('savebar-grupos-text').textContent = groupChangesText();
  markDirty('grupos', n);
  renderGroupKpis();
});

const GROUPS_AT_ONCE = 40; // por parte da lista; o resto vem no "Mostrar mais" (se faltarem mais de 10)
let gApp = ''; // filtro: '' | whatsapp | telegram
let gOffOpen = false; // a parte "Desligados" aberta
const gMore = new Set(); // partes em que o "Mostrar mais" já foi clicado
let gOn = new Set(); // quem aparece em "Respondendo"

function renderGroups() {
  for (const r of document.querySelectorAll('input[name=g-mode]')) r.checked = r.value === draft.mode;
  $('opt-direct').checked = draft.allowDirect;
  $('opt-welcome').checked = draft.welcome;
  const g = cfg.groups;
  if (!g.ok) {
    $('groups').innerHTML = `<div class="notice" style="margin:14px 18px">Não consegui ler os grupos: ${esc(g.error)}. As regras salvas continuam valendo.</div>` + orphanList([]);
    return;
  }
  // depois de redesenhar, o foco volta para o mesmo controle (quem usa o teclado não se perde)
  const a = document.activeElement;
  const keep = a && $('groups').contains(a) && a.dataset.act ? [groupIdOf(a), a.dataset.act] : null;
  const apps = { whatsapp: 0, telegram: 0 };
  for (const x of g.groups) apps[appOf(x)]++;
  if (!apps[gApp]) gApp = '';
  $('g-app').hidden = !apps.whatsapp || !apps.telegram; // com um app só, não há o que filtrar
  setHTML($('g-app'), [['', 'Todos', g.groups.length], ['whatsapp', 'WhatsApp', apps.whatsapp], ['telegram', 'Telegram', apps.telegram]].map(([v, label, n]) =>
    `<button type="button" data-app="${v}" aria-pressed="${v === gApp}">${v ? `<svg class="ic ${v}" aria-hidden="true"><use href="#i-${v}"/></svg>` : ''}${label}<span class="n">${num(n)}</span></button>`).join(''));

  const q = fold($('g-search').value.trim());
  const shown = g.groups.filter((x) => (!gApp || appOf(x) === gApp) && (!q || fold(x.name).includes(q) || x.id.toLowerCase().includes(q)));
  const base = draftFrom(cfg);
  const on = shown.filter((x) => gOn.has(x.id)), off = shown.filter((x) => !gOn.has(x.id));
  const list = (items, key) => {
    const cut = gMore.has(key) || items.length <= GROUPS_AT_ONCE + 10 ? items : items.slice(0, GROUPS_AT_ONCE);
    return `<div class="grp-list">${cut.map((x) => groupRow(x, base)).join('')}</div>` +
      (cut.length < items.length ? `<button type="button" class="grp-more" data-act="more" data-key="${key}">Mostrar mais ${num(items.length - cut.length)}</button>` : '');
  };
  let html;
  if (!g.groups.length) html = '<div class="empty">O bot não está em nenhum grupo.</div>';
  else if (!shown.length) html = '<div class="empty">Nenhum grupo com esse nome.</div>';
  else if (draft.mode === 'all') html = list(on, 'on');
  else {
    // quem está desligado fica recolhido, menos na busca ou quando não há nenhum ligado
    const always = !!q || !on.length, open = gOffOpen || always;
    const title = (name, items) => `${name} <span class="n">${num(items.length)}</span>`;
    html = (on.length ? `<div class="grp-sec">${title('Respondendo', on)}</div>${list(on, 'on')}` : '') +
      (off.length ? (always ? `<div class="grp-sec">${title('Desligados', off)}</div>`
        : `<button type="button" class="grp-sec" data-act="off" aria-expanded="${open}">${title('Desligados', off)}${icon('right')}</button>`) + (open ? list(off, 'off') : '') : '');
  }
  $('groups').innerHTML = html + orphanList(g.groups.map((x) => x.id.toLowerCase()), !!g.missing);
  if (g.missing) $('groups').insertAdjacentHTML('afterbegin', `<div class="notice" style="margin:14px 18px">Faltam os grupos do WhatsApp: ${esc(g.missing)}. As regras deles continuam valendo.</div>`);
  if (keep) {
    const el = [...$('groups').querySelectorAll(`[data-act="${keep[1]}"]`)].find((x) => groupIdOf(x) === keep[0]);
    if (el) el.focus();
  }
}

/** Separa ligados e desligados. Não roda a cada clique: o grupo só troca de parte depois de salvar. */
function sortGroups() {
  gOn = new Set((cfg.groups.ok ? cfg.groups.groups : []).filter((x) => answersIn(draft, x.id)).map((x) => x.id));
}

const groupIdOf = (el) => { const box = el.closest('[data-group]'); return box ? box.dataset.group : ''; };
const sameRule = (a, b) => String(a) === String(b) && !a === !b;
const groupChanged = (base, id) => answersIn(base, id) !== answersIn(draft, id) || !sameRule(ruleOf(base, id), ruleOf(draft, id));
function ruleText(id) {
  const rule = ruleOf(draft, id);
  if (!rule) return 'todos os comandos';
  return rule.length ? `${num(rule.length)} de ${num(cfg.commands.length)} comandos` : 'nenhum comando';
}

function groupRow(gr, base) {
  const on = answersIn(draft, gr.id);
  const sub = [on ? ruleText(gr.id) : '', membersText(gr)].filter(Boolean).join(' · ') || 'o bot não responde aqui';
  return `<div class="grp ${on ? '' : 'off'}" data-group="${esc(gr.id)}">${groupAvatar(gr)}` +
    `<div class="grp-main"><button type="button" class="grp-open" data-act="open" title="${esc(gr.name)}" aria-label="${esc(`${gr.name}, ${APP_NAME[appOf(gr)]}, ${sub}`)}">` +
    `<span class="grp-name"><span>${esc(gr.name)}</span>${groupChanged(base, gr.id) ? '<i title="alterado, falta salvar"></i>' : ''}</span></button><div class="grp-sub">${esc(sub)}</div></div>` +
    // com "Em todos os grupos" não há o que ligar ou desligar aqui
    (draft.mode === 'all' ? '' : `<label class="switch" title="O bot responde neste grupo"><input type="checkbox" data-act="answer" aria-label="${esc(`Responder em ${gr.name}`)}" ${on ? 'checked' : ''}><span></span></label>`) +
    `${icon('right')}</div>`;
}

/** "3 grupos alterados e 1 opção alterada · falta salvar" */
function groupChangesText() {
  const base = draftFrom(cfg);
  const groups = cfg.groups.ok && base.mode === draft.mode ? cfg.groups.groups.filter((x) => groupChanged(base, x.id)).length : 0;
  const options = (base.mode !== draft.mode) + (base.allowDirect !== draft.allowDirect) + (base.welcome !== draft.welcome);
  const parts = [groups && plural(groups, 'grupo alterado', 'grupos alterados'), options && plural(options, 'opção alterada', 'opções alteradas')].filter(Boolean);
  return `${parts.join(' e ') || 'Regras alteradas'} · falta salvar`;
}

function orphanList(knownLower, onlyTelegram = false) {
  const known = new Set(knownLower);
  const ids = new Set([...draft.allowed].map((x) => x.toLowerCase()).concat([...draft.commands.keys()]));
  const orphans = [...ids].filter((id) => !known.has(id) && (!onlyTelegram || id.endsWith('@tg')));
  if (!orphans.length || !knownLower.length) return '';
  return `<div class="notice" style="margin:12px 18px 16px">Regras para grupos em que o bot não está mais:` +
    orphans.map((id) => `<div class="row" style="margin-top:6px"><span class="mono">${esc(id)}</span><button class="link" data-orphan="${esc(id)}">remover</button></div>`).join('') + `</div>`;
}

function renderGroupKpis() {
  const g = cfg.groups, list = g.ok ? g.groups : [];
  const on = (x) => draft.mode === 'all' || draft.allowed.has(x.id);
  const members = list.reduce((a, x) => a + (x.members || 0), 0);
  const answering = list.filter(on).length;
  const limited = list.filter((x) => { const s = draft.commands.get(x.id.toLowerCase()); return on(x) && s && !s.has('all'); }).length;
  setHTML($('g-kpis'), kpiTiles([
    ['', 'Grupos do bot', g.ok ? num(list.length) : '—', g.ok ? `${num(members)} membros no total` : 'não consegui ler os grupos'],
    [answering ? 'ok' : 'warn', 'Respondendo em', g.ok ? `${num(answering)}<small>de ${num(list.length)}</small>` : '—', draft.mode === 'all' ? 'todos os grupos, inclusive novos' : 'só os grupos marcados'],
    ['', 'Comandos limitados', num(limited), limited ? `${limited === 1 ? 'grupo usa' : 'grupos usam'} só alguns comandos` : 'todos usam todos os comandos'],
    [draft.allowDirect ? 'ok' : '', 'Conversas diretas', draft.allowDirect ? 'Ligadas' : 'Desligadas', draft.allowDirect ? 'o bot atende no privado' : 'o privado do bot é ignorado'],
  ]));
}

function setAnswers(id, on) {
  if (on) draft.allowed.add(id); else draft.allowed.delete(id);
}

$('groups').addEventListener('change', (ev) => {
  if (ev.target.dataset.act !== 'answer') return;
  setAnswers(groupIdOf(ev.target), ev.target.checked);
  renderGroups(); draftChanged();
});

$('groups').addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act], [data-orphan]'); if (!el) return;
  if (el.dataset.act === 'open') return openGroup(groupIdOf(el));
  if (el.dataset.act === 'off') { gOffOpen = el.getAttribute('aria-expanded') !== 'true'; return renderGroups(); }
  if (el.dataset.act === 'more') { gMore.add(el.dataset.key); return renderGroups(); }
  const id = el.dataset.orphan; if (!id) return;
  for (const x of [...draft.allowed]) if (x.toLowerCase() === id) draft.allowed.delete(x);
  draft.commands.delete(id);
  renderGroups(); draftChanged();
});

$('g-app').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-app]'); if (!b) return;
  gApp = b.dataset.app; renderGroups();
});

// --- gaveta de um grupo: ligar, escolher os comandos e copiar a escolha para outros grupos
let gd = null; // { id, copy: mostrando a cópia, picked: Set de destinos, last: escolha guardada, msg }
const gdGroup = () => cfg.groups.ok && cfg.groups.groups.find((x) => x.id === gd.id);
function openGroup(id) {
  gd = { id, copy: false, picked: new Set(), last: null, msg: '' };
  renderGroupDlg();
  $('gdlg').showModal();
  $('gd-body').scrollTop = 0;
}

/** Os comandos por categoria (as mesmas da aba Comandos): [nome, [{ key, name, help }]]. */
function groupCats() {
  const left = new Map(cfg.commands.map((c) => [c.key, { key: c.key, name: c.label.split(' ')[0], help: '' }]));
  const groupKey = new Map(cfg.commandNames.map((x) => [x.key, x.group]));
  const cats = cmdCats().map(([name, , keys]) => [name, keys.map((k) => {
    const c = left.get(groupKey.get(k));
    if (c) { c.help = cmdInfo(k).help; left.delete(c.key); }
    return c;
  }).filter(Boolean)]);
  return [...cats, ['Outros', [...left.values()]]].filter(([, items]) => items.length);
}

const searchBox = (label) => `<label class="search">${icon('search')}<input type="search" id="gd-q" placeholder="Buscar" aria-label="${label}"></label>`;

function renderGroupDlg() {
  const gr = gdGroup();
  if (!gr) return $('gdlg').close();
  setHTML($('gd-head'), `${groupAvatar(gr)}<div class="grp-main"><div class="dlg-title" id="gd-title">${esc(gr.name)}</div>` +
    `<div class="grp-sub">${[APP_NAME[appOf(gr)], membersText(gr)].filter(Boolean).join(' · ')} · <span class="mono">${esc(gr.id)}</span></div></div>`);
  $('gd-body').innerHTML = gd.copy ? copyView(gr) : commandsView(gr);
  syncGroupDlg();
}

function commandsView(gr) {
  const on = answersIn(draft, gr.id), rule = ruleOf(draft, gr.id);
  const answer = draft.mode === 'all' ? ''
    : `<label class="gd-answer">O bot responde neste grupo<span class="switch"><input type="checkbox" data-act="answer" ${on ? 'checked' : ''}><span></span></span></label>`;
  if (!on) return `${answer}<p class="muted" style="margin:0">Ligue o grupo para escolher os comandos dele.</p>`;
  const choice = (value, title, sub) => `<label class="choice"><input type="radio" name="gd-rule" value="${value}" ${(value === 'all') === !rule ? 'checked' : ''}><span class="radio"></span>` +
    `<span class="choice-main"><span class="choice-title">${title}</span><span class="choice-sub">${sub}</span></span></label>`;
  return `${answer}<div class="choices two" role="radiogroup" aria-label="Comandos deste grupo">` +
    `${choice('all', 'Todos os comandos', 'Inclusive os que forem criados depois.')}${choice('some', 'Só os escolhidos', 'Um comando novo começa desligado.')}</div>` +
    (rule ? `<div class="gd-tools">${searchBox('Buscar comando')}<button type="button" class="ghost small" data-act="mark">Marcar todos</button><button type="button" class="ghost small" data-act="unmark">Desmarcar</button></div>` +
      groupCats().map(([name, items]) => `<div class="gc"><label class="gc-head"><input type="checkbox" data-act="cat">${esc(name)}<span class="n"></span></label><div class="gc-items">` +
        items.map((c) => `<label class="gc-item" title="${esc(c.help)}" data-find="${esc(fold(`${c.name} ${c.help} ${name}`))}"><input type="checkbox" data-act="cmd" data-cmd="${esc(c.key)}" ${rule.includes(c.key) ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('') +
        `</div></div>`).join('') + `<div class="empty" id="gd-none" hidden>Nenhum comando com esse nome.</div>` : '');
}

function copyView(gr) {
  const rule = ruleOf(draft, gr.id);
  const others = cfg.groups.groups.filter((x) => x.id !== gr.id && answersIn(draft, x.id));
  return `<p style="margin:0">Os grupos marcados ficam com os mesmos comandos de <b>${esc(gr.name)}</b> (${ruleText(gr.id)}).</p>` +
    `<div class="gd-tools">${searchBox('Buscar grupo')}<button type="button" class="ghost small" data-act="mark">Marcar todos</button><button type="button" class="ghost small" data-act="unmark">Desmarcar</button></div>` +
    others.map((x) => {
      const same = sameRule(rule, ruleOf(draft, x.id));
      return `<label class="gp" data-find="${esc(fold(x.name))}"><input type="checkbox" data-act="pick" data-id="${esc(x.id)}" ${same ? 'disabled' : ''} ${gd.picked.has(x.id) ? 'checked' : ''}>${groupAvatar(x)}` +
        `<span class="grp-main"><b>${esc(x.name)}</b><span class="grp-sub">${same ? 'já tem os mesmos comandos' : ruleText(x.id)}</span></span></label>`;
    }).join('') + `<div class="empty" id="gd-none" hidden>Nenhum grupo com esse nome.</div>`;
}

/** Busca, contagens e rodapé, sem redesenhar a lista (o foco e a rolagem ficam onde estão). */
function syncGroupDlg() {
  const body = $('gd-body');
  const q = $('gd-q') ? fold($('gd-q').value.trim()) : '';
  let found = 0;
  for (const el of body.querySelectorAll('[data-find]')) { el.hidden = !!q && !el.dataset.find.includes(q); found += !el.hidden; }
  if ($('gd-none')) $('gd-none').hidden = !!found;
  for (const box of body.querySelectorAll('.gc')) {
    const all = [...box.querySelectorAll('[data-act=cmd]')], marked = all.filter((x) => x.checked).length;
    const head = box.querySelector('[data-act=cat]');
    head.checked = marked === all.length; head.indeterminate = marked > 0 && marked < all.length;
    box.querySelector('.n').textContent = `${marked} de ${all.length}`;
    box.hidden = !box.querySelector('.gc-item:not([hidden])');
  }
  const on = answersIn(draft, gd.id);
  const others = cfg.groups.groups.some((x) => x.id !== gd.id && answersIn(draft, x.id));
  const msg = gd.msg ? `<div class="gd-msg ${gd.err ? 'err' : ''}" role="status">${esc(gd.msg)}</div>` : '';
  setHTML($('gd-foot'), msg + (gd.copy
    ? `<span class="grow"></span><button type="button" data-act="back">Voltar</button><button type="button" class="primary" data-act="paste" ${gd.picked.size ? '' : 'disabled'}>${gd.picked.size ? `Copiar para ${plural(gd.picked.size, 'grupo', 'grupos')}` : 'Copiar'}</button>`
    : `${on && others ? '<button type="button" class="ghost" data-act="copy">Copiar para outros grupos</button>' : ''}<span class="grow"></span><button type="button" data-act="close">Fechar</button><button type="button" class="primary" data-act="save" ${changedKeys(GROUP_KEYS).length ? '' : 'disabled'}>Salvar</button>`));
}

/** Depois de mexer no rascunho pela gaveta: a lista de trás e a barra de salvar acompanham. */
function groupEdited(redraw) {
  gd.msg = '';
  if (redraw) renderGroupDlg(); else syncGroupDlg();
  renderGroups(); draftChanged();
}

function readCommands() {
  draft.commands.set(gd.id.toLowerCase(), new Set([...$('gd-body').querySelectorAll('[data-act=cmd]:checked')].map((x) => x.dataset.cmd)));
}

$('gd-body').addEventListener('input', (ev) => { if (ev.target.id === 'gd-q') syncGroupDlg(); });
$('gd-body').addEventListener('change', (ev) => {
  const el = ev.target, lid = gd.id.toLowerCase();
  if (el.dataset.act === 'answer') {
    setAnswers(gd.id, el.checked);
    groupEdited(true);
    $('gd-body').querySelector('[data-act=answer]').focus();
  } else if (el.name === 'gd-rule') {
    if (el.value === 'all') { gd.last = draft.commands.get(lid); draft.commands.delete(lid); }
    else draft.commands.set(lid, gd.last || new Set(cfg.commands.map((c) => c.key))); // começa com tudo marcado
    groupEdited(true);
    $('gd-body').querySelector('[name=gd-rule]:checked').focus();
  } else if (el.dataset.act === 'cat') {
    // com a busca ligada, vale só para os comandos à vista
    for (const x of el.closest('.gc').querySelectorAll('.gc-item:not([hidden]) input')) x.checked = el.checked;
    readCommands(); groupEdited();
  } else if (el.dataset.act === 'cmd') { readCommands(); groupEdited(); }
  else if (el.dataset.act === 'pick') {
    if (el.checked) gd.picked.add(el.dataset.id); else gd.picked.delete(el.dataset.id);
    syncGroupDlg();
  }
});

$('gdlg').addEventListener('click', async (ev) => {
  if (ev.target === $('gdlg')) return $('gdlg').close();
  const b = ev.target.closest('button[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'close') $('gdlg').close();
  else if (act === 'mark' || act === 'unmark') {
    for (const x of $('gd-body').querySelectorAll('[data-find]:not([hidden]) input:not(:disabled)')) {
      x.checked = act === 'mark';
      if (gd.copy) { if (x.checked) gd.picked.add(x.dataset.id); else gd.picked.delete(x.dataset.id); }
    }
    if (gd.copy) syncGroupDlg(); else { readCommands(); groupEdited(); }
  } else if (act === 'copy' || act === 'back') {
    gd.copy = act === 'copy'; gd.picked.clear(); gd.msg = '';
    renderGroupDlg(); $('gd-body').scrollTop = 0; $('gd-body').focus();
  } else if (act === 'paste') {
    const set = draft.commands.get(gd.id.toLowerCase());
    for (const id of gd.picked) {
      if (set && !set.has('all')) draft.commands.set(id.toLowerCase(), new Set(set)); else draft.commands.delete(id.toLowerCase());
    }
    const n = gd.picked.size;
    gd.copy = false; gd.picked.clear();
    groupEdited(true);
    gd.msg = `Copiado para ${plural(n, 'grupo', 'grupos')}. Falta salvar.`; gd.err = false;
    syncGroupDlg(); $('gd-body').scrollTop = 0; $('gd-body').focus();
  } else if (act === 'save') {
    b.disabled = true;
    // o aviso da página fica atrás da gaveta: o erro aparece aqui dentro
    if (await saveGroups((why) => { gd.msg = `Não salvei: ${why}`; gd.err = true; $('gd-foot')._html = null; syncGroupDlg(); })) $('gdlg').close();
  }
});

$('gd-close').addEventListener('click', () => $('gdlg').close());
$('gdlg').addEventListener('close', () => { // o foco volta para o grupo na lista (que foi redesenhada)
  const el = gd && [...$('groups').querySelectorAll('[data-act=open]')].find((x) => groupIdOf(x) === gd.id);
  if (el) el.focus({ preventScroll: true });
});

for (const r of document.querySelectorAll('input[name=g-mode]')) {
  r.addEventListener('change', () => {
    draft.mode = r.value;
    // ao trocar para "só os marcados" sem nenhum marcado, começa com os grupos que já têm regra
    if (draft.mode === 'some' && !draft.allowed.size && cfg.groups.ok) {
      for (const gr of cfg.groups.groups) if (draft.commands.has(gr.id.toLowerCase())) draft.allowed.add(gr.id);
    }
    sortGroups(); renderGroups(); draftChanged();
  });
}

$('opt-direct').addEventListener('change', (ev) => { draft.allowDirect = ev.target.checked; draftChanged(); });
$('opt-welcome').addEventListener('change', (ev) => { draft.welcome = ev.target.checked; draftChanged(); });
$('g-refresh').addEventListener('click', () => loadConfig(true));
$('g-search').addEventListener('input', () => { if (cfg && draft) renderGroups(); });
async function saveGroups(onFail) {
  // ALLOWED_GROUPS vazio quer dizer "todos os grupos": "só os marcados" precisa de ao menos um
  if (draft.mode === 'some' && !draft.allowed.size) {
    (onFail || ((why) => toast(why, true)))('Ligue ao menos um grupo, ou escolha "Em todos os grupos".');
    return false;
  }
  return saveKeys(GROUP_KEYS, onFail);
}

$('g-save').addEventListener('click', () => saveGroups());
$('g-discard').addEventListener('click', discard);
