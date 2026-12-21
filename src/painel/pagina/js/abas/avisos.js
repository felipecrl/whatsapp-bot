/** Aba Avisos: o que o painel vigia e onde ele avisa. */
import { $, cap, clock, dur, esc, plural, setHTML } from '../base.js';
import { addTab, markDirty } from '../menu.js';
import { kpiTiles, toast } from '../pecas.js';
import { api } from '../api.js';
import { browserNotify, lastState, notifyOn } from '../estado.js';
import { sourceText } from '../config.js';

addTab('avisos', {
  title: 'Avisos', desc: 'O que o painel vigia e onde ele avisa quando algo cai.',
  load: loadAlerts, refresh: () => loadAlerts(true), every: 2, unsaved: () => alertChanges().length,
  owns: (key) => ALERT_KEYS.includes(key), reset: (key) => saveAlerts({ [key]: null }),
});

const ALERT_KEYS = ['ALERT_WHATSAPP', 'ALERT_TELEGRAM', 'ALERT_MAC'];
const CHECK_UP = { ia: 'No ar', comfy: 'No ar', whatsapp: 'Conectado', telegram: 'Conectado', fila: 'Andando' };
let alerts = null, adraft = null;
const alertChanges = () => (alerts && adraft ? ALERT_KEYS.filter((k) => String(adraft[k]) !== String(alerts.values[k])) : []);
async function loadAlerts(quiet) {
  try {
    const a = await api('/api/avisos');
    const keep = alertChanges().length > 0;
    alerts = a;
    if (!keep) adraft = { ...a.values };
    $('a-error').innerHTML = '';
    renderAlerts();
  } catch (err) { if (!quiet || !alerts) $('a-error').innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
}

function renderAlerts() {
  const a = alerts;
  const open = new Map(a.active.map((i) => [i.key, i]));
  const wa = lastState ? lastState.bot.whatsapp : 'conectado';
  setHTML($('a-checks'), kpiTiles(a.checks.map((c) => {
    const inc = open.get(c.key);
    if (inc) return ['err', esc(c.name), esc(cap(c.down)), `há <span data-since="${inc.startedAt}"></span>`];
    if (c.key === 'whatsapp' && wa !== 'conectado') return ['warn', esc(c.name), esc(cap(wa)), 'vira aviso depois de 1 min'];
    return ['ok', esc(c.name), CHECK_UP[c.key] || 'OK', 'funcionando'];
  })));
  const choices = [
    { value: 'off', label: 'Não mandar', help: 'Só o painel e o Mac avisam.' },
    { value: 'bot', label: 'No chat do próprio bot', help: `Mensagem para o próprio número${a.account && a.account.number ? ` (+${esc(a.account.number)})` : ''}: aparece na conversa consigo mesmo, no celular do bot.` },
    { value: 'admins', label: 'No privado dos admins', help: a.admins ? `${plural(a.admins, 'admin recebe', 'admins recebem')} cada aviso.` : 'Nenhum admin cadastrado (aba Cotas e admins): vai para o chat do próprio bot.' },
  ];
  setHTML($('opt-ALERT_WHATSAPP'), choices.map((c) => `<label class="choice"><input type="radio" name="ALERT_WHATSAPP" value="${c.value}" ${c.value === adraft.ALERT_WHATSAPP ? 'checked' : ''}><span class="radio"></span>` +
    `<span class="choice-main"><span class="choice-title">${esc(c.label)}${a.values.ALERT_WHATSAPP === c.value ? '<span class="badge use">em uso</span>' : ''}</span><span class="choice-sub">${c.help}</span></span></label>`).join(''));
  $('a-telegram').hidden = a.telegramAdmins == null; // Telegram desligado
  $('opt-ALERT_TELEGRAM').checked = adraft.ALERT_TELEGRAM === 'true';
  $('a-telegram-note').textContent = a.telegramAdmins
    ? `${plural(a.telegramAdmins, 'admin recebe', 'admins recebem')} no privado, inclusive quando o WhatsApp cai.`
    : 'Nenhum admin do Telegram ainda: mande /start para o bot, copie o seu ID e ponha na aba Cotas e admins.';
  $('opt-ALERT_MAC').checked = adraft.ALERT_MAC === 'true';
  $('opt-ALERT_MAC').disabled = !a.macAvailable;
  $('a-mac-note').textContent = a.macAvailable ? 'Aparece na central de notificações do Mac onde o bot roda.' : 'Só funciona com o bot rodando num Mac.';
  for (const k of ALERT_KEYS) if (a.options[k]) $(`src-${k}`).innerHTML = sourceText(k, a.options);
  renderBrowserNote();
  setHTML($('a-recent'), a.recent.length
    ? `<table><thead><tr><th>O quê</th><th>Detalhe</th><th>Começou</th><th>Durou</th><th>Situação</th></tr></thead><tbody>` +
      a.recent.map((i) => `<tr><td class="nowrap"><b>${esc(i.name)}</b> <span class="muted">${esc(i.state)}</span></td>` +
        `<td class="small muted" style="max-width:360px">${esc(i.detail || '—')}</td><td class="small nowrap">${clock(i.startedAt)}</td>` +
        `<td class="small nowrap">${i.endedAt ? dur(i.endedAt - i.startedAt) : `<span data-since="${i.startedAt}"></span>`}</td>` +
        `<td>${i.endedAt ? '<span class="pill ok">resolvido</span>' : '<span class="pill err">em aberto</span>'}</td></tr>`).join('') + `</tbody></table>`
    : '<div class="empty" style="padding:22px 18px">Nenhum aviso ainda. Quando algo cair, fica registrado aqui.</div>');
  updateAlertBar();
}

function renderBrowserNote() {
  const has = 'Notification' in window;
  const perm = has ? Notification.permission : 'denied';
  $('a-browser').checked = notifyOn() && perm === 'granted';
  $('a-browser').disabled = !has;
  $('a-browser-note').textContent = !has
    ? 'Este navegador não mostra notificações por este endereço. Abra o painel pelo próprio computador do bot (127.0.0.1 ou localhost).'
    : perm === 'denied'
      ? 'O navegador bloqueou as notificações deste painel. Libere nas configurações do site e ligue de novo.'
      : 'Só enquanto o painel estiver aberto numa aba. Fica salvo só neste navegador.';
}

function updateAlertBar() {
  const n = alertChanges().length;
  $('savebar-avisos').hidden = !n;
  $('savebar-avisos-text').textContent = `${n} opção(ões) alterada(s), ainda não salva(s)`;
  markDirty('avisos', n);
}

$('view-avisos').addEventListener('input', (ev) => {
  const el = ev.target;
  if (!adraft) return;
  if (el.name === 'ALERT_WHATSAPP') adraft.ALERT_WHATSAPP = el.value;
  else if (el.id === 'opt-ALERT_TELEGRAM') adraft.ALERT_TELEGRAM = String(el.checked);
  else if (el.id === 'opt-ALERT_MAC') adraft.ALERT_MAC = String(el.checked);
  else return;
  updateAlertBar();
});

async function saveAlerts(changes) {
  try {
    alerts = await api('/api/config', { changes, view: 'avisos' });
    adraft = { ...alerts.values };
    renderAlerts();
    toast('Salvo. Já está valendo no bot.');
  } catch (err) { toast(`Não salvei: ${err.message}`, true); }
}

$('a-save').addEventListener('click', () => {
  const changes = {};
  for (const k of alertChanges()) changes[k] = String(adraft[k]);
  if (Object.keys(changes).length) saveAlerts(changes);
});

$('a-discard').addEventListener('click', () => { adraft = { ...alerts.values }; renderAlerts(); });
$('a-browser').addEventListener('change', async (ev) => {
  const set = (v) => { try { localStorage.setItem('painel-notificar', v); } catch { /* sem localStorage */ } };
  if (!ev.target.checked) { set('0'); return renderBrowserNote(); }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') { renderBrowserNote(); return toast('O navegador não deixou mostrar notificações.', true); }
  set('1');
  renderBrowserNote();
  browserNotify('Notificações do painel ligadas', 'Quando algo cair, o aviso aparece aqui (com o painel aberto numa aba).', 'painel-teste');
});

$('a-test').addEventListener('click', async () => {
  if (alertChanges().length) return toast('Salve as mudanças antes de testar.', true);
  $('a-test').disabled = true;
  try {
    const r = await api('/api/avisos/testar', {});
    alerts = r;
    renderAlerts();
    const t = r.test;
    const parts = [{
      enviado: `mandei no WhatsApp (${plural(t.count || 0, 'conversa', 'conversas')})`,
      desligado: 'o WhatsApp está desligado nos avisos',
      'sem conexão': 'não mandei no WhatsApp: ele não está conectado',
      'sem destinatário': 'não achei para quem mandar no WhatsApp',
    }[t.whatsapp] || t.whatsapp];
    if (t.telegram != null) parts.push(t.telegram ? `mandei no Telegram (${plural(t.telegram, 'admin', 'admins')})` : 'não mandei no Telegram: nenhum admin recebeu');
    if (r.values.ALERT_MAC === 'true' && r.macAvailable) parts.push('mandei a notificação do Mac');
    if (notifyOn()) { browserNotify('Teste de aviso', 'Se você viu isto, as notificações deste navegador funcionam.', 'painel-teste'); parts.push('mandei a notificação deste navegador'); }
    $('a-test-res').textContent = `${cap(parts.join(', '))}.`;
  } catch (err) { toast(err.message, true); }
  $('a-test').disabled = false;
});
