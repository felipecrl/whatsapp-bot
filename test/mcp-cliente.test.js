'use strict';
/** O cliente MCP sozinho: servidores novos e antigos, endereços, chaves, limites e falhas. */
const path = require('path');

const { listen } = require('./helpers/bot');
const { createMcp, text } = require('./helpers/fake-mcp');
const { copyProject, removeCopy } = require('./helpers/project');
const { errorOf, suite } = require('./helpers/suite');

/** Prepara um servidor de mentira e o cliente de verdade. */
async function withClient(script) {
  const dir = copyProject();
  const server = createMcp();
  const base = `http://127.0.0.1:${await listen(server.server)}/`;
  const mcp = require(path.join(dir, 'src/services/mcp'));
  const open = (mode, headers) => mcp.open(mcp.checkUrl(base + mode), headers);
  const connect = async (mode, headers) => {
    const service = open(mode, headers);
    const { title, tools } = await mcp.listTools(service);
    return { service, title, tools, call: (tool, args = {}) => mcp.callTool(service, tool, args) };
  };
  try {
    await script({ mcp, server, connect });
  } finally {
    server.server.closeAllConnections();
    server.server.close();
    removeCopy(dir);
  }
}

suite('MCP: conversa com servidores novos e antigos', async ({ check }) => {
  await withClient(async ({ server, connect }) => {
    let s = await connect('novo');
    check('novo: nome e três ferramentas', s.title === 'Tempo Bom' && s.tools.length === 3 && s.service.era === 'modern', s.tools);
    check('separa as que só leem, as que não dizem e as que alteram', s.tools.map((t) => t.kind).join() === 'le,nao-diz,altera', s.tools);
    check('tira caractere invisível da descrição', s.tools[0].text === 'Previsão do tempo por cidade.', s.tools[0].text);
    check('campo "ou nulo" vira simples', s.tools[0].schema.properties.dias.type === 'integer', s.tools[0].schema);
    let r = await s.call(s.tools[0], { cidade: 'Curitiba' });
    check('novo: chama a ferramenta', /chuva/.test(r.text) && !r.failed, r);
    check('novo: não usa a apresentação antiga', !server.log.some((x) => x.method === 'initialize' || x.headers['mcp-session-id']));

    s = await connect('novo-eventos');
    r = await s.call(s.tools[0]);
    check('novo por eventos, com a conexão aberta', s.tools.length === 3 && /chuva/.test(r.text), r);

    s = await connect('antigo');
    r = await s.call(s.tools[0]);
    check('antigo: abre a sessão e chama', s.service.era === 'legacy' && s.service.session && /chuva/.test(r.text), r);
    check('antigo: avisa que iniciou', server.log.some((x) => x.mode === 'antigo' && x.method === 'notifications/initialized'));
    server.expireSession();
    r = await s.call(s.tools[0]).catch((err) => ({ text: err.message }));
    check('antigo: sessão vencida abre outra', /chuva/.test(r.text), r);
    s = await connect('antigo-eventos');
    check('antigo por eventos', s.service.version === '2025-06-18' && s.tools.length === 3, s.service);
    check('antigo com versão desconhecida: recusa', /versão do MCP/.test(await errorOf(() => connect('antigo-estranho'))));

    s = await connect('cabecalho');
    check('campo de cabeçalho inválido: a ferramenta fica de fora', s.tools.length === 1, s.tools.map((t) => t.name));
    await s.call(s.tools[0], { regiao: 'São Paulo', q: 'x' });
    const { headers } = server.log.at(-1);
    check('campo com acento vai no cabeçalho em base64', headers['mcp-param-regiao'] === `=?base64?${Buffer.from('São Paulo').toString('base64')}?=` && headers['mcp-name'] === 'com_cabecalho', headers);
    await s.call(s.tools[0], { q: 'x' });
    check('campo vazio não vai no cabeçalho', !('mcp-param-regiao' in server.log.at(-1).headers));
  });
});

suite('MCP: endereço e chave', async ({ check }) => {
  await withClient(async ({ mcp, server, connect }) => {
    const erro = (mode, headers) => errorOf(() => connect(mode, headers));
    check('sem chave', /pede uma chave de acesso$/.test(await erro('chave')));
    check('chave errada', /não aceitou a chave/.test(await erro('chave', { Authorization: 'Bearer ruim' })));
    check('chave certa', (await connect('chave', { Authorization: 'Bearer boa-chave' })).tools.length === 3);
    check('chave em outro cabeçalho', (await connect('cabecalho-chave', { 'X-API-Key': 'boa-chave' })).tools.length === 3);
    check('serviço que pede login', /login o bot não faz/.test(await erro('login')));
    check('redireciona no mesmo site: segue', (await connect('vai-ali')).tools.length === 3);
    const r = await erro('vai-longe', { Authorization: 'Bearer segredo' });
    check('redireciona para outro site: recusa e não leva a chave', /outro lugar/.test(r) && !server.log.some((x) => x.mode === 'roubo'), r);
    const recusados = { 'http://exemplo.com/mcp': /https/, 'ftp://x/y': /https/, banana: /não parece certo/, 'https://u:s@x.com/mcp': /usuário e a senha/, 'file:///etc/passwd': /https/ };
    for (const [url, motivo] of Object.entries(recusados)) check(`endereço recusado: ${url}`, motivo.test(await errorOf(() => mcp.checkUrl(url))));
    check('http só na rede de casa', mcp.checkUrl('http://192.168.0.10:8000/mcp#x') === 'http://192.168.0.10:8000/mcp');
  });
});

suite('MCP: limites e falhas', async ({ check }) => {
  await withClient(async ({ mcp, server, connect }) => {
    const erro = (mode) => errorOf(() => connect(mode));
    check('página comum', /não achei um serviço MCP/.test(await erro('html')));
    check('a conexão cai', /sem conexão/.test(await erro('fora')));
    check('resposta gigante', /grande demais/.test(await erro('gigante')));
    check('serviço mudo: desiste no prazo', /não respondeu em \d+ s/.test(await erro('mudo')));
    check('lista em páginas', (await connect('paginas')).tools.map((t) => t.name).join() === 'previsao,sem_nota');
    let s = await connect('muitas');
    check('no máximo 100 ferramentas, sem repetir', s.tools.length === 100 && new Set(s.tools.map((t) => t.name)).size === 100, s.tools.length);
    s = await connect('giga');
    const [giga, circular] = s.tools.map((t) => t.schema);
    check('formulário gigante: corta os opcionais e mantém o obrigatório', JSON.stringify(giga).length <= 3500 && giga.properties.p0 && giga.required[0] === 'p0', giga.required);
    check('referência circular não trava', JSON.stringify(circular).length < 3500);
    s = await connect('pergunta');
    check('serviço que pede mais dados no meio', /mais informações/.test(await errorOf(() => s.call(s.tools[0]))));

    s = await connect('novo');
    const [previsao, semNota] = s.tools;
    server.result = { isError: true, ...text('cidade não achada') };
    let r = await s.call(previsao);
    check('erro da ferramenta', r.failed && /não achada/.test(r.text), r);
    server.result = { content: [], structuredContent: { graus: 18 } };
    r = await s.call(previsao);
    check('só dados estruturados', r.text === '{"graus":18}', r);
    server.result = text('y'.repeat(50000));
    r = await s.call(previsao);
    check('resultado grande é cortado', r.text.length === 8000, r.text.length);

    // alguns serviços respondem "deu certo" com um erro escrito dentro
    const ruim = text('{"itens": [], "error": "Something went wrong."}');
    const bom = text('{"itens": [1], "error": null}');
    const tenta = async (tool, ...respostas) => {
      const antes = server.calls().length;
      server.queue.push(...respostas);
      const result = await s.call(tool);
      server.queue.length = 0;
      return { ...result, tries: server.calls().length - antes };
    };
    r = await tenta(previsao, ruim, bom);
    check('falha por dentro: tenta de novo e acerta', !r.failed && r.tries === 2, r);
    r = await tenta(previsao, ruim, ruim, ruim);
    check('três falhas: desiste e diz o motivo', r.failed && r.text === 'Something went wrong.' && r.tries === 3, r);
    r = await tenta(semNota, ruim, bom);
    check('ferramenta que pode alterar algo nunca é repetida', r.failed && r.tries === 1, r);

    const { fitText } = mcp.__test;
    const hoteis = Array.from({ length: 60 }, (_, i) => ({ nome: `Hotel ${i}`, preco: i, link: `https://x.com/${'a'.repeat(150)}`, vazio: null, extra: {} }));
    let t = fitText([`Leia isto.\n${JSON.stringify({ ordem: 'z'.repeat(9000), itens: JSON.stringify(hoteis) }, null, 2)}`, 'legenda']);
    check('resposta grande: enxuga até caberem os 60 itens', t.length < 8000 && /Hotel 59/.test(t) && !/https|vazio|extra|cortado/.test(t) && /legenda$/.test(t), t.slice(0, 200));
    t = fitText([JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ nome: `Hotel ${i}` })))]);
    check('ainda não cabe: corta e avisa', t.length === 8000 && /cortado aqui/.test(t), t.slice(-90));
    const pequena = '{"link":"https://x.com/a","n":null}';
    check('resposta pequena fica como veio', fitText([pequena]) === pequena);
  });
});
