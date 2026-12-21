'use strict';
/** O painel num navegador de verdade: as 13 abas, o uso de cada uma e texto malicioso vindo dos grupos. */
const { describe } = require('node:test');

const { listen, withBot, GROUP, OTHER_GROUP, BIA } = require('./helpers/bot');
const { openBrowser, openPanel } = require('./helpers/browser');
const { KEYS, cloudEnv, createCloud } = require('./helpers/fake-cloud');
const { NO_HINT, createMcp } = require('./helpers/fake-mcp');
const { sleep, suite, waitFor } = require('./helpers/suite');

const TABS = ['agora', 'historico', 'estatisticas', 'galeria', 'logs', 'grupos', 'comandos', 'cotas', 'jogos', 'modelos', 'prompts', 'conectores', 'avisos'];

async function withPanel({ env, mcp, cloud, prepare }, script) {
  const browser = await openBrowser();
  if (mcp) mcp.url = `http://127.0.0.1:${await listen(mcp.server)}`;
  if (cloud) {
    const port = await listen(cloud.server);
    cloud.url = `http://127.0.0.1:${port}/outro/v1`;
    env = { ...cloudEnv(port), ...env };
  }
  try {
    await withBot({ env }, async (bot) => {
      if (prepare) await prepare(bot);
      await script(bot, (options) => openPanel(browser, bot.panelUrl, options));
    });
  } finally {
    await browser.close();
    for (const { server } of [mcp, cloud].filter(Boolean)) {
      server.closeAllConnections();
      server.close();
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
    conectores: [['#ia-list > :last-child [data-act=open]', '#idlg'], ['#cn-list > :last-child [data-act=open]', '#cdlg']],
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

  suite('conectar uma IA paga e passar a usar um modelo dela', async ({ check }) => {
    const cloud = createCloud();
    for (let i = 0; i < 40; i++) cloud.models.outro.push({ id: `empresa/m${i}`, name: `Modelo ${i}` });
    await withPanel({ cloud }, async (bot, open) => {
      const panel = await open();
      const { page } = panel;
      const click = (selector) => page.$eval(selector, (el) => el.click());
      const fill = (selector, value) => page.$eval(selector, (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      const sees = (selector, pattern) => waitFor(async () => pattern.test(await panel.text(selector)), 6000);
      const shown = () => page.$$eval('#md-list .mp', (list) => list.filter((el) => el.offsetParent).length);
      const values = async () => (await bot.api('/api/modelos')).values;

      await panel.open('conectores');
      check('os três serviços, para conectar', /Anthropic[\s\S]*OpenAI[\s\S]*Gemini/.test(await panel.text('#ia-list')));
      await panel.openDialog('#ia-list [data-ia=anthropic] [data-act=open]', '#idlg');
      await fill('#id-key', 'errada');
      await click('#id-foot [data-act=connect]');
      check('a chave errada mostra o motivo', await sees('#id-foot', /não aceitou a chave/));
      await fill('#id-key', KEYS.anthropic);
      await click('#id-foot [data-act=connect]');
      check('a certa conecta', await sees('#id-foot', /Conectado/), await panel.text('#id-foot'));
      check('e some da página', !(await page.content()).includes(KEYS.anthropic) && (await page.$eval('#id-key', (el) => el.value)) === '');
      await panel.closeDialog('#idlg');

      await panel.openDialog('#ia-add', '#axdlg');
      await click('#ax-which [value=Outro]');
      await fill('#ax-url', cloud.url);
      await fill('#ax-name', 'Minha IA');
      await fill('#ax-key', KEYS.outro);
      await click('#ax-go');
      check('qualquer outro serviço entra pelo endereço', await sees('#id-body', /42 modelos/), await panel.text('#id-body'));
      await panel.closeDialog('#idlg');

      await panel.open('modelos');
      await panel.openDialog('#mod-list [data-act=open]', '#mdlg');
      check('os modelos vêm por serviço, com o preço', /No seu servidor[\s\S]*Anthropic[\s\S]*Claude Opus 5\.5[\s\S]*a cada 100 respostas[\s\S]*Minha IA/.test(await panel.text('#md-list')), await panel.text('#md-list'));
      const few = await shown();
      await click('#md-list [data-all]');
      check('a lista comprida abre inteira', few === 10 && (await shown()) === 46, [few, await shown()]);
      await fill('#md-q', 'opus');
      check('a busca acha entre todos', (await shown()) === 1, await shown());
      await fill('#md-q', 'modelo 7');
      await click('#md-list input[value$="empresa/m7"]');
      check('serviço que não busca na internet: a gaveta avisa', /Minha IA[\s\S]*não busca na internet[\s\S]*Firecrawl/.test(await panel.text('#md-cloud .mp-net')) && !(await page.$('[data-cloud=AI_CLOUD_SEARCH]')), await panel.text('#md-cloud'));
      await fill('#md-q', 'opus');
      await click('#md-list input[value="internet:anthropic/claude-opus-5-5"]');
      check('serviço que busca: a chave no lugar do aviso', !(await page.$('.mp-net')) && !!(await page.$('[data-cloud=AI_CLOUD_SEARCH]:checked')));
      check('antes de salvar, diz que vale para tudo', /em todos os comandos, inclusive nos que leem a conversa do grupo/.test(await panel.text('#md-foot')), await panel.text('#md-foot'));
      check('os ajustes da internet aparecem ao escolher', /Limite de gasto[\s\S]*conversa do grupo[\s\S]*Reserva/.test(await panel.text('#md-cloud')));
      await fill('#md-cloud [data-cloud=AI_CLOUD_LIMIT_USD]', '7');
      cloud.fail = () => 'credito';
      await click('#md-foot [data-act=save]');
      check('sem crédito não salva e diz por quê', (await sees('#md-foot', /sem crédito/)) && (await values()).AI_CLOUD_MODEL === '', await panel.text('#md-foot'));
      cloud.fail = null;
      await click('#md-foot [data-act=save]');
      check('com crédito, salva', await waitFor(async () => { const v = await values(); return v.AI_CLOUD_MODEL === 'anthropic/claude-opus-5-5' && v.AI_CLOUD_LIMIT_USD === '7' && v.AI_MODEL === 'modelo'; }, 6000), await values());
      await panel.closeDialog('#mdlg');
      check('a linha do texto mostra o modelo e a reserva', await sees('#mod-list', /Claude Opus 5\.5[\s\S]*Anthropic · busca na internet[\s\S]*reserva: modelo/), await panel.text('#mod-list'));

      // o Vídeo: um modelo da internet, com o modo do ComfyUI (rápido ou qualidade) de reserva
      await panel.openDialog('#mod-list [data-task=VIDEO_FAST_MODE] [data-act=open]', '#mdlg');
      check('o Vídeo lista os modelos de vídeo do serviço', /Rápido[\s\S]*Minha IA[\s\S]*grok-imagine-video-1\.5/.test(await panel.text('#md-list')), await panel.text('#md-list'));
      await click('#md-list input[value="internet:minha-ia/grok-imagine-video-1.5"]');
      const reserve = await page.$eval('#md-cloud select[data-cloud=VIDEO_FAST_MODE]', (el) => el.selectedOptions[0].textContent).catch(() => null);
      check('a reserva é o modo do ComfyUI', reserve === 'Rápido', await panel.text('#md-cloud'));
      check('antes de salvar, diz quem passa a fazer o vídeo', /o !Video passa a ser feito pelo grok-imagine-video-1\.5/.test(await panel.text('#md-foot')), await panel.text('#md-foot'));
      await click('#md-foot [data-act=save]');
      check('salva o modelo de vídeo', await waitFor(async () => (await values()).VIDEO_CLOUD_MODEL === 'minha-ia/grok-imagine-video-1.5', 6000), await values());
      await panel.closeDialog('#mdlg');
      check('a linha do Vídeo mostra o modelo e a reserva', await sees('#mod-list', /grok-imagine-video-1\.5[\s\S]*Minha IA[\s\S]*reserva: Rápido/), await panel.text('#mod-list'));

      await bot.ask('!piada', { until: /Resposta da internet/ });
      await panel.open('agora');
      check('Agora: quem respondeu e quanto custou', await sees('#card-ia', /claude-opus-5-5[\s\S]*na internet[\s\S]*US\$/), await panel.text('#card-ia'));
      cloud.fail = (service, body) => (body.tools ? 'pedido' : null);
      await bot.ask('!piada', { until: /Resposta da internet/ });
      cloud.fail = null;
      check('Agora: avisa que a busca parou', await sees('#card-ia', /na internet[\s\S]*sem busca[\s\S]*bad thing/), await panel.text('#card-ia'));
      await panel.open('modelos');
      check('Modelos: também', await sees('#mod-list', /sem busca na internet/), await panel.text('#mod-list'));
      await panel.open('historico');
      await panel.openDialog('#history tr[data-id]', '#dlg');
      check('Histórico: o serviço e o custo', /claude-opus-5-5 · Anthropic[\s\S]*US\$ 0,01/.test(await panel.text('#dlg-body')), await panel.text('#dlg-body'));
      await panel.closeDialog('#dlg');

      await panel.open('prompts');
      check('Prompts: o teste já vem com o modelo da internet', (await page.$eval('#pr-model', (el) => el.value)) === 'anthropic/claude-opus-5-5');

      await panel.open('modelos');
      await panel.openDialog('#mod-list [data-act=open]', '#mdlg');
      await click('#md-list input[value="modelo-b"]');
      await click('#md-foot [data-act=save]');
      check('escolher um local volta para a IA de casa', await waitFor(async () => { const v = await values(); return v.AI_CLOUD_MODEL === '' && v.AI_MODEL === 'modelo-b'; }, 6000), await values());
      const unexpected = panel.problems.filter((p) => !/400/.test(p)); // os dois erros de propósito
      check('nenhum erro na página', unexpected.length === 0, panel.problems);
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
    const cloud = createCloud();
    for (const model of cloud.models.outro) model.name += EVIL;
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
      await bot.api('/api/ia/adicionar', { url: cloud.url, name: `IA ${EVIL}`, key: KEYS.outro });
      await bot.api('/api/prompts', { key: 'persona', text: EVIL });
    };
    await withPanel({ mcp, cloud, prepare, env: { TEST_WA_GROUP: `Zap ${EVIL}` } }, async (bot, open) => {
      let panel = await open();
      let found = await visitAll(panel);
      check('vindo dos grupos: aparece como texto nas abas e gavetas', found.injected === 0 && found.shown >= 10 && found.opened === 7, found);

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
      check('vindo de qualquer resposta do bot: também', found.injected === 0 && found.shown >= 50 && found.opened >= 6, found);

      // prova de que o teste enxerga uma injeção: põe uma de propósito
      await panel.page.evaluate((evil) => { document.body.insertAdjacentHTML('beforeend', evil); }, EVIL);
      check('o teste acusa quando há uma injeção', (await findEvil(panel.page)).injected >= 1);
      await sleep(300); // o tempo de a imagem falhar e tentar rodar o código dela
      check('e, mesmo assim, o navegador não roda o código', await panel.page.evaluate(() => window.__xss === undefined));
    });
  });
});
