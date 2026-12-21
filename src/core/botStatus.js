'use strict';
/** Estado das conexões com o WhatsApp (bot.js e waGuard atualizam) e com o Telegram (src/telegram), para o painel. */

const state = {
  startedAt: Date.now(), // o processo do bot começou
  whatsapp: 'iniciando', // iniciando | aguardando QR | conectado | reconectando | desconectado
  since: Date.now(), // desde quando está nesse estado
  detail: '',
  account: null, // { name, number } do número conectado
  reconnects: 0,
  // null = desligado (sem TELEGRAM_BOT_TOKEN); value: iniciando | conectado | desconectado
  telegram: null, // { value, since, detail, account: { name, username } }
};

function setWhatsapp(value, detail = '') {
  if (value === 'reconectando' && state.whatsapp !== 'reconectando') state.reconnects += 1;
  if (state.whatsapp !== value) state.since = Date.now();
  state.whatsapp = value;
  state.detail = String(detail || '').slice(0, 200);
}

function setAccount(info) {
  state.account = info && info.wid ? { name: info.pushname || '', number: info.wid.user || '' } : null;
}

function setTelegram(value, detail = '') {
  const old = state.telegram;
  state.telegram = {
    value,
    since: old && old.value === value ? old.since : Date.now(),
    detail: String(detail || '').slice(0, 200),
    account: old ? old.account : null,
  };
}

function setTelegramAccount(account) {
  state.telegram = { ...state.telegram, account };
}

// O QR code de login (só enquanto o WhatsApp pede): o painel desenha para escanear de lá.
// Fica fora do snapshot: o painel só pede quando o estado é "aguardando QR".
let qr = null;
function setQr(value) {
  qr = value ? { text: String(value), at: Date.now() } : null;
}
function currentQr() {
  return state.whatsapp === 'aguardando QR' ? qr : null;
}

function snapshot() {
  return { ...state };
}

module.exports = { setWhatsapp, setAccount, setTelegram, setTelegramAccount, setQr, currentQr, snapshot };
