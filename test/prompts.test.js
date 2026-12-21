'use strict';
/** A persona e os prompts de cada comando: montagem, edição pelo painel e teste pelo painel. */
const path = require('path');
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');

const { withBot } = require('./helpers/bot');
const { copyProject, removeCopy } = require('./helpers/project');
const { sleep, suite, waitFor } = require('./helpers/suite');

const COM_PERSONA = ['decisao', 'drink', 'duelo', 'horoscopo', 'meme', 'meme-foto', 'pesquisa', 'piada', 'receita', 'resumo', 'zoa'];

let dir;
let prompts;
let config;
let persona;

before(() => {
  dir = copyProject();
  prompts = require(path.join(dir, 'src/core/prompts'));
  config = require(path.join(dir, 'src/config'));
  // os comandos registram os próprios prompts ao carregar
  for (const name of ['text', 'games', 'media']) require(path.join(dir, 'src/commands', name));
  persona = prompts.get('persona');
});
after(() => removeCopy(dir));

test('a persona vem antes da tarefa só nos comandos que falam com o grupo', () => {
  const list = prompts.list();
  assert.equal(list[0].key, 'persona');
  assert.equal(list.length, 19);
  assert.deepEqual(list.filter((p) => p.persona).map((p) => p.key).sort(), COM_PERSONA);
  for (const p of list) {
    const system = prompts.system(p.key);
    if (p.persona) assert.ok(system.startsWith(`${persona}\n\nTAREFA DE AGORA\n${p.text}`), p.key);
    else assert.equal(system, p.text, p.key);
  }
  assert.equal(config.systemPrompt, prompts.system('pesquisa'));
  assert.equal(config.summaryPrompt, prompts.system('resumo'));
});

test('persona nova vale na hora, e restaurar volta ao padrão', () => {
  prompts.update('persona', 'Você é um mordomo inglês.');
  assert.ok(prompts.system('zoa').startsWith('Você é um mordomo inglês.\n\nTAREFA'));
  assert.equal(prompts.system('traduza'), prompts.get('traduza'));
  assert.deepEqual(prompts.overriddenKeys(), ['persona']);
  prompts.update('persona', null);
  assert.equal(prompts.get('persona'), persona);
});

test('salvar um texto igual ao padrão não conta como alteração', () => {
  prompts.update('persona', persona);
  assert.deepEqual(prompts.overriddenKeys(), []);
  prompts.update('persona', null);
});

test('o teste do painel usa o texto ainda não salvo', () => {
  assert.equal(prompts.system('zoa', { task: 'X' }), `${persona}\n\nTAREFA DE AGORA\nX`);
  assert.ok(prompts.system('zoa', { persona: 'Y' }).startsWith('Y\n\n'));
  assert.equal(prompts.system('video', { persona: 'Y' }), prompts.get('video'));
});

test('recusa prompt vazio ou sem os campos que o comando lê', () => {
  for (const [key, text] of [['persona', '  '], ['meme', 'sem campos'], ['quiz', '"pergunta"']]) {
    assert.throws(() => prompts.check(key, text), undefined, key);
  }
});

test('o que é da persona não se repete nos outros prompts', () => {
  const doPersona = /WhatsApp adulto|com carinho|sem limite|fofinh|markdown pesado|ativado pelo/i;
  for (const p of prompts.list()) if (p.key !== 'persona') assert.doesNotMatch(p.text, doPersona, p.key);
});

suite('persona e prompts com o bot ligado', async ({ check }) => {
  await withBot({}, async (bot) => {
    const INICIO = persona.slice(0, 40);
    bot.ai.reply = ({ messages: [system] }) => (/JSON/.test(system.content) ? '{"caption":"piada","prompt":"a cat","pergunta":"p","resposta":"r"}' : 'resposta');

    /** O prompt com que o comando chamou a IA (sem contar as consultas de conferência). */
    const promptOf = async (texto) => {
      const mark = bot.ai.calls.length;
      const principal = () => bot.ai.calls.slice(mark).map((c) => c.messages[0].content)
        .find((s) => s.length > 60 && !/^Você responde perguntas de memória|^Você confere/.test(s));
      bot.say(texto);
      const prompt = (await waitFor(principal)) || '';
      await sleep(400); // o comando termina antes do próximo
      return prompt;
    };

    for (const [texto, tarefa] of [['!pesquisa oi?', 'Responda à pergunta'], ['!piada', 'Conte UMA piada'], ['!drink', 'Passe um drink'], ['!decisão a ou b', 'Decida pela pessoa']]) {
      const s = await promptOf(texto);
      check(`${texto}: persona, tarefa e segurança`, s.startsWith(INICIO) && s.includes(`TAREFA DE AGORA\n${tarefa}`) && s.includes('REGRAS DE SEGURANÇA'), s.slice(0, 300));
    }
    for (const [texto, tarefa] of [['!traduza good night', 'Você é um tradutor'], ['!melhora oi', 'Você é um revisor'], ['!quiz', 'Crie UMA pergunta']]) {
      const s = await promptOf(texto);
      check(`${texto}: só a tarefa`, s.startsWith(tarefa) && !s.includes(INICIO), s.slice(0, 300));
    }

    // !piada sem tema: o bot sorteia um assunto, sem repetir; com tema, vale o da pessoa
    const pedidos = [];
    for (const texto of ['!piada', '!piada', '!piada', '!piada', '!piada', '!piada de sogra']) {
      const mark = bot.ai.calls.length;
      await promptOf(texto);
      pedidos.push(bot.ai.calls[mark].messages[1].content);
    }
    const sorteados = pedidos.slice(0, 5);
    check('!piada sem tema: sorteia um assunto', sorteados.every((q) => /^Piada sobre: \S/.test(q) && !/undefined/.test(q)), pedidos);
    check('!piada sem tema: não repete o assunto', new Set(sorteados).size === 5, sorteados);
    check('!piada com tema: vale o da pessoa', pedidos[5] === 'Piada sobre: de sogra', pedidos[5]);

    const lista = await bot.api('/api/prompts');
    check('o painel lista a persona na frente', lista.prompts[0].key === 'persona' && lista.prompts.filter((p) => p.persona).length === COM_PERSONA.length, lista.prompts.map((p) => p.key));

    const testar = async (body) => {
      const mark = bot.ai.calls.length;
      const started = await bot.api('/api/prompts/testar', body);
      if (started.status !== 200) return { status: started.status };
      const done = await waitFor(async () => {
        const { test: t } = await bot.api(`/api/prompts/teste?id=${started.test.id}`);
        return /ok|erro/.test(t.state) && t;
      });
      return { status: 200, test: done, system: bot.ai.calls[mark]?.messages[0].content || '' };
    };
    let r = await testar({ key: 'persona', text: 'PIRATA', command: 'meme', sample: 'oi' });
    check('testar a persona no !Meme', r.system?.startsWith('PIRATA\n\nTAREFA DE AGORA\nCrie o meme') && r.test.command === 'meme' && r.test.json.ok, r);
    r = await testar({ key: 'zoa', text: 'TAREFA NOVA', sample: 'oi' });
    check('testar o !Zoa usa a persona em vigor', r.system?.startsWith(INICIO) && r.system.includes('TAREFA DE AGORA\nTAREFA NOVA') && r.test.command === null, r);
    r = await testar({ key: 'traduza', text: 'SÓ ISSO', sample: 'oi' });
    check('testar o !Traduza não leva a persona', r.system?.startsWith('SÓ ISSO'), r);
    check('persona num comando técnico: recusa', (await testar({ key: 'persona', text: 'X', command: 'video', sample: 'oi' })).status === 400);
    check('comando que não existe: recusa', (await testar({ key: 'persona', text: 'X', command: 'nada', sample: 'oi' })).status === 400);

    const salvo = await bot.api('/api/prompts', { key: 'persona', text: 'Você é um pirata.' });
    check('salvar a persona pelo painel', salvo.status === 200 && salvo.prompts[0].source === 'painel', salvo.status);
    check('vale no próximo pedido', (await promptOf('!piada')).startsWith('Você é um pirata.\n\nTAREFA DE AGORA\nConte UMA piada'));
    check('persona vazia: recusa', (await bot.api('/api/prompts', { key: 'persona', text: '' })).status === 400);
    await bot.api('/api/prompts', { key: 'persona', text: null });
    check('restaurar o padrão vale no próximo pedido', (await promptOf('!piada')).startsWith(INICIO));
  });
});
