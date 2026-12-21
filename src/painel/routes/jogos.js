'use strict';
/** Aba Jogos: os jogos em andamento e quanto tempo cada um dura. */
const config = require('../../config');
const settings = require('../../core/settings');
const jogos = require('../../games/jogos');
const { refuse } = require('../http');
const { groupList } = require('../names');

const GAME_KEYS = ['SEG10_WINDOW_SEC', 'QUIZ_WINDOW_SEC', 'VOTACAO_WINDOW_SEC', 'IMPOSTOR_WINDOW_SEC'];
async function buildGames() {
  const all = settings.describe();
  const list = jogos.list();
  const groups = await groupList().catch(() => null);
  const names = new Map(groups && groups.ok ? groups.groups.map((g) => [g.id, g.name]) : []);
  return {
    now: Date.now(),
    games: list.map((g) => ({ ...g, chatName: names.get(g.chatJid) || g.chatName || 'conversa direta' })),
    names: { seg10: config.seg10Command, quiz: config.quizCommand, votacao: config.votacaoCommand, impostor: config.impostorCommand },
    options: Object.fromEntries(GAME_KEYS.map((k) => [k, all[k]])),
    values: {
      SEG10_WINDOW_SEC: config.seg10WindowSec,
      QUIZ_WINDOW_SEC: config.quizWindowSec,
      VOTACAO_WINDOW_SEC: config.votacaoWindowSec,
      IMPOSTOR_WINDOW_SEC: config.impostorWindowSec,
    },
  };
}

const routes = {
  'GET /api/jogos': buildGames,
  async 'POST /api/jogos/encerrar'({ body }) {
    const ended = await jogos.finishNow(String(body.chatJid || ''));
    if (!ended) throw refuse(409, 'esse jogo já tinha acabado');
    console.log('🏁 Painel: jogo encerrado');
    return buildGames();
  },
};

module.exports = { buildGames, routes };
