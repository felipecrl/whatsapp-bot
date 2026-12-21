'use strict';
/**
 * Chamadas à Bot API do Telegram (https://core.telegram.org/bots/api), com o fetch do Node.
 * O token vai dentro da URL: nenhuma mensagem de erro sai daqui sem ele ser apagado.
 */
const diagnostics = require('diagnostics_channel');
const config = require('../config');

const MAX_429_RETRIES = 3;
const MAX_429_WAIT_SEC = 60;
const CONNECT_RETRIES = 2;

/**
 * Erros de quando a conexão nem abriu (DNS, TCP ou TLS): o Telegram não recebeu nada, então repetir
 * não manda a mensagem em dobro. O código do erro não basta para saber: um ECONNRESET pode ser no
 * TLS ou com a mensagem já entregue. Quem diz é o fetch do Node, por este canal, com o mesmo objeto
 * de erro que depois chega em err.cause.
 */
const connectErrors = new WeakSet();
diagnostics.subscribe('undici:client:connectError', ({ error }) => {
  if (error) connectErrors.add(error);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function redact(text) {
  const { token } = config.telegram;
  return token ? String(text).split(token).join('<token>') : String(text);
}

/** Error com .code (o error_code do Telegram, ou o código de rede) e .retryAfter (segundos). */
function apiError(message, code = null, retryAfter = 0) {
  return Object.assign(new Error(redact(message)), { code, retryAfter });
}

function networkError(err, what) {
  const cause = err.cause || err;
  if (err.name === 'TimeoutError') return apiError(`${what}: o Telegram não respondeu a tempo`, err.name);
  const error = apiError(`${what}: sem conexão com o Telegram (${cause.code || cause.message})`, cause.code);
  return Object.assign(error, { notSent: connectErrors.has(cause) });
}

/** Corpo do pedido: JSON, ou formulário quando há arquivo ({ campo, data, filename, mimetype }). */
function buildBody(params, file) {
  const clean = Object.entries(params).filter(([, v]) => v !== undefined && v !== null);
  if (!file) {
    return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(clean)) };
  }
  const form = new FormData();
  for (const [key, value] of clean) form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  form.append(file.field, new Blob([file.data], { type: file.mimetype }), file.filename);
  return { body: form };
}

async function once(method, params, file, timeoutMs) {
  const url = `${config.telegram.apiBase}/bot${config.telegram.token}/${method}`;
  let res;
  let data;
  try {
    res = await fetch(url, { method: 'POST', ...buildBody(params, file), signal: AbortSignal.timeout(timeoutMs) });
    data = await res.json();
  } catch (err) {
    if (res) throw apiError(`${method}: resposta inesperada do Telegram (HTTP ${res.status})`, res.status);
    throw networkError(err, method);
  }
  if (data.ok) return data.result;
  throw apiError(
    `${method}: ${data.description || `HTTP ${res.status}`}`,
    data.error_code || res.status,
    (data.parameters && data.parameters.retry_after) || 0
  );
}

/**
 * Chama um método da API. Espera e repete quando o Telegram pede (429: passou do limite de
 * mensagens) e quando a conexão nem abriu; os outros erros sobem para quem chamou.
 */
async function call(method, params = {}, { file = null, timeoutMs = file ? 120000 : 30000 } = {}) {
  let limited = 0;
  let offline = 0;
  for (;;) {
    try {
      return await once(method, params, file, timeoutMs);
    } catch (err) {
      if (err.code === 429 && limited < MAX_429_RETRIES && err.retryAfter <= MAX_429_WAIT_SEC) {
        limited += 1;
        await sleep((err.retryAfter || 1) * 1000);
      } else if (err.notSent && offline < CONNECT_RETRIES) {
        offline += 1;
        await sleep(1000 * offline);
      } else {
        throw err;
      }
    }
  }
}

/** Baixa um arquivo recebido (o Telegram libera até 20 MB para bots). */
async function download(fileId) {
  const info = await call('getFile', { file_id: fileId });
  let res;
  try {
    res = await fetch(`${config.telegram.apiBase}/file/bot${config.telegram.token}/${info.file_path}`, {
      signal: AbortSignal.timeout(60000),
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw networkError(err, 'baixar arquivo');
  }
  throw apiError(`baixar arquivo: HTTP ${res.status}`, res.status);
}

module.exports = { call, download };
