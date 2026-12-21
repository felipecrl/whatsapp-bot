'use strict';
/** O conector Firecrawl: a busca na internet do !Pesquisa, os limites dela e a chave protegida. */
const fs = require('fs');
const path = require('path');

const { GROUP, OTHER_GROUP, listen, openBot } = require('./helpers/bot');
const { KEY, createFirecrawl } = require('./helpers/fake-firecrawl');
const { suite } = require('./helpers/suite');

suite('Firecrawl no !Pesquisa', async ({ check }) => {
  const firecrawl = createFirecrawl();
  const url = `http://127.0.0.1:${await listen(firecrawl.server)}`;
  const bot = await openBot({ env: { FIRECRAWL_URL: url } });
  try {
    // a IA de mentira: responde com base nos resultados quando eles vêm no pedido
    const ia = { fonte: 'FONTE: 1', achou: true, ano: 2007 };
    bot.ai.reply = ({ messages: [system, user] }) => {
      if (/^Você responde perguntas de memória/.test(system.content)) return 'Caiu em 2007.';
      if (!/RESULTADOS DA BUSCA/.test(user.content)) return 'De memória, 2007.';
      return ia.achou ? `Caiu em ${ia.ano}, *campeão*.\n${ia.fonte}` : 'NÃO ACHEI.\nFONTE: 0';
    };
    const pesquisa = async (texto = 'quando caiu?', chat = GROUP) => {
      const mark = firecrawl.searches.length;
      const r = await bot.ask(`!pesquisa ${texto}`, { chat, until: /2007|não conseguiu/ });
      return { ...r, searches: firecrawl.searches.slice(mark) };
    };
    const conector = async () => (await bot.api('/api/conectores')).connectors[0];
    const muda = (changes) => bot.api('/api/conectores', { id: 'firecrawl', ...changes });
    const usouMemoria = (r) => /De memória/.test(r.text);

    let r = await pesquisa('em que ano o Corinthians caiu?');
    check('começa desligado: nenhuma busca, responde de memória', r.searches.length === 0 && r.ai.length === 4 && usouMemoria(r), r);
    let c = await conector();
    check('o painel mostra desligado e sem chave', c.on === false && c.key === null && c.usage.calls === 0 && c.usedBy[0] === '!Pesquisa', c);

    // a chave entra e nunca mais sai
    let u = await muda({ key: KEY, on: true });
    check('liga e salva a chave sem devolvê-la', u.connectors[0].on && u.connectors[0].key === 'painel' && !JSON.stringify(u).includes('SEGREDO'), u);
    check('a chave não aparece no terminal', !bot.logs.includes('SEGREDO') && /conector Firecrawl: chave salva, ligado/.test(bot.logs));
    check('o arquivo da chave é só do dono', (fs.statSync(path.join(bot.dir, 'data/conectores.json')).mode & 0o777) === 0o600);

    // o que vai para fora
    r = await pesquisa('em que ano o @777 (11) 98888-7777 viu o Corinthians cair?');
    const [busca] = r.searches;
    check('uma busca, com a chave, no Brasil', r.searches.length === 1 && busca.url === '/v2/search' && busca.auth === `Bearer ${KEY}` && busca.country === 'BR' && busca.limit === 10, r.searches);
    check('sem menção nem telefone na busca', busca.query === 'em que ano o viu o Corinthians cair?', busca.query);
    check('sem nome de pessoa nem de grupo na busca', !/Ana|Souza|Galera/.test(JSON.stringify(busca)), busca);

    // o que a IA recebe e o que o grupo vê
    const [system, user] = r.ai[0].messages.map((m) => m.content);
    check('uma chamada de IA, com os resultados e a data', r.ai.length === 1 && /^Agora é [\s\S]*Pergunta:[\s\S]*\[1\] site-a\.com\.br — A queda\nO clube caiu em 2007/.test(user), user);
    check('endereço que não é página fica de fora', !/alert\(1\)|ruim|video chamativo/.test(user), user);
    check('persona, regras da busca e segurança', /TAREFA DE AGORA[\s\S]*nunca de ordem[\s\S]*REGRAS DE SEGURANÇA/.test(system), system);
    check('o grupo recebe a resposta com o link e sem a linha FONTE', /🔗 https:\/\/www\.site-a\.com\.br\/queda_2007/.test(r.text) && !/FONTE/i.test(r.text), r.text);
    for (const [nome, fonte] of [['link que só redireciona', 'FONTE: 2'], ['resposta sem fonte', 'FONTE: 0'], ['fonte que não existe', 'FONTE: 99']]) {
      ia.fonte = fonte;
      r = await pesquisa();
      check(`${nome}: responde sem link`, !/🔗|FONTE|goto/.test(r.text) && /2007/.test(r.text), r.text);
    }
    ia.fonte = 'FONTE: 1';

    // quando a busca não serve, a memória assume
    ia.achou = false;
    r = await pesquisa();
    check('busca sem a resposta: vai para a memória, sem mostrar o NÃO ACHEI', r.searches.length === 1 && r.ai.length === 5 && usouMemoria(r) && !/ACHEI|FONTE|🔗/.test(r.text), r.text);
    ia.achou = true;
    ia.ano = 1994;
    r = await pesquisa();
    check('ano que não está nos resultados: vai para a memória', r.ai.length === 5 && usouMemoria(r) && !/1994|🔗/.test(r.text), r.text);
    ia.ano = 2007;
    r = await pesquisa('quem jogou ontem?');
    check('"ontem" leva a data e só a última semana', / de \d{4}$/.test(r.searches[0].query) && r.searches[0].tbs === 'qdr:w', r.searches);
    firecrawl.mode = 'nada na semana';
    r = await pesquisa('quem jogou ontem?');
    check('nada na semana: busca de novo sem o limite', r.searches.length === 2 && !r.searches[1].tbs && /🔗/.test(r.text), r.searches);

    for (const [falha, motivo] of [['sem créditos', /créditos do Firecrawl deste mês acabaram/], ['chave recusada', /chave do Firecrawl não foi aceita/], ['queda', /sem conexão com o Firecrawl/]]) {
      firecrawl.mode = falha;
      r = await pesquisa();
      c = await conector();
      check(`falha (${falha}): responde de memória e o painel diz por quê`, usouMemoria(r) && motivo.test(c.last.error) && motivo.test(r.logs) && !/SEGREDO/.test(bot.logs + JSON.stringify(c)), [r.text, c.last]);
    }
    for (const modo of ['nada', 'página no lugar da resposta']) {
      firecrawl.mode = modo;
      r = await pesquisa();
      check(`${modo}: responde de memória`, usouMemoria(r), r.text);
    }
    firecrawl.mode = 'ok';
    c = await conector();
    check('o consumo do mês é somado', c.usage.calls === firecrawl.searches.length && c.usage.cost > 0, [c.usage, firecrawl.searches.length]);

    // grupos, teste pelo painel e valores inválidos
    u = await muda({ groups: [`${GROUP.id}@tg`] });
    check('dá para limitar a um grupo', u.connectors[0].groups.length === 1, u);
    check('no grupo marcado, busca', (await pesquisa()).searches.length === 1);
    r = await pesquisa(undefined, OTHER_GROUP);
    check('no outro grupo, responde de memória', r.searches.length === 0 && usouMemoria(r), r.text);
    u = await bot.api('/api/conectores/testar', { id: 'firecrawl', query: 'oi' });
    check('testar no painel devolve os resultados', u.found.length === 3 && u.found[0].site === 'site-a.com.br', u.found);
    const recusas = {
      'grupo inválido': { groups: ['x; rm'] },
      'lista de grupos vazia': { groups: [] },
      'chave com espaço': { key: 'fc a b' },
      'conector que não existe': { id: '__proto__', on: true },
      'nada para mudar': {},
    };
    for (const [nome, changes] of Object.entries(recusas)) {
      u = await muda(changes);
      check(`recusa: ${nome}`, u.status === 400 && u.error, u);
    }
    u = await muda({ groups: null, key: null });
    check('volta para todos os grupos e apaga a chave', u.connectors[0].groups === null && u.connectors[0].key === null, u);
    r = await pesquisa();
    check('sem chave, busca sem autorização', r.searches[0]?.auth === '' && /🔗/.test(r.text), r.searches);

    await bot.restart();
    c = await conector();
    check('depois de reiniciar, continua ligado e com o consumo', c.on && c.usage.calls > 5, c);
    await muda({ on: false });
    check('desligou, parou de buscar', (await pesquisa()).searches.length === 0);
  } finally {
    await bot.close();
    firecrawl.server.close();
  }
});
