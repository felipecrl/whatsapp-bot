'use strict';
/** O que entra e o que sai do painel: leitura do pedido, resposta e os cabeçalhos de segurança. */
const MAX_BODY = 64 * 1024;

function isLoopback(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\./.test(h);
}

function parseUrl(path) {
  try {
    return new URL(path, 'http://painel');
  } catch {
    return null; // ex.: "//"
  }
}

function readCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function send(res, status, body, type = 'application/json; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    // só roda script que veio de um arquivo do painel: um texto com <script> no meio não executa.
    // Estilo dentro da página pode: os gráficos e as cores dos avatares usam style="…".
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    ...extraHeaders,
  });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        // para de ler e responde 413 (o send fecha a conexão); o resto do corpo é descartado
        req.removeAllListeners('data');
        req.pause();
        reject(refuse(413, 'pedido grande demais'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('não é um objeto');
        resolve(body);
      } catch {
        reject(refuse(400, 'JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

/** Um erro que o painel mostra a quem pediu. Os outros viram "erro interno" e só aparecem no terminal. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (status, message) => new Refusal(status, message);

/** Roda `fn` tratando os erros dela como recusas (ex.: "valor inválido"), com a mensagem na tela. */
async function refusing(fn) {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof Refusal ? err : refuse(400, err.message);
  }
}

module.exports = { Refusal, isLoopback, parseUrl, readCookies, readJson, refuse, refusing, send };
