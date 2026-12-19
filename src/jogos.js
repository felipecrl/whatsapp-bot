'use strict';
// Jogos rápidos de grupo: !10seg, !Quiz, !Votação e !Impostor — no máximo um ativo por chat.
// Estado em memória. O jogo fica no mapa enquanto está ativo (getGame só lê); quem encerra
// chama endGame ANTES do primeiro await: só o primeiro a encerrar ganha, então duas
// mensagens quase juntas (dois votos, dois acertos) nunca somem nem anunciam em dobro.

const games = new Map(); // key: chat JID (string) → objeto do jogo

/**
 * Inicia o jogo de um chat (o chamador confere antes com activeGame que não há outro rolando).
 * `game` deve conter: type ('seg10' | 'quiz' | 'votacao' | 'impostor'), host, hostName,
 * expiresAt e extras por tipo.
 */
function startGame(chatJid, game) {
  const now = Date.now();
  // faxina: remove jogos expirados há mais de 1h para o mapa não crescer
  for (const [k, g] of games) if (now > g.expiresAt + 3600000) games.delete(k);
  game.startedAt = now;
  games.set(String(chatJid), game);
  return game;
}

/** Jogo do chat (ativo ou expirado esperando o "tempo esgotado"), sem remover. */
function getGame(chatJid) {
  return games.get(String(chatJid)) || null;
}

/** Jogo do chat que ainda está dentro da janela (null se não há ou se já expirou). */
function activeGame(chatJid) {
  const g = getGame(chatJid);
  return g && Date.now() <= g.expiresAt ? g : null;
}

/**
 * Encerra `game` se ele ainda for o jogo do chat. Retorna true só para o primeiro que encerrar
 * (o resto recebe false e não deve anunciar nada).
 */
function endGame(chatJid, game) {
  const key = String(chatJid);
  if (!game || games.get(key) !== game) return false;
  games.delete(key);
  return true;
}

module.exports = { startGame, getGame, activeGame, endGame };
