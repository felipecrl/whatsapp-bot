'use strict';

/**
 * 🩺 Auto-recuperação da aba do WhatsApp Web.
 *
 * Quando a aba do Chrome morre (frame principal desconectado, aba travou, Chrome
 * fechou), TODA chamada ao WhatsApp passa a falhar com
 * "Attempted to use detached Frame '...'" — e page.reload() NÃO resolve, porque o
 * próprio reload passa pelo frame morto. A única saída é reiniciar o cliente:
 * fecha o Chrome e abre de novo com a sessão salva em .wwebjs_auth (sem QR).
 *
 * Uso:
 *   const wa = createWaGuard(client);
 *   await wa.run('enviar a música', () => chat.sendMessage(media));
 *
 * run() espera a reconexão se ela estiver em andamento; se o envio falhar porque a
 * aba morreu, reinicia o cliente e tenta mais uma vez.
 */

const fs = require('fs');
const path = require('path');
const botStatus = require('./botStatus');

const DEAD_PAGE_RE =
  /detached Frame|Execution context was destroyed|Target closed|Session closed|Connection closed|browser has disconnected|Navigating frame was detached|Requesting main frame too early/i;

const READY_TIMEOUT_MS = 180000; // inclui tempo para escanear QR se a sessão tiver caído
const INIT_TIMEOUT_MS = 120000;
const DESTROY_TIMEOUT_MS = 15000;
const MAX_RESTART_ATTEMPTS = 3;
const RETRY_LATER_MS = 5 * 60 * 1000;
const SUPERVISED = process.env.BOT_SUPERVISED === '1'; // npm run start:forever religa o bot

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, message) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

function isDeadPageError(err) {
  return DEAD_PAGE_RE.test(String((err && err.message) || err));
}

/**
 * keepRunning(): o bot tem outro app no ar (Telegram)? Então o WhatsApp fora do ar não encerra o
 * processo: ele fica desconectado e tenta de novo depois.
 */
function createWaGuard(client, { keepRunning = () => false } = {}) {
  let ready = false;
  let restarting = null; // Promise enquanto reinicia
  let retryTimer = null; // próxima tentativa, depois de desistir (só com keepRunning)
  let hookedPage = null;
  let stopping = false; // encerrando o bot (ex.: LOGOUT): não reinicia mais nada

  function pageAlive() {
    const page = client.pupPage;
    const browser = client.pupBrowser;
    if (!page || !browser) return false;
    if (!browser.connected) return false;
    if (page.isClosed()) return false;
    if (page.mainFrame().detached) return false;
    return true;
  }

  function hookPage() {
    const page = client.pupPage;
    const browser = client.pupBrowser;
    if (!page || page === hookedPage) return;
    hookedPage = page;

    // Ignora eventos de uma aba/navegador antigos (ex.: o Chrome fechado no próprio restart)
    const isCurrent = () => client.pupPage === page;

    page.on('framedetached', (frame) => {
      if (frame.parentFrame() || !isCurrent()) return;
      console.warn(`⚠️  Frame principal do WhatsApp Web desconectado (${frame._id || 'main'})`);
      restart('frame principal desconectado').catch(() => {});
    });
    page.on('error', (err) => {
      if (!isCurrent()) return;
      console.error(`⚠️  A aba do Chrome travou: ${err.message}`);
      restart('aba do Chrome travou').catch(() => {});
    });
    page.on('close', () => {
      if (!isCurrent()) return;
      restart('aba do Chrome fechada').catch(() => {});
    });
    if (browser) {
      browser.on('disconnected', () => {
        if (client.pupBrowser !== browser) return;
        restart('Chrome fechou/caiu').catch(() => {});
      });
    }
  }

  client.on('ready', () => {
    ready = true;
    hookPage();
  });

  /** Espera o evento 'ready'; falha cedo se a aba nova também morrer. */
  async function waitReady(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (ready && pageAlive()) return;
      if (client.pupPage && !pageAlive()) throw new Error('a aba morreu de novo durante a reconexão');
      await sleep(1000);
    }
    throw new Error(`WhatsApp Web não ficou pronto em ${Math.round(timeoutMs / 1000)}s`);
  }

  /** Fecha o Chrome atual (mesmo se travado) para liberar o perfil da sessão. */
  async function closeBrowser() {
    const proc = client.pupBrowser && client.pupBrowser.process && client.pupBrowser.process();
    try {
      await withTimeout(client.destroy(), DESTROY_TIMEOUT_MS, 'destroy demorou demais');
    } catch (err) {
      console.warn(`⚠️  Fechando o Chrome à força (${err.message})`);
    }
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill('SIGKILL');
      } catch {}
      await sleep(1500); // dá tempo do SO liberar o lock do perfil
    }
  }

  async function doRestart(reason) {
    ready = false;
    console.warn(`🩺 WhatsApp Web: ${reason} — reiniciando o cliente (sessão salva, sem QR)...`);
    botStatus.setWhatsapp('reconectando', reason);
    for (let attempt = 1; attempt <= MAX_RESTART_ATTEMPTS; attempt++) {
      if (stopping) return new Promise(() => {}); // LOGOUT no meio da reconexão: não abre outro Chrome
      const startedAt = Date.now();
      await closeBrowser();
      try {
        await withTimeout(client.initialize(), INIT_TIMEOUT_MS, 'initialize demorou demais');
        hookPage();
        await waitReady(READY_TIMEOUT_MS);
        console.log(`✅ WhatsApp Web reconectado em ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
        botStatus.setWhatsapp('conectado');
        return;
      } catch (err) {
        console.error(`❌ Reconexão ${attempt}/${MAX_RESTART_ATTEMPTS} falhou: ${err.message}`);
        await sleep(5000 * attempt);
      }
    }
    if (keepRunning()) {
      console.error('❌ Não consegui reconectar o WhatsApp Web. O Telegram segue no ar; tento de novo em 5 min.');
      await closeBrowser();
      botStatus.setWhatsapp('desconectado', 'não consegui reconectar; tento de novo em 5 min');
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!pageAlive()) restart('nova tentativa').catch(() => {});
      }, RETRY_LATER_MS);
      throw new Error('o WhatsApp está fora do ar');
    }
    console.error('❌ Não consegui reconectar o WhatsApp Web — encerrando o bot (com npm run start:forever ele religa sozinho).');
    await closeBrowser();
    process.exit(1);
  }

  /** Reinicia o cliente uma vez só, mesmo que vários eventos/envios peçam ao mesmo tempo. */
  function restart(reason) {
    if (stopping) return new Promise(() => {}); // o processo vai encerrar
    if (!restarting) {
      restarting = doRestart(reason).finally(() => {
        restarting = null;
      });
    }
    return restarting;
  }

  /** Garante uma aba viva antes de falar com o WhatsApp (espera reconexão em andamento). */
  async function ensureReady() {
    if (restarting) await restarting;
    if (!pageAlive()) await restart('aba do WhatsApp Web indisponível');
  }

  /** O próprio WhatsApp Web recarregou (aba viva): espera o whatsapp-web.js reinjetar. */
  async function waitInjected(timeoutMs = 30000) {
    try {
      await client.pupPage.waitForFunction(() => typeof window.WWebJS !== 'undefined', {
        timeout: timeoutMs,
      });
    } catch {
      if (!pageAlive()) await restart('aba morreu enquanto recarregava');
    }
  }

  /**
   * Executa uma chamada ao WhatsApp com recuperação: se falhar porque a aba morreu,
   * reinicia o cliente e tenta mais uma vez. Outros erros sobem normalmente.
   */
  async function run(label, fn) {
    await ensureReady();
    try {
      return await fn();
    } catch (err) {
      if (!isDeadPageError(err)) throw err;
      console.warn(`⚠️  Falha ao ${label}: ${err.message}`);
      if (pageAlive()) {
        await waitInjected();
      } else {
        await restart(`falha ao ${label}`);
      }
      console.log(`🔁 Tentando ${label} de novo...`);
      return fn();
    }
  }

  /**
   * LOGOUT: o WhatsApp encerrou a sessão (aparelho removido no celular, sessão expirada ou
   * perfil que o Chrome não consegue ler). O whatsapp-web.js apagaria a pasta da sessão
   * sozinho, mas o bot encerrava antes — e aí todo npm start caía no mesmo LOGOUT, em ciclo.
   * Fecha o Chrome, apaga a sessão morta (igual ao LocalAuth.logout) e encerra:
   * no próximo npm start aparece o QR.
   */
  async function wipeSessionAndExit() {
    stopping = true;
    // o whatsapp-web.js ainda está no meio do próprio logout e vai falhar com o Chrome fechado
    process.on('unhandledRejection', () => {});
    const dir = client.authStrategy && client.authStrategy.userDataDir;
    await closeBrowser();
    // só apaga a pasta de sessão do LocalAuth (…/.wwebjs_auth/session*), nunca outra coisa
    if (dir && /^session/.test(path.basename(dir)) && path.basename(path.dirname(dir)) === '.wwebjs_auth') {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        console.error('🧹 Sessão antiga apagada. Rode npm start de novo e escaneie o QR.');
      } catch (err) {
        console.error(`⚠️  Não consegui apagar a sessão (${err.message}). Apague a pasta ${dir} e rode npm start de novo.`);
      }
    } else {
      console.error(`⚠️  Não apaguei a sessão (${dir || 'pasta desconhecida'}). Apague-a e rode npm start de novo.`);
    }
    // sem quem religue o bot, encerrar tiraria o Telegram do ar: fica só sem o WhatsApp
    if (keepRunning() && !SUPERVISED) {
      botStatus.setWhatsapp('desconectado', 'sessão encerrada pelo celular; reinicie o bot para escanear o QR');
      return;
    }
    process.exit(1);
  }

  return { run, restart, ensureReady, pageAlive, isDeadPageError, wipeSessionAndExit };
}

module.exports = { createWaGuard, isDeadPageError };
