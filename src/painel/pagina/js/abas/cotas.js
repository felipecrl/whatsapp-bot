/** Aba Cotas e admins. */
import { $, clamp, esc, icon, num, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import { avatar, confirmDlg, kpiTiles, toast } from '../pecas.js';
import {
  cfg, changedKeys, configShown, discard, draft, draftChanged, loadConfig, QUOTA_KEYS, resetQuota, saveKeys,
} from '../config.js';

addTab('cotas', {
  title: 'Cotas e admins', desc: 'A cota diária, quanto cada pessoa usou hoje e quem é admin.',
  load: loadConfig, unsaved: () => changedKeys(QUOTA_KEYS).length,
});

configShown.on(renderQuota);
draftChanged.on(() => {
  const n = changedKeys(QUOTA_KEYS).length;
  $('savebar-cotas').hidden = !n;
  $('savebar-cotas-text').textContent = `${n} opção(ões) alterada(s), ainda não salva(s)`;
  markDirty('cotas', n);
  renderQuotaKpis();
});

function formatPhone(id) {
  const s = String(id);
  if (/@lid$/.test(s)) return 'ID interno do WhatsApp';
  if (/@tg$/.test(s)) return `Telegram · ID ${s.replace(/@tg$/, '')}`;
  const digits = s.replace(/@c\.us$/, '').replace(/\D/g, '');
  return digits ? `+${digits}` : s;
}

function renderPixPreview() {
  const key = String(draft.pix).trim();
  $('pix-preview').textContent = `🚫 Fulano, torrou suas ${String(draft.maxPerDay).trim() || cfg.quota.maxPerDay} consultas do dia.\nVai fazer alguma coisa útil até meia-noite.` +
    (key ? `\n\nQuer mais? Faz o PIX: ${key}` : '');
}

function renderQuota() {
  $('opt-max').value = draft.maxPerDay;
  $('opt-pending').value = draft.maxPending;
  $('opt-pix').value = draft.pix;
  renderPixPreview();
  const o = cfg.owner;
  $('owner').innerHTML = o
    ? `<div class="member"><span class="avatar bot">${icon('bot')}</span><div class="member-main"><b>${esc(o.name || 'número do bot')}</b><div class="small muted">+${esc(o.number)}</div></div><span class="pill plain ok">dono · sempre admin</span></div>`
    : '';
  const names = Object.fromEntries(cfg.admins.map((a) => [a.id, a.name]));
  $('admins').innerHTML = draft.admins.length
    ? draft.admins.map((id) => {
      const who = names[id] || formatPhone(id);
      return `<div class="member">${avatar(who, id)}<div class="member-main"><b>${esc(names[id] || 'sem nome')}</b><div class="small muted">${esc(formatPhone(id))}</div></div>` +
        `<button class="ghost danger" data-admin-del="${esc(id)}" title="Remover admin" aria-label="${esc(`Remover ${who}`)}">${icon('trash')}</button></div>`;
    }).join('')
    : `<div class="member muted small">Nenhum admin além do dono.</div>`;
  const u = [...cfg.usage].sort((a, b) => b.count - a.count);
  $('usage').innerHTML = u.length
    ? `<table><thead><tr><th>Pessoa</th><th>Usou hoje</th><th>Restam</th><th>Na fila</th><th></th></tr></thead><tbody>` +
      u.map((x) => {
        const limit = x.count + x.remaining;
        const p = limit ? x.count / limit : 1;
        const tone = p >= 1 ? 'crit' : p >= 0.8 ? 'warn' : '';
        return `<tr><td><div class="person">${avatar(x.name || formatPhone(x.id), x.id)}<div><b>${esc(x.name || 'sem nome')}</b><div class="muted small">${esc(formatPhone(x.id))}</div></div></div></td>` +
          `<td><div class="usage"><div class="meter ${tone}"><span style="width:${(clamp(p, 0, 1) * 100).toFixed(1)}%"></span></div><span><b>${x.count}</b> <span class="muted">de ${limit}</span></span></div></td>` +
          `<td>${x.remaining}</td><td>${x.pending || '—'}</td>` +
          `<td style="text-align:right"><button class="ghost small" data-reset-quota="${esc(x.id)}">${icon('refresh')}Zerar</button></td></tr>`;
      }).join('') + `</tbody></table>`
    : `<div class="empty">Ninguém usou a cota hoje.</div>`;
}

function renderQuotaKpis() {
  const u = cfg.usage;
  const used = u.reduce((a, x) => a + x.count, 0);
  const near = u.filter((x) => x.count + x.remaining > 0 && x.remaining / (x.count + x.remaining) <= 0.2).length;
  const admins = draft.admins.length + (cfg.owner ? 1 : 0);
  setHTML($('c-kpis'), kpiTiles([
    ['', 'Cota por pessoa', `${num(cfg.quota.maxPerDay)}<small>por dia</small>`, `até ${num(cfg.quota.maxPending)} na fila por vez`],
    ['', 'Usaram hoje', `${num(u.length)}<small>${u.length === 1 ? 'pessoa' : 'pessoas'}</small>`, `${num(used)} pedidos de IA contados`],
    [near ? 'warn' : 'ok', 'Perto do limite', num(near), near ? 'com 20% ou menos da cota' : 'ninguém perto do limite'],
    ['', 'Admins', num(admins), 'contando o dono · sem cota'],
  ]));
}

$('opt-max').addEventListener('input', (ev) => { draft.maxPerDay = ev.target.value; draftChanged(); });
$('opt-pending').addEventListener('input', (ev) => { draft.maxPending = ev.target.value; draftChanged(); });
$('opt-max').addEventListener('input', renderPixPreview);
$('opt-pix').addEventListener('input', (ev) => { draft.pix = ev.target.value; renderPixPreview(); draftChanged(); });
$('admin-add').addEventListener('click', () => {
  const raw = $('admin-new').value.trim();
  const id = /@(c\.us|lid)$/.test(raw) || /^\d+@tg$/i.test(raw) ? raw.toLowerCase() : raw.replace(/\D/g, '');
  if (!id || (!id.endsWith('@tg') && id.replace(/\D/g, '').length < 10)) return toast('Digite o número com DDI e DDD (ex.: 5511999999999) ou o ID do Telegram (ex.: 123456789@tg).', true);
  if (!draft.admins.includes(id)) draft.admins.push(id);
  $('admin-new').value = '';
  renderQuota(); draftChanged();
});

$('admin-new').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('admin-add').click(); });

$('view-cotas').addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-admin-del], [data-reset-quota]');
  if (!t) return;
  if (t.dataset.adminDel) {
    draft.admins = draft.admins.filter((x) => x !== t.dataset.adminDel);
    renderQuota(); draftChanged();
    return;
  }
  if (!(await confirmDlg({ title: 'Zerar a cota de hoje desta pessoa?', text: 'Ela volta a ter todos os pedidos do dia.', ok: 'Zerar' }))) return;
  try { await resetQuota(t.dataset.resetQuota); renderQuota(); toast('Cota zerada.'); } catch (err) { toast(err.message, true); }
});

$('c-save').addEventListener('click', () => saveKeys(QUOTA_KEYS));
$('c-discard').addEventListener('click', discard);
