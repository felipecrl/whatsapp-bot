'use strict';
/** A letra do !Musica: ler a resposta da IA e reconhecer a letra que só cola a frase do pedido. */
const test = require('node:test');
const assert = require('node:assert');
const { parseMusicaAI, findLyricIssues } = require('../src/media/musica');

const PEDIDO = 'Pedido do usuário (o assunto da música): Testa gigolô comedor de mãe solteira';

test('a frase do pedido colada em vários versos pede revisão', () => {
  const lyrics =
    '[Verse]\nChegou na roda de samba\ngigolô comedor de mãe solteira\nquerendo testar o clima na festa\na solteira fez uma brincadeira\n' +
    '[Chorus]\nBate o pandeiro, grita agora\nTesta gigolô comedor de mãe solteira\ntodo mundo vai levantar juntos\nessa brincadeira é toda inteira';
  assert.match(findLyricIssues(lyrics, PEDIDO), /colada em vários versos/);
});

test('uma história com o nome do personagem passa', () => {
  const lyrics =
    '[Verse]\nTesta chegou no portão da Marlene\nCom perfume barato e sorriso no olhar\nPediu cem reais emprestado\nE jurou que ia casar\n' +
    '[Chorus]\nÔ Testa, larga essa vida\nToda mãe solteira já sabe quem é\nPromete aliança de ouro\nE foge antes do café';
  assert.strictEqual(findLyricIssues(lyrics, PEDIDO), null);
});

test('o slogan uma vez só no refrão, ou entre aspas no pedido, passa', () => {
  const once = '[Chorus]\nZé do Povo alegria de novo\nBH inteira vai cantar\n[Chorus]\nZé do Povo alegria de novo\nBH inteira vai cantar';
  assert.strictEqual(findLyricIssues(once, 'campanha do Zé do Povo alegria de novo'), null);
  const twice = '[Chorus]\nZé do Povo alegria de novo\nBH inteira vai cantar\nZé do Povo alegria de novo, sim\nNa rua e no bar';
  assert.strictEqual(findLyricIssues(twice, 'campanha com o slogan "Zé do Povo alegria de novo"'), null);
});

test('a letra com quebra de linha de verdade dentro do JSON é aproveitada', () => {
  const song = parseMusicaAI('{"ideia":"o Testa","title":"Testa","lyrics":"[Verse]\nEle disse \\"oi\\"\n[Chorus]\nTchau"}', 'pagode', 'x');
  assert.ok(!song.fallback);
  assert.strictEqual(song.lyrics, '[Verse]\nEle disse "oi"\n[Chorus]\nTchau');
});

const ai = require('../src/services/ai');
const { rhymeScore, lyricRhyme } = require('../src/media/rimas');
const { writeLyrics } = require('../src/media/letra');

test('a rima vai da vogal tônica até o fim', () => {
  for (const pair of ['carteira solteira', 'paixão razão', 'fiado parado', 'aluguel fiel', 'dia Maria', 'jantar pagar', 'chegou cobrou']) {
    assert.strictEqual(rhymeScore(...pair.split(' ')), 1, pair);
  }
  assert.strictEqual(rhymeScore('cerveja', 'mesa'), 0.5);
  assert.strictEqual(rhymeScore('sustento', 'centavo'), 0);
  assert.strictEqual(rhymeScore('na mesa', 'pela mesa'), 0, 'repetir a palavra não é rima');
});

const song = (a, b) => `[Verse]\nTesta chegou no portão\nPrometeu ${a}\nPediu um prato de arroz\nE fugiu ${b}`;
const answer = (lyrics) => JSON.stringify({ ideia: 'x', title: 'Testa', lyrics });

/** Roda o writeLyrics com respostas prontas; devolve a letra e as opções de cada pedido. */
async function write(replies, { cloud = null, ...more } = {}) {
  const { askAI, cloudFor } = ai;
  const calls = [];
  ai.askAI = async (question, options) => {
    calls.push({ question, effort: options.reasoningEffort });
    const reply = replies[Math.min(calls.length, replies.length) - 1];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  ai.cloudFor = () => cloud;
  try {
    const made = await writeLyrics({ question: 'Q', systemPrompt: 'S', request: PEDIDO, style: 'pagode', theme: 'x', ...more }).catch((err) => err);
    return { made, calls };
  } finally {
    Object.assign(ai, { askAI, cloudFor });
  }
}
const GOOD = song('casamento', 'no vento');
const BAD = song('uma aliança', 'de moto');

test('letra que rima de primeira: um pedido só', async () => {
  assert.strictEqual(lyricRhyme(GOOD), 1);
  const { made, calls } = await write([answer(GOOD)]);
  assert.strictEqual(made.lyrics, GOOD);
  assert.deepStrictEqual(calls.map((c) => c.effort), ['none']);
});

const versions = (...list) => JSON.stringify({ versoes: list });
const RHYMED = 'Testa sumiu do portão\nLevou até a carteira\nDeixou um prato de arroz\nPara a pobre mãe solteira';

test('sem rima: três rascunhos e o conserto só da estrofe', async () => {
  const chorus = '\n[Chorus]\nÔ Testa\nlarga a gandaia\nvai logo\nfoge da praia';
  const { made, calls } = await write([answer(BAD + chorus), answer(BAD + chorus), answer(BAD + chorus), versions('uma\nlinha', BAD.replace('[Verse]\n', ''), RHYMED), '1']);
  assert.strictEqual(made.lyrics, `[Verse]\n${RHYMED}${chorus}`);
  assert.strictEqual(calls.length, 5);
  assert.match(calls[3].question, /\[Verse\]\n\(ESTROFE QUE FALTA\)\n\[Chorus\]/, 'a estrofe ruim não vai no pedido');
  assert.match(calls[4].question, /OPÇÃO 1:\nTesta sumiu/);
  assert.doesNotMatch(calls[4].question, /OPÇÃO 2/, 'só as que rimam chegam na escolha');
});

test('o refrão consertado troca nas duas vezes em que aparece', async () => {
  const chorus = 'Ai, Testa gigolô\nManda a conta pra você\nSe sustenta sem trabalhar\nÉ o rei da vida mole';
  const lyrics = `${GOOD}\n[Chorus]\n${chorus}\n[Chorus]\n${chorus}`;
  const { made } = await write([answer(lyrics), answer(lyrics), answer(lyrics), versions(RHYMED), '1']);
  assert.strictEqual(made.lyrics.split(RHYMED).length - 1, 2);
  assert.ok(!made.lyrics.includes('vida mole'));
});

test('verso copiado de outra estrofe e opção sem sentido não entram', async () => {
  const chorus = 'Ai, Testa gigolô\nManda a conta pra você\nSe sustenta sem trabalhar\nÉ o rei da vida mole';
  const lyrics = `${GOOD}\n[Chorus]\n${chorus}`;
  const copy = versions(GOOD.replace('[Verse]\n', ''));
  const copied = await write([answer(lyrics), answer(lyrics), answer(lyrics), copy, copy, copy, answer(lyrics), copy]);
  assert.strictEqual(copied.made.lyrics, lyrics);
  const refused = await write([answer(lyrics), answer(lyrics), answer(lyrics), versions(RHYMED), '0', versions(RHYMED), '0', versions(RHYMED), '0', answer(lyrics), versions(RHYMED), '0', versions(RHYMED), '0', versions(RHYMED), '0']);
  assert.strictEqual(refused.made.lyrics, lyrics);
});

test('se o conserto não resolve, tenta com raciocínio e fica com a melhor', async () => {
  const { made, calls } = await write([answer(BAD)]);
  assert.strictEqual(made.lyrics, BAD);
  assert.ok(calls.some((c) => c.effort === 'low'));
  assert.strictEqual(calls.length, 3 + 3 + 1 + 3);
});

test('modelo pago: uma letra só, mesmo sem rima', async () => {
  const { calls } = await write([answer(BAD)], { cloud: { service: 'x', model: 'y' } });
  assert.deepStrictEqual(calls.map((c) => c.effort), ['low']);
});

test('a IA fora do ar: lança o erro, sem insistir em todas as tentativas', async () => {
  const { made, calls } = await write([new Error('fora do ar')]);
  assert.match(made.message, /fora do ar/);
  assert.ok(calls.length <= 3, String(calls.length));
});
