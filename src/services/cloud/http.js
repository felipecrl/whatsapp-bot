'use strict';
/** Os pedidos aos serviços que falam o formato da OpenAI, com os erros traduzidos. */
const { CloudError, cloudError, shorten } = require('./errors');

const RETRY_WAIT_MS = 1500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** O código e o texto do erro. Cada serviço embrulha o seu de um jeito: { error: {…} }, [{ error }], { error: "…" }, { detail }. */
function readError(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { code: '', message: '' }; // uma página de erro em HTML não explica nada
  }
  const root = Array.isArray(body) ? body[0] || {} : body || {};
  const error = root.error && typeof root.error === 'object' ? root.error : { message: root.error || root.detail || root.message, code: root.code };
  const message = typeof error.message === 'string' ? error.message : JSON.stringify(error.message || '');
  return { code: [error.code, error.type, error.status].filter(Boolean).join(' '), message };
}

function translate(status, text, key) {
  const { code, message } = readError(text);
  if (status === 402 || /insufficient_quota|credit_balance|billing|insufficient balance/i.test(`${code} ${message}`)) return cloudError('credits');
  // o Gemini e o xAI respondem 400 para uma chave errada
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(message))) return cloudError('key');
  if (status === 404 || /model_not_found/i.test(code)) return cloudError('model');
  // os filtros de conteúdo dos serviços de imagem respondem 400
  if (/moderation|safety|content.?(policy|blocked)|prohibited|recitation|blocklist/i.test(`${code} ${message}`)) return cloudError('refused');
  if (status === 429) return cloudError('busy');
  if (status === 408 || status >= 500) return cloudError('down', `erro ${status}`);
  return cloudError('params', `o serviço respondeu erro ${status}${message ? `: ${shorten(message, key)}` : ''}`);
}

/**
 * headers: no lugar do Authorization, para quem recebe a chave de outro jeito. key: também some dos erros.
 * form: um FormData no lugar do JSON (as fotos vão assim para alguns serviços).
 */
async function once(url, { key, headers, body, form, signal }) {
  let res;
  let text;
  try {
    res = await fetch(url, {
      method: body || form ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...(headers || (key ? { Authorization: `Bearer ${key}` } : {})), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: form || (body ? JSON.stringify(body) : undefined),
      redirect: 'error', // a chave só vai para o endereço combinado
      signal,
    });
    text = await res.text();
  } catch {
    throw cloudError('down', signal.aborted ? 'demorou demais' : 'sem conexão');
  }
  if (!res.ok) throw translate(res.status, text, key);
  try {
    return JSON.parse(text);
  } catch {
    throw cloudError('params', 'o endereço respondeu, mas não é um serviço de IA');
  }
}

/** Um pedido, com uma segunda tentativa quando o serviço está cheio ou caiu no meio. */
async function request(url, options) {
  try {
    return await once(url, options);
  } catch (err) {
    if (!(err instanceof CloudError) || !['busy', 'down'].includes(err.kind) || options.signal.aborted) throw err;
    await sleep(RETRY_WAIT_MS);
    return once(url, options);
  }
}

module.exports = { request };
