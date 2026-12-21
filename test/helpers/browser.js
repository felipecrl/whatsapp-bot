'use strict';
/** Um navegador de verdade (o Chrome que o whatsapp-web.js já usa) para abrir o painel. */
const puppeteer = require('puppeteer');

const { sleep } = require('./suite');

async function openBrowser() {
  return puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--no-first-run'] });
}

/**
 * Uma aba no painel. `problems` junta tudo que não deveria acontecer: erro de JavaScript, erro no
 * console (inclui bloqueio de segurança) e pedido que falhou.
 */
async function openPanel(browser, url, { prepare } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (err) => problems.push(`erro: ${err.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  page.on('requestfailed', (req) => problems.push(`pedido falhou: ${req.url()}`));
  page.on('response', (res) => { if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`); });
  await page.setViewport({ width: 1280, height: 900 });
  if (prepare) await prepare(page);
  await page.goto(url, { waitUntil: 'networkidle0' });

  const panel = {
    page,
    problems,
    /** Abre uma aba do menu e espera ela terminar de carregar. */
    async open(tab) {
      await page.evaluate((name) => { location.hash = name; }, tab);
      await page.waitForFunction((name) => { const view = document.getElementById(`view-${name}`); return view && !view.hidden; }, { timeout: 5000 }, tab);
      await page.waitForNetworkIdle({ idleTime: 150, timeout: 5000 });
    },
    text: (selector) => page.$eval(selector, (el) => el.innerText),
    /** Clica num elemento e espera a janela abrir; devolve false se não abrir. */
    async openDialog(selector, dialog) {
      const clicked = await page.evaluate((s) => { const el = document.querySelector(s); if (el) el.click(); return !!el; }, selector);
      if (!clicked) return false;
      await sleep(250); // a gaveta desliza
      return page.$eval(dialog, (el) => el.open);
    },
    closeDialog: (dialog) => page.$eval(dialog, (el) => el.close()),
  };
  return panel;
}

module.exports = { openBrowser, openPanel };
