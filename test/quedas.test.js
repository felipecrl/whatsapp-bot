'use strict';
/** Um app cai e o outro continua: reconexão, avisos e token inválido. */
const fs = require('fs');
const { describe } = require('node:test');
const path = require('path');

const { ANA, openBot, withBot } = require('./helpers/bot');
const { ME, TOKEN } = require('./helpers/fake-telegram');
const { sleep, suite, waitFor } = require('./helpers/suite');

const estado = async (bot) => (await bot.api('/api/estado')).bot;
const responde = async (bot) => (await bot.ask('!vote', { ms: 5000 })).sent.length === 1;
const derrubaWhatsapp = (bot) => { bot.order('fail', { value: true }); bot.order('kill'); };
const consertaWhatsapp = (bot) => { bot.order('fail', { value: false }); bot.order('auto', { value: true }); };

// cada roteiro tem o seu bot: rodam ao mesmo tempo
describe('quedas', { concurrency: true }, () => {
  suite('o WhatsApp cai e o Telegram segue', async ({ check }) => {
    await withBot({}, async (bot) => {
      derrubaWhatsapp(bot);
      await bot.sees(/reiniciando o cliente/);
      check('durante a reconexão, o Telegram responde na hora', await responde(bot));
      check('o WhatsApp não volta e o bot segue no ar', (await bot.sees(/O Telegram segue no ar/, 20000)) && bot.exited === null, bot.logs.slice(-600));
      await sleep(300);
      const b = await estado(bot);
      check('o painel mostra um fora e o outro no ar', b.whatsapp === 'desconectado' && /5 min/.test(b.detail) && b.telegram.value === 'conectado', b);
      check('o admin é avisado no Telegram', await waitFor(() => bot.telegram.sent.find((c) => c.chat_id === '900' && /WhatsApp do bot desconectado/.test(c.text)), 15000));
      consertaWhatsapp(bot);
      await bot.api('/api/controle', { acao: 'reconectar' });
      check('Reconectar, no painel, traz o WhatsApp de volta', await bot.sees(/WhatsApp Web reconectado/, 15000), bot.logs.slice(-600));
      check('e o admin sabe que voltou', await waitFor(() => bot.telegram.sent.find((c) => /WhatsApp do bot reconectado/.test(c.text)), 10000));
    });
  });

  suite('o WhatsApp volta sozinho, e o painel acompanha os grupos', async ({ check }) => {
    await withBot({ quickRetry: true }, async (bot) => {
      derrubaWhatsapp(bot);
      const rodadas = () => (bot.logs.match(/O Telegram segue no ar/g) || []).length;
      check('desiste e tenta de novo depois', (await waitFor(() => rodadas() >= 2, 25000)) && bot.exited === null, bot.logs.slice(-600));
      consertaWhatsapp(bot);
      check('volta sozinho na tentativa seguinte', (await bot.sees(/WhatsApp Web reconectado/, 15000)) && (await estado(bot)).whatsapp === 'conectado', bot.logs.slice(-600));
      check('nenhum erro solto no terminal', !/não tratad/i.test(bot.logs));

      const novo = { id: -1003333333333, type: 'supergroup', title: 'Novo <img src=x onerror=alert(1)>' };
      const aparece = async () => (await bot.api('/api/config?atualizar=1')).groups.groups.some((g) => g.id === `${novo.id}@tg`);
      const mudou = (status) => bot.telegram.push({ my_chat_member: { chat: novo, from: ANA, date: 1, new_chat_member: { status, user: ME } } });
      mudou('member');
      check('grupo novo aparece no painel sem ninguém falar', await waitFor(aparece));
      mudou('kicked');
      check('e some quando o bot é tirado', await waitFor(async () => !(await aparece())));
    });
  });

  suite('o celular desconecta o bot (LOGOUT)', async ({ check }) => {
    await withBot({}, async (bot) => {
      bot.order('logout');
      await bot.sees(/sessão encerrada|LOGOUT/i);
      await sleep(1200);
      check('fica só o Telegram, e a sessão morta é apagada', bot.exited === null && /sessão encerrada/.test((await estado(bot)).detail) && !fs.existsSync(path.join(bot.dir, '.wwebjs_auth/session')), bot.logs.slice(-600));
      check('o Telegram segue respondendo', await responde(bot));
      await bot.restart({ BOT_SUPERVISED: '1' });
      bot.order('logout');
      check('com o supervisor, encerra para religar', (await waitFor(() => bot.exited !== null, 6000)) && bot.exited === 1, bot.exited);
    });
  });

  suite('o Telegram cai e volta', async ({ check }) => {
    await withBot({}, async (bot) => {
      bot.telegram.drop = 1;
      bot.telegram.push({});
      await sleep(1800);
      check('uma falha isolada não vira aviso', bot.telegram.drop === 0 && !/⚠️ {2}Telegram: getUpdates/.test(bot.logs) && (await estado(bot)).telegram.value === 'conectado', bot.logs.slice(-400));
      check('e segue respondendo', await responde(bot));
      bot.telegram.mode = 'down';
      await bot.sees(/sem conexão com o Telegram/, 10000);
      const { telegram } = await estado(bot);
      check('fora do ar: o painel diz o motivo', telegram.value === 'desconectado' && /sem conexão/.test(telegram.detail), telegram);
      check('a queda é avisada pelo WhatsApp', await waitFor(() => bot.whatsapp.find((m) => /Telegram do bot desconectado/.test(m.content || '')), 15000), bot.whatsapp);
      bot.telegram.mode = '409';
      await sleep(1500);
      bot.telegram.polls.length = 0;
      bot.telegram.mode = 'ok';
      check('volta sozinho', await bot.sees(/Telegram reconectado/, 35000), bot.logs.slice(-400));
      await sleep(300);
      check('a primeira consulta depois da queda não espera; as outras, sim', bot.telegram.polls[0] === 0 && bot.telegram.polls[1] === 50, bot.telegram.polls);
      check('e volta a responder', await responde(bot));
      check('o token não aparece no terminal', !bot.logs.includes(TOKEN));
    });
  });

  suite('sem o Telegram: token inválido ou vazio', async ({ check }) => {
    const bot = await openBot({ start: false });
    try {
      bot.telegram.mode = '401';
      bot.launch();
      check('token inválido é explicado', await bot.sees(/TELEGRAM_BOT_TOKEN não é válido/), bot.logs);
      bot.order('ready');
      await bot.sees(/WhatsApp conectado/);
      check('e o WhatsApp funciona sem ele', bot.exited === null && (await estado(bot)).whatsapp === 'conectado');

      bot.telegram.mode = 'ok';
      await bot.stop();
      bot.launch({ TELEGRAM_BOT_TOKEN: '' });
      await waitFor(() => bot.whatsapp.length);
      bot.order('ready');
      await bot.sees(/WhatsApp conectado/);
      await sleep(300);
      check('sem token: Telegram desligado', (await estado(bot)).telegram === null && !/Telegram/.test(bot.logs), bot.logs);
      const { groups } = await bot.api('/api/config?atualizar=1');
      check('sem token: só os grupos do WhatsApp', groups.ok && groups.groups.length === 1 && !groups.missing, groups);
      const avisos = await bot.api('/api/avisos');
      check('sem token: a aba Avisos não fala do Telegram', avisos.telegramAdmins === null && !avisos.checks.some((c) => c.key === 'telegram'), avisos);
      derrubaWhatsapp(bot);
      check('sem token: WhatsApp que não volta encerra o bot, para ser religado', (await waitFor(() => bot.exited !== null, 25000)) && bot.exited === 1, bot.exited);
    } finally {
      await bot.close();
    }
  });
});
