'use strict';
/** Os pedidos aos serviços que falam o formato da OpenAI, com os erros traduzidos. */
const http = require('http');
const https = require('https');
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
 * Um POST sem o limite de 5 min de espera do fetch: há serviço que só responde quando a música ou o vídeo fica pronto.
 * Não segue redirecionamento (a chave só vai para o endereço combinado). Resolve com { ok, status, text }.
 */
function longPost(url, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const address = new URL(url);
    const data = Buffer.from(body);
    const req = (address.protocol === 'https:' ? https : http).request(address, { method: 'POST', headers: { ...headers, 'Content-Length': data.length }, signal }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(data);
  });
}

/**
 * headers: no lugar do Authorization, para quem recebe a chave de outro jeito. key: também some dos erros.
 * form: um FormData no lugar do JSON (as fotos vão assim para alguns serviços). long: espera o quanto o signal deixar.
 */
async function once(url, { key, headers, body, form, signal, long = false }) {
  let res;
  let text;
  const sent = { Accept: 'application/json', ...(headers || (key ? { Authorization: `Bearer ${key}` } : {})), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  try {
    if (long && body) {
      res = await longPost(url, { headers: sent, body: JSON.stringify(body), signal });
      text = res.text;
    } else {
      res = await fetch(url, {
        method: body || form ? 'POST' : 'GET',
        headers: sent,
        body: form || (body ? JSON.stringify(body) : undefined),
        redirect: 'error', // a chave só vai para o endereço combinado
        signal,
      });
      text = await res.text();
    }
  } catch {
    // a conexão caiu sem resposta: o serviço pode ter feito (e cobrado) o pedido
    throw Object.assign(cloudError('down', signal.aborted ? 'demorou demais' : 'sem conexão'), { dropped: true });
  }
  if (!res.ok) throw translate(res.status, text, key);
  try {
    return JSON.parse(text);
  } catch {
    throw cloudError('params', 'o endereço respondeu, mas não é um serviço de IA');
  }
}

/**
 * Um pedido, com uma segunda tentativa quando o serviço está cheio ou caiu no meio.
 * paid: o pedido custa caro (imagem, música, vídeo); se a conexão caiu sem resposta, não repete, para não pagar duas vezes.
 */
async function request(url, options) {
  try {
    return await once(url, options);
  } catch (err) {
    if (!(err instanceof CloudError) || !['busy', 'down'].includes(err.kind) || options.signal.aborted || (options.paid && err.dropped)) throw err;
    await sleep(RETRY_WAIT_MS);
    return once(url, options);
  }
}

/**
 * Pergunta de tempos em tempos (logo, 1 s, 2 s, 4 s, depois a cada 5 s) até check() devolver algo, ou o signal acabar.
 * Para os serviços que fazem o vídeo aos poucos e avisam quando fica pronto.
 */
async function poll(check, signal) {
  for (let n = 0; ; n++) {
    if (n) await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, Math.min(1000 * 2 ** (n - 1), 5000));
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(cloudError('down', 'demorou demais')); }, { once: true });
    });
    const done = await check();
    if (done) return done;
  }
}

/**
 * Baixa o arquivo pronto (imagem, vídeo) do endereço que o serviço mandou. Só https, ou o próprio endereço do serviço
 * (from), e sem a chave. max: o tamanho máximo, em bytes.
 */
async function download(address, { signal, from = '', max, what = 'o arquivo' }) {
  const ok = URL.canParse(address) && (new URL(address).protocol === 'https:' || (from && new URL(address).origin === new URL(from).origin));
  if (!ok) throw cloudError('params', `o serviço mandou um endereço estranho para ${what}`);
  let res;
  try {
    res = await fetch(address, { signal });
  } catch {
    throw cloudError('down', signal.aborted ? 'demorou demais' : `não consegui baixar ${what}`);
  }
  if (!res.ok) throw cloudError('down', `não consegui baixar ${what} (erro ${res.status})`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > max) throw cloudError('params', `${what} veio grande demais`);
  return data;
}

module.exports = { download, poll, request };
