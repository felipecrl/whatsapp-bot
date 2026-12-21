'use strict';
/** O que o bot faz para não inventar: !Pesquisa compara várias respostas, !Quiz confere a pergunta. */
const { withBot } = require('./helpers/bot');
const { suite, waitFor } = require('./helpers/suite');

const DE_MEMORIA = /^Você responde perguntas de memória/;
const CONFERENCIA = /^Você confere/;

suite('!Pesquisa sem internet: consulta a memória três vezes e compara', async ({ check }) => {
  await withBot({}, async (bot) => {
    const notas = ['Caiu em 2004.', 'Caiu em 2007.', 'Nunca caiu.'];
    let n = 0;
    bot.ai.reply = ({ messages: [system] }) => (DE_MEMORIA.test(system.content) ? notas[n++ % 3] : 'Não tenho certeza do ano.');

    let r = await bot.ask('!pesquisa em que ano o Corinthians caiu?', { until: /certeza/ });
    const system = r.ai.map((c) => c.messages[0].content);
    const user = r.ai.map((c) => c.messages[1].content);
    check('três consultas e a resposta', r.ai.length === 4, r.ai.length);
    check('as consultas são iguais e uma não vê a outra', user[0] === user[1] && user[1] === user[2] && !/Anotação/.test(user[0]) && !/Agora é/.test(user[0]), user);
    check('as consultas não levam a persona', system.slice(0, 3).every((s) => !/TAREFA DE AGORA/.test(s)));
    check('a resposta recebe as três anotações', /Anotação 1: Caiu em 2004[\s\S]*Anotação 2: Caiu em 2007[\s\S]*Anotação 3: Nunca caiu/.test(user[3]), user[3]);
    check('e leva persona, tarefa, regra das anotações e segurança', /TAREFA DE AGORA[\s\S]*Compare as anotações antes[\s\S]*REGRAS DE SEGURANÇA/.test(system[3]));
    check('o grupo só vê a resposta final', /Não tenho certeza do ano/.test(r.text) && !/Anotação|2004/.test(r.text), r.text);

    r = await bot.ask('!pesquisa que dia é hoje?', { until: /certeza/ });
    check('a data vai junto quando a pergunta depende dela', r.ai.every((c) => /^Agora é .* de \d{4}, \d\d:\d\d \(horário de Brasília\)/.test(c.messages[1].content)), r.ai.map((c) => c.messages[1].content.slice(0, 90)));
  });
});

suite('!Quiz: a pergunta só sai depois de conferida', async ({ check }) => {
  await withBot({ env: { QUIZ_WINDOW_SEC: '5' } }, async (bot) => {
    const perguntas = [['Quem cantou Vou de Cara?', 'Alceu Valença'], ['Qual a capital do Chile?', 'Santiago'], ['Qual o maior planeta?', 'Júpiter']];
    let feitas = 0;
    let reprovaTudo = false;
    bot.ai.reply = ({ messages: [system, user] }) => {
      if (CONFERENCIA.test(system.content)) {
        const [, resposta] = perguntas.find(([p]) => user.content.includes(p));
        return reprovaTudo || resposta === 'Alceu Valença' ? 'NÃO SEI' : `${resposta}.`;
      }
      const [pergunta, resposta] = perguntas[feitas++ % 3];
      return JSON.stringify({ pergunta, resposta });
    };

    const mark = bot.mark();
    let r = await bot.ask('!quiz', { until: /❓/ });
    const chamadas = r.ai.map((c) => c.messages);
    check('a pergunta inventada não sai, e vem a próxima', /capital do Chile/.test(r.text) && !/Vou de Cara/.test(r.text), r.text);
    check('pergunta, conferência, pergunta, conferência', chamadas.length === 4, chamadas.length);
    check('quem confere não vê a resposta', chamadas.filter(([s]) => CONFERENCIA.test(s.content)).every(([, u]) => !/Alceu|Santiago/.test(u.content)));
    check('a segunda tentativa sabe o que já saiu', /já saíram.*Alceu Valença/.test(chamadas[2]?.[1].content), chamadas[2]);
    check('o jogo fecha com a resposta', await waitFor(() => /Santiago/.test(bot.textSince(mark)), 9000), bot.textSince(mark));

    reprovaTudo = true;
    r = await bot.ask('!quiz', { until: /deu um bug/, ms: 9000 });
    check('nenhuma passou: avisa e não gasta a cota', /NÃO foi consumida/.test(r.text) && r.ai.length === 8, [r.ai.length, r.text]);
    reprovaTudo = false;
    feitas = 1;
    r = await bot.ask('!quiz', { until: /❓/ });
    check('depois da falha, volta ao normal', r.answered, r.text);
    check('o terminal conta o que foi reprovado', /pergunta reprovada na conferência: "Quem cantou/.test(bot.logs));
  });
});
