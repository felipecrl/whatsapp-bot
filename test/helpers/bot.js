'use strict';
/**
 * Liga o bot de verdade, numa cópia do projeto, com o Telegram, o WhatsApp, a IA e o ComfyUI de mentira. O
 * teste manda mensagens como se fosse o grupo e olha o que o bot respondeu.
 */
const { fork } = require('child_process');
const net = require('net');
const path = require('path');

const { createAi } = require('./fake-ai');
const { createComfy } = require('./fake-comfy');
const { TOKEN, createTelegram } = require('./fake-telegram');
const { copyProject, removeCopy } = require('./project');
const { sleep, waitFor } = require('./suite');

const GROUP = { id: -1001111111111, type: 'supergroup', title: 'Galera TG' };
const OTHER_GROUP = { id: -1002222222222, type: 'supergroup', title: 'Outro' };
const WA_GROUP = '120363000000000001@g.us';
const ANA = { id: 101, first_name: 'Ana <3', last_name: 'Souza', username: 'ana_s' };
const BIA = { id: 102, first_name: 'Bia' };
const ADMIN = { id: 900, first_name: 'Chefe', username: 'chefe' };

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function freePort() {
  const server = net.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Prepara tudo e, por padrão, liga o bot e espera os dois apps conectarem. */
async function openBot({ env = {}, start = true, quickRetry = false } = {}) {
  const dir = copyProject({ quickRetry });
  const telegram = createTelegram();
  const ai = createAi();
  const comfy = createComfy();
  const ports = { telegram: await listen(telegram.server), ai: await listen(ai.server), comfy: await listen(comfy.server), panel: await freePort() };
  let child = null;

  const bot = {
    dir,
    telegram,
    ai,
    comfy, // o ComfyUI de mentira (e a conta da Comfy, do ComfyUI pago)
    logs: '',
    exited: null, // código de saída, quando o bot encerra
    whatsapp: [], // o que o bot mandou para o WhatsApp de mentira
    panelUrl: `http://127.0.0.1:${ports.panel}`,

    /** Abre o processo do bot, sem esperar nada. */
    launch(extra = {}) {
      bot.logs = '';
      bot.whatsapp = [];
      bot.exited = null;
      child = fork('index.js', [], {
        cwd: dir,
        silent: true,
        execArgv: ['-r', path.join(__dirname, 'fake-whatsapp.js')],
        // só estas variáveis: nada do terminal nem do .env de quem roda o teste
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TZ: 'America/Sao_Paulo',
          TELEGRAM_BOT_TOKEN: TOKEN,
          TELEGRAM_API_BASE: `http://127.0.0.1:${ports.telegram}`,
          AI_BASE_URL: `http://127.0.0.1:${ports.ai}/v1`,
          AI_API_KEY: 'x',
          AI_MODEL: 'modelo',
          COMFYUI_BASE_URL: `http://127.0.0.1:${ports.comfy}`,
          COMFY_API_URL: `http://127.0.0.1:${ports.comfy}/comfy-org`, // nunca a api.comfy.org de verdade
          ALLOWED_GROUPS: `${WA_GROUP},${GROUP.id}@tg,${OTHER_GROUP.id}@tg`,
          ADMIN_IDS: '900@tg,901@tg',
          PAINEL_PORT: String(ports.panel),
          ALERT_MAC: 'false',
          MAX_PER_DAY: '50',
          ...env,
          ...extra,
        },
      });
      const current = child;
      child.stdout.on('data', (data) => { bot.logs += data; });
      child.stderr.on('data', (data) => { bot.logs += data; });
      child.on('message', (message) => bot.whatsapp.push(message));
      child.on('exit', (code) => { if (current === child) bot.exited = code; });
    },

    /** Liga e espera o Telegram e o WhatsApp conectarem. */
    async start(extra) {
      bot.launch(extra);
      if (!(await bot.sees(/Telegram conectado/))) throw new Error(`o bot não conectou no Telegram:\n${bot.logs.slice(-1500)}`);
      bot.order('ready');
      if (!(await bot.sees(/WhatsApp conectado/))) throw new Error(`o bot não conectou no WhatsApp:\n${bot.logs.slice(-1500)}`);
      await sleep(100);
    },

    async stop() {
      if (!child || child.exitCode !== null || child.signalCode) return;
      const gone = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGKILL');
      await gone;
    },

    async restart(extra) {
      await bot.stop();
      await bot.start(extra);
    },

    async close() {
      await bot.stop();
      for (const server of [telegram.server, ai.server, comfy.server]) {
        server.closeAllConnections();
        server.close();
      }
      removeCopy(dir);
    },

    /** Uma ordem para o WhatsApp de mentira: ready, kill, logout, fail, auto, message. */
    order(what, details = {}) {
      child.send({ do: what, ...details });
    },

    /** Espera um texto aparecer no terminal do bot. */
    sees: (pattern, ms) => waitFor(() => pattern.test(bot.logs), ms),

    /** Uma mensagem no Telegram. */
    say(text, { from = ANA, chat = GROUP, ...extra } = {}) {
      return telegram.message(from, chat, text, extra);
    },

    /** Marca o ponto atual; `since` devolve o que o bot mandou no Telegram desde ele. */
    mark: () => telegram.sent.length,
    since: (mark) => telegram.sent.slice(mark),
    textSince: (mark) => telegram.sent.slice(mark).map((call) => String(call.text || call.caption || '')).join('\n'),

    /** Manda uma mensagem e espera a resposta (ou `until`, um padrão no texto). */
    async ask(text, { until, count = 1, ms, ...where } = {}) {
      const mark = bot.mark();
      const aiMark = ai.calls.length;
      const logMark = bot.logs.length;
      bot.say(text, where);
      const answered = await waitFor(() => (until ? until.test(bot.textSince(mark)) : bot.since(mark).length >= count), ms);
      await sleep(40);
      return { answered: !!answered, sent: bot.since(mark), text: bot.textSince(mark), ai: ai.calls.slice(aiMark), logs: bot.logs.slice(logMark) };
    },

    /** Um pedido ao painel, como a página faz. */
    async api(url, body) {
      const options = body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel': '1' }, body: JSON.stringify(body) };
      const res = await fetch(bot.panelUrl + url, options);
      return { status: res.status, ...(await res.json()) };
    },
  };
  if (start) {
    try {
      await bot.start();
    } catch (err) {
      await bot.close();
      throw err;
    }
  }
  return bot;
}

/** Roda o roteiro com um bot só para ele e limpa tudo no fim, mesmo se falhar. */
async function withBot(options, script) {
  const bot = await openBot(options);
  try {
    await script(bot);
  } finally {
    await bot.close();
  }
}

module.exports = { ADMIN, ANA, BIA, GROUP, OTHER_GROUP, WA_GROUP, listen, openBot, withBot };
