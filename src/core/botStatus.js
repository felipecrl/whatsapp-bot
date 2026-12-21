'use strict';
/** Estado da conexão com o WhatsApp, para o painel (o bot.js e o waGuard atualizam). */

const state = {
  startedAt: Date.now(), // o processo do bot começou
  whatsapp: 'iniciando', // iniciando | aguardando QR | conectado | reconectando | desconectado
  since: Date.now(), // desde quando está nesse estado
  detail: '',
  account: null, // { name, number } do número conectado
  reconnects: 0,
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

module.exports = { setWhatsapp, setAccount, setQr, currentQr, snapshot };
