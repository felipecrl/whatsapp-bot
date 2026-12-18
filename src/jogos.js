'use strict';
// Jogos rápidos de grupo: !10seg e !Quiz.
// Estado em memória: um jogo novo substitui o anterior no mesmo chat;
// jogos expirados são varridos ao iniciar o próximo (e no takeGame).

const games = new Map(); // key: chat JID (string) → objeto do jogo

/**
 * Inicia (ou substitui) o jogo ativo de um chat.
 * `game` deve conter: type ('seg10' | 'quiz'), host, hostName, expiresAt,
 * e extras por tipo (resposta no quiz).
 */
function startGame(chatJid, game) {
  const now = Date.now();
  // faxina: remove jogos expirados para o mapa não crescer
  for (const [k, g] of games) if (now > g.expiresAt) games.delete(k);
  game.startedAt = now;
  games.set(String(chatJid), game);
  return game;
}

/**
 * Busca (e REMOVE) o jogo do chat. Retorna null se não houver jogo ativo.
 * O chamador decide se o jogo ainda estava dentro da janela (expiresAt).
 * Se a mensagem NÃO for resposta do jogo, devolva com putGame().
 */
function takeGame(chatJid) {
  const key = String(chatJid);
  const g = games.get(key);
  if (g) games.delete(key);
  return g || null;
}

/** Devolve o jogo ao chat (usado quando a mensagem não era resposta dele). */
function putGame(chatJid, game) {
  games.set(String(chatJid), game);
}

module.exports = { startGame, takeGame, putGame };
