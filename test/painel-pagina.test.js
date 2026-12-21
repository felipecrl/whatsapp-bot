'use strict';
/** O painel num navegador de verdade: as 13 abas, o uso de cada uma e texto malicioso vindo dos grupos. */
const { describe } = require('node:test');

const { listen, withBot, GROUP, OTHER_GROUP, BIA } = require('./helpers/bot');
const { openBrowser, openPanel } = require('./helpers/browser');
const { NO_HINT, createMcp } = require('./helpers/fake-mcp');
const { sleep, suite, waitFor } = require('./helpers/suite');

const TABS = ['agora', 'historico', 'estatisticas', 'galeria', 'logs', 'grupos', 'comandos', 'cotas', 'jogos', 'modelos', 'prompts', 'conectores', 'avisos'];

async function withPanel({ env, mcp, prepare }, script) {
  const browser = await openBrowser();
  if (mcp) mcp.url = `http://127.0.0.1:${await listen(mcp.server)}`;
  try {
    await withBot({ env }, async (bot) => {
      if (prepare) await prepare(bot);
      await script(bot, (options) => openPanel(browser, bot.panelUrl, options));
    });
  } finally {
    await browser.close();
    if (mcp) {
      mcp.server.closeAllConnections();
      mcp.server.close();
    }
  }
}

/** Dá uso ao bot: um pedido, um meme e uma figurinha na galeria e uma votação aberta. */
async function useBot(bot) {
  await bot.ask('!piada');
  bot.ai.reply = ({ messages: [system] }) => (/meme/i.test(system.content) ? '{"caption":"piada","prompt":"a cat"}' : 'ok');
  bot.say('!meme segunda-feira');
  await waitFor(() => bot.telegram.sent.some((c) => c.method === 'sendPhoto'));
  bot.say('!meme sexta-feira', { from: BIA });
  await waitFor(() => bot.telegram.sent.filter((c) => c.method === 'sendPhoto').length === 2);
  await bot.ask('!votação pizza?', { until: /abriu a votação/ });
  await bot.ask('!vote', { chat: OTHER_GROUP });
}

// ===== Texto malicioso =====
// Uma imagem que não existe e roda um código ao falhar: se a página montar isto como HTML, a tag
// aparece no documento.
const EVIL = '<img class=xss src=x onerror=window.__xss=1>"\'>';

/** Quantas vezes o texto virou uma tag de verdade, e quantas apareceu escrito, como deve ser. */
const findEvil = (page) => page.evaluate(() => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let shown = 0;
  while (walker.nextNode()) if (walker.currentNode.data.includes('<img class=xss')) shown++;
  return { injected: document.querySelectorAll('img.xss').length + (window.__xss ? 1 : 0), shown };
});

/** Abre cada aba e cada gaveta e soma o que achou. */
async function visitAll(panel) {
  const drawers = {
    historico: [['#history tr[data-id]', '#dlg']],
    grupos: [['#groups [data-act=open]', '#gdlg']],
    comandos: [['#cmds [data-act=open]', '#kdlg']],
    modelos: [['#mod-list [data-act=open]', '#mdlg']],
    conectores: [['#cn-list > :last-child [data-act=open]', '#cdlg']],
    galeria: [['#gallery .tile', '#viewer']],
  };
  const found = { injected: 0, shown: 0, opened: 0 };
  const look = async () => {
    const { injected, shown } = await findEvil(panel.page);
    found.injected += injected;
    found.shown += shown;
  };
  for (const tab of TABS) {
    await panel.open(tab);
    if (tab === 'comandos') await panel.page.$eval('#k-fold', (el) => { if (el.textContent === 'Abrir tudo') el.click(); });
    await look();
    for (const [selector, dialog] of drawers[tab] || []) {
      if (!(await panel.openDialog(selector, dialog))) continue;
      found.opened++;
      await look();
      await panel.closeDialog(dialog);
    }
  }
  return found;
}

// cada roteiro tem o seu bot e o seu navegador: rodam ao mesmo tempo
describe('a página do painel', { concurrency: true }, () => {
  suite('as 13 abas e o que dá para fazer em cada uma', async ({ check }) => {
    const mcp = createMcp();
    await withPanel({ mcp, prepare: useBot }, async (bot, open) => {
      const panel = await open();
      const { page } = panel;
      const click = (selector) => page.$eval(selector, (el) => el.click());
      /** Escreve num campo como quem digita (dispara o evento input). */
      const fill = (selector, value) => page.$eval(selector, (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      const saved = async (key) => (await bot.api('/api/config')).options[key].value;
      const savedAs = (key, value) => waitFor(async () => (await saved(key)) === value, 4000);
      const count = (selector) => page.$$eval(selector, (list) => list.filter((el) => el.offsetParent).length);
      const confirm = async () => { await sleep(100); await click('#cf-ok'); };

      // todas abrem, com título, conteúdo e sem nenhum erro
      for (const tab of TABS) {
        await panel.open(tab);
        const [title, text] = await page.evaluate((t) => [document.getElementById('page-title').textContent, document.getElementById(`view-${t}`).innerText], tab);
        check(`${tab}: abre com conteúdo`, title && text.trim().length > 40 && !/Carregando|undefined|\[object|NaN/.test(text), [title, text.slice(0, 200)]);
      }
      check('nenhum erro ao abrir as abas', panel.problems.length === 0, panel.problems);

      await panel.open('agora');
      check('Agora: os dois apps conectados e a votação no menu', /WhatsApp[\s\S]*Telegram/.test(await panel.text('#sb-status')) && (await panel.text('#nav-jogos')) === '1');

      await panel.open('historico');
      check('Histórico: a gaveta de um pedido', (await panel.openDialog('#history tr[data-id]', '#dlg')) && (await panel.text('#dlg-body')).length > 50);
      await panel.closeDialog('#dlg');
      await fill('#h-search', 'sexta-feira');
      const doBia = await count('#history tr[data-id]');
      await fill('#h-search', 'nada com esse nome');
      check('Histórico: a busca filtra', doBia === 1 && (await count('#history tr[data-id]')) === 0, doBia);

      await panel.open('logs');
      check('Logs: o terminal do bot', /Telegram conectado/.test(await panel.text('#logs')));
      await fill('#l-search', 'WhatsApp conectado');
      check('Logs: o filtro de texto', !/Telegram conectado/.test(await panel.text('#logs')));

      await panel.open('grupos');
      check('Grupos: a gaveta de um grupo', await panel.openDialog(`#groups [data-group="${GROUP.id}@tg"] [data-act=open]`, '#gdlg'));
      await page.$eval('#gd-body [name=gd-rule][value=some]', (el) => el.click());
      await page.$eval('#gd-body [data-cmd=clima]', (el) => el.click());
      await click('#gd-foot [data-act=save]');
      check('Grupos: tirar um comando do grupo e salvar', await waitFor(async () => {
        const rules = await saved('GROUP_COMMANDS');
        return rules.startsWith(`${GROUP.id}@tg:`) && !/clima/.test(rules) && /quiz/.test(rules);
      }, 4000), await saved('GROUP_COMMANDS'));
      await fill('#g-search', 'outro');
      check('Grupos: a busca filtra', (await count('#groups [data-group]')) === 1);

      await panel.open('comandos');
      await fill('#k-search', 'quiz');
      check('Comandos: a busca abre as categorias e filtra', /!quiz/i.test(await panel.text('#cmds')) && !/!piada/i.test(await panel.text('#cmds')), await panel.text('#cmds'));
      check('Comandos: a gaveta de um comando', await panel.openDialog('#cmds [data-cmd="QUIZ_COMMAND"] [data-act=open]', '#kdlg'));
      await fill('#kd-name', '!perguntas');
      await click('#kd-foot [data-act=save]');
      check('Comandos: mudar o nome e salvar', await savedAs('QUIZ_COMMAND', '!perguntas'));

      await panel.open('cotas');
      await fill('#opt-max', '33');
      check('Cotas: a barra de salvar aparece', await page.$eval('#savebar-cotas', (el) => !el.hidden));
      await click('#c-save');
      check('Cotas: salvar o limite do dia', await savedAs('MAX_PER_DAY', '33'));

      await panel.open('modelos');
      check('Modelos: a gaveta de uma tarefa', await panel.openDialog('#mod-list [data-act=open]', '#mdlg'));
      await page.$eval('#md-list input[value="modelo-b"]', (el) => el.click());
      await click('#md-foot [data-act=save]');
      check('Modelos: trocar o modelo de texto', await savedAs('AI_MODEL', 'modelo-b'));

      await panel.open('prompts');
      await fill('#pr-text', 'Você é um pirata.');
      await click('#pr-test');
      check('Prompts: testar antes de salvar', await waitFor(async () => /ok/.test(await panel.text('#pr-result')), 6000), await panel.text('#pr-result'));
      await click('#pr-save');
      check('Prompts: salvar a persona', await waitFor(async () => (await bot.api('/api/prompts')).prompts[0].text === 'Você é um pirata.', 4000));
      await page.waitForSelector('#pr-restore', { timeout: 4000 }).catch(() => {});
      await click('#pr-restore');
      await confirm();
      check('Prompts: voltar ao padrão', await waitFor(async () => (await bot.api('/api/prompts')).prompts[0].source !== 'painel', 4000));

      await panel.open('conectores');
      check('Conectores: a janela de adicionar', await panel.openDialog('#cn-add', '#adlg'));
      await fill('#ad-url', `${mcp.url}/novo`);
      await fill('#ad-name', 'Tempo');
      await click('#ad-go');
      check('Conectores: conecta e mostra as ferramentas', await waitFor(async () => (await page.$eval('#cdlg', (el) => el.open)) && /Previsão/.test(await panel.text('#cd-body')), 6000));
      await click('#cd-on');
      await click('#cd-foot [data-act=save]');
      check('Conectores: ligar e salvar', await waitFor(async () => (await bot.api('/api/conectores')).connectors.some((c) => c.name === 'Tempo' && c.on), 4000));

      await panel.open('estatisticas');
      check('Estatísticas: os comandos usados', /!meme/i.test(await panel.text('#s-cmds')), await panel.text('#s-cmds'));

      await panel.open('jogos');
      await fill('#opt-QUIZ_WINDOW_SEC', '55');
      await click('#j-save');
      check('Jogos: mudar o tempo do quiz', await savedAs('QUIZ_WINDOW_SEC', '55'));
      await click('#games [data-game-end]');
      await confirm();
      check('Jogos: encerrar a votação', await waitFor(async () => (await bot.api('/api/jogos')).games.length === 0, 4000));

      await panel.open('avisos');
      await click('#a-test');
      check('Avisos: mandar um teste', await waitFor(async () => /Telegram/.test(await panel.text('#a-test-res')), 6000), await panel.text('#a-test-res'));

      await panel.open('galeria');
      check('Galeria: as duas imagens', (await count('#gallery .tile')) === 2);
      await fill('#view-galeria input[type=search]', 'sexta');
      check('Galeria: a busca filtra', (await count('#gallery .tile')) === 1, await count('#gallery .tile'));
      check('Galeria: abre a imagem', await panel.openDialog('#gallery .tile', '#viewer'));
      await click('#v-delete');
      await confirm();
      check('Galeria: apagar uma', await waitFor(async () => (await bot.api('/api/galeria')).items.length === 1, 4000));

      await click('[data-theme-set=dark]');
      await page.reload({ waitUntil: 'networkidle0' });
      check('o tema escolhido continua depois de recarregar', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
      check('nenhum erro usando as abas', panel.problems.length === 0, panel.problems);
    });
  });

  suite('entrar com a senha', async ({ check }) => {
    await withPanel({ env: { PAINEL_SENHA: 'senha-de-teste' } }, async (bot, open) => {
      const panel = await open();
      const { page } = panel;
      check('pede a senha e não mostra nada do bot', await page.evaluate(() => !document.getElementById('view-login').hidden && document.getElementById('view-agora').hidden));
      await page.type('#login-pass', 'senha-de-teste');
      await page.keyboard.press('Enter');
      check('entra', await waitFor(() => page.evaluate(() => !document.getElementById('view-agora').hidden && document.getElementById('hero').innerText.length > 5), 5000));
      await page.$eval('#logout', (el) => el.click());
      check('sai', await waitFor(() => page.evaluate(() => !document.getElementById('view-login').hidden), 5000));
    });
  });

  suite('texto malicioso aparece escrito, nunca vira código', async ({ check }) => {
    const mcp = createMcp({ tools: [{ ...NO_HINT, description: EVIL }] });
    const mau = { id: 777001, first_name: EVIL, username: 'mau' };
    const grupo = { ...GROUP, title: `Grupo ${EVIL}` };
    const prepare = async (bot) => {
      // pelos caminhos de verdade: nome, grupo, pedido, resposta da IA, jogo, serviço e prompt
      bot.ai.reply = ({ messages: [system] }) => (/meme/i.test(system.content) ? '{"caption":"piada","prompt":"a cat"}' : `Resposta ${EVIL}`);
      await bot.ask(`!traduza ${EVIL}`, { from: mau, chat: grupo });
      bot.say(`!meme ${EVIL}`, { from: mau, chat: grupo });
      await waitFor(() => bot.telegram.sent.some((c) => c.method === 'sendPhoto'));
      await bot.ask(`!votação ${EVIL}`, { from: mau, chat: grupo, until: /abriu a votação/ });
      await bot.api('/api/conectores/adicionar', { url: `${mcp.url}/novo`, name: EVIL });
      await bot.api('/api/prompts', { key: 'persona', text: EVIL });
    };
    await withPanel({ mcp, prepare, env: { TEST_WA_GROUP: `Zap ${EVIL}` } }, async (bot, open) => {
      let panel = await open();
      let found = await visitAll(panel);
      check('vindo dos grupos: aparece como texto nas abas e gavetas', found.injected === 0 && found.shown >= 10 && found.opened === 6, found);

      // e se o próprio bot respondesse com isso em qualquer campo de texto?
      panel = await open({
        prepare: (page) => page.evaluateOnNewDocument((evil) => {
          const KEEP = /^(id|key|state|kind|type|source|env|value|whatsapp|telegram|app|jid|chatJid|chatId|level|group|field|fallback|icon|path|use|usedBy|on|tone|web|tools|command|text)$/;
          const poison = (v, k) => {
            if (typeof v === 'string') return KEEP.test(k) ? v : v + evil;
            if (Array.isArray(v)) return v.map((x) => poison(x, k));
            if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, poison(x, key)]));
            return v;
          };
          const real = window.fetch;
          window.fetch = async (...args) => {
            const res = await real(...args);
            if (!String(args[0]).startsWith('/api/')) return res;
            return new Response(JSON.stringify(poison(await res.json(), '')), { status: res.status, headers: { 'Content-Type': 'application/json' } });
          };
        }, EVIL),
      });
      found = await visitAll(panel);
      check('vindo de qualquer resposta do bot: também', found.injected === 0 && found.shown >= 50 && found.opened >= 5, found);

      // prova de que o teste enxerga uma injeção: põe uma de propósito
      await panel.page.evaluate((evil) => { document.body.insertAdjacentHTML('beforeend', evil); }, EVIL);
      check('o teste acusa quando há uma injeção', (await findEvil(panel.page)).injected >= 1);
      await sleep(300); // o tempo de a imagem falhar e tentar rodar o código dela
      check('e, mesmo assim, o navegador não roda o código', await panel.page.evaluate(() => window.__xss === undefined));
    });
  });
});
