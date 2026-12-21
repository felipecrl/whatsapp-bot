'use strict';
/**
 * 🖥️ Painel do bot no navegador (http://localhost:3210 por padrão). Servidor HTTP do próprio Node,
 * sem dependências. Aqui fica quem pode entrar e o caminho até a rota; o que cada rota faz está em
 * routes/, um arquivo por assunto, e a página é pagina.html.
 *
 * Segurança:
 * - por padrão escuta só em 127.0.0.1: só o próprio Mac abre o painel;
 * - para abrir de fora (PAINEL_HOST=0.0.0.0, ex.: pelo Tailscale), PAINEL_SENHA é obrigatória;
 * - sem senha, só aceita os nomes localhost/127.0.0.1 no cabeçalho Host (contra DNS rebinding);
 * - mudanças só por POST com JSON e o cabeçalho X-Painel: um site aberto no navegador não
 *   consegue enviar isso sem permissão de CORS, que o painel nunca dá;
 * - a chave da IA, as dos conectores e a senha do painel nunca saem por aqui (a de um conector
 *   entra pelo painel, mas depois só dá para trocar ou apagar).
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const config = require('../config');
const hardware = require('./hardware');
const { Refusal, isLoopback, parseUrl, readJson, send } = require('./http');
const login = require('./login');
const { whatsapp } = require('./names');

const PAGE_FILE = path.join(__dirname, 'pagina.html');
const SUBJECTS = ['agora', 'avisos', 'conectores', 'config', 'controle', 'galeria', 'jogos', 'modelos', 'prompts'];

/**
 * 'MÉTODO /caminho' → função. Ela recebe { req, res, query, body } e devolve o que vai para a página
 * como JSON; se ela mesma responder (arquivo, cookie), não devolve nada.
 */
const routes = Object.assign({}, ...SUBJECTS.map((name) => require(`./routes/${name}`).routes));

/** O motivo para recusar o pedido antes de olhar a rota: [status, corpo]; null = pode seguir. */
function blocked(req) {
  // sem senha, o painel só vale para o próprio Mac: outro nome no Host = página maliciosa
  // tentando se passar pelo painel (DNS rebinding)
  if (!config.painel.password) {
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!isLoopback(hostname)) return [403, 'Painel só abre como http://localhost'];
  }
  if (req.method === 'POST') {
    const { origin } = req.headers;
    if (origin && origin !== `http://${req.headers.host}`) return [403, { error: 'origem não permitida' }];
    if (req.headers['x-painel'] !== '1' || !/^application\/json/.test(req.headers['content-type'] || '')) {
      return [400, { error: 'pedido sem o cabeçalho do painel' }];
    }
  }
  return null;
}

async function handle(req, res) {
  const refusal = blocked(req);
  if (refusal) return sendAny(res, ...refusal);
  const url = parseUrl(req.url);
  if (!url) return send(res, 400, { error: 'endereço inválido' });
  const { pathname } = url;

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return send(res, 200, fs.readFileSync(PAGE_FILE, 'utf8'), 'text/html; charset=utf-8');
  }
  if (!pathname.startsWith('/api/')) return sendAny(res, 404, 'Não encontrado');

  const name = `${req.method} ${pathname}`;
  const open = Object.hasOwn(login.routes, name);
  if (!open && !login.loggedIn(req)) return send(res, 401, { error: 'entre com a senha do painel' });
  if (!open && !Object.hasOwn(routes, name)) return send(res, 404, { error: 'rota desconhecida' });

  const run = open ? login.routes[name] : routes[name];
  const body = req.method === 'POST' ? await readJson(req) : {};
  const data = await run({ req, res, query: url.searchParams, body });
  return data === undefined ? undefined : send(res, 200, data);
}

/** Texto puro para quem abriu um endereço no navegador, JSON para a página. */
function sendAny(res, status, body) {
  send(res, status, body, typeof body === 'string' ? 'text/plain; charset=utf-8' : undefined);
}

/** Abre o painel (uma vez, em createBot). Nunca derruba o bot: se não abrir, só avisa. */
function startPainel(client, guard = null) {
  Object.assign(whatsapp, { client, guard });
  const { port, host, password } = config.painel;
  if (!port) {
    console.log('ℹ️  Painel desligado (PAINEL_PORT=0).');
    return null;
  }
  if (!isLoopback(host) && !password) {
    console.warn(
      `⚠️  Painel não abriu: com PAINEL_HOST=${host} ele fica acessível fora do Mac, então defina PAINEL_SENHA no .env.`
    );
    return null;
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const refusal = err instanceof Refusal ? err : { status: 500, message: 'erro interno do painel' };
      if (refusal !== err) console.warn(`⚠️  Painel: ${err.message}`);
      if (res.headersSent) return;
      // pedido que não foi lido até o fim (grande demais): fecha a conexão
      const close = req.complete ? {} : { Connection: 'close' };
      send(res, refusal.status, { error: refusal.message }, undefined, close);
    });
  });
  server.on('error', (err) => {
    const why = err.code === 'EADDRINUSE' ? `a porta ${port} já está em uso (outro bot aberto?)` : err.message;
    console.warn(`⚠️  Painel não abriu: ${why}. O bot segue funcionando sem ele.`);
  });
  server.listen(port, host, () => {
    const shown = isLoopback(host) ? 'localhost' : host === '0.0.0.0' || host === '::' ? os.hostname() : host;
    console.log(`🖥️  Painel: http://${shown}:${port}${password ? ' (com senha)' : ' (só neste Mac)'}`);
    hardware.start();
  });
  if (server.unref) server.unref();
  return server;
}

module.exports = { startPainel };
