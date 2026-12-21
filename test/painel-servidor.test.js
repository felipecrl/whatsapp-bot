'use strict';
/** O servidor do painel: quem pode entrar, pedidos hostis e o que cada rota responde. */
const http = require('http');

const { ANA, BIA, GROUP, withBot } = require('./helpers/bot');
const { suite, waitFor } = require('./helpers/suite');

const JSON_POST = { 'Content-Type': 'application/json', 'X-Painel': '1' };

/** Um pedido cru: escolhe o Host, a origem, os cookies e até um caminho inválido (o fetch não deixa). */
function request(bot, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const { hostname, port } = new URL(bot.panelUrl);
    const req = http.request({ hostname, port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', (err) => resolve({ status: err.code, headers: {}, body: Buffer.alloc(0) }));
    req.end(body);
  });
}

suite('ataques ao painel', async ({ check }) => {
  await withBot({}, async (bot) => {
    const status = async (path, options) => (await request(bot, path, options)).status;
    const post = (path, body, headers = JSON_POST) => status(path, { method: 'POST', headers, body });

    // outro site aberto no navegador
    check('POST vindo de outro site', (await post('/api/controle', '{}', { ...JSON_POST, Origin: 'https://mau.com' })) === 403);
    check('POST sem o cabeçalho do painel', (await post('/api/controle', '{}', { 'Content-Type': 'application/json' })) === 400);
    check('POST que não é JSON', (await post('/api/controle', '{}', { 'Content-Type': 'text/plain', 'X-Painel': '1' })) === 400);
    check('outro nome no Host (DNS rebinding)', (await status('/api/estado', { headers: { Host: 'mau.com' } })) === 403);
    check('nem a página abre com outro Host', (await status('/', { headers: { Host: 'mau.com:3210' } })) === 403);

    // arquivos do computador
    for (const path of ['/.env', '/data/conectores.json', '/../data/conectores.json', '/..%2f..%2f.env', '/painel/..%2f..%2f..%2f.env', '/src/config.js', '/package.json']) {
      check(`arquivo do projeto: ${path}`, (await status(path)) === 404);
    }
    for (const path of ['/server.js', '/page.js', '/js/../../server.js', '/js/..%2f..%2fserver.js', '/js/abas/..%2f..%2f..%2fserver.js', '/css/%2e%2e%2f%2e%2e%2fserver.js',
      '/js/abas', '/js/abas/', '/css/cores.css%00.js', '/js/nada.js', '/pagina/index.html', '/js/principal.js.map']) {
      check(`fora dos arquivos da página: ${path}`, (await status(path)) === 404);
    }
    for (const id of ['../../.env', '..%2f..%2f.env', '/etc/passwd', '%00']) {
      check(`galeria com caminho no lugar do ID: ${id}`, (await status(`/api/galeria/arquivo?id=${id}`)) === 404);
    }

    // pedidos quebrados
    check('JSON quebrado', (await post('/api/config', '{x')) === 400);
    check('corpo de 5 MB', (await post('/api/config', 'x'.repeat(5e6))) === 413);
    for (const path of ['/api/config', '/api/login', '/api/galeria/apagar', '/api/conectores', '/api/controle', '/api/cota/zerar']) {
      const answer = await post(path, 'null');
      check(`corpo "null" em ${path}: recusa sem quebrar`, answer >= 400 && answer < 500, answer);
    }
    check('opção que não existe', (await post('/api/config', '{"changes":{"PAINEL_SENHA":"x"}}')) === 400);
    check('opção "__proto__"', (await post('/api/config', '{"changes":{"__proto__":{"a":1},"constructor":"x"}}')) === 400);
    check('endereço malformado', [400, 404].includes(await status('//')));
    check('cookie malformado não derruba', (await status('/api/estado', { headers: { Cookie: 'painel_sessao=%E0%A4%A' } })) === 200);
    check('rota que não existe', (await status('/api/nada')) === 404);
    check('método errado', (await status('/api/estado', { method: 'DELETE' })) === 404);
    check('o painel continua de pé', (await status('/api/sessao')) === 200);

    const { headers } = await request(bot, '/');
    const csp = headers['content-security-policy'] || '';
    check('a página não aceita script escrito dentro dela', /script-src 'self'(;|$)/.test(csp), csp);
    check('a página não abre dentro de outro site', /frame-ancestors 'none'/.test(csp) && headers['x-frame-options'] === 'DENY', headers);
    check('nenhum erro interno no terminal', !/erro interno|⚠️ {2}Painel:/.test(bot.logs), bot.logs.split('\n').filter((l) => /Painel:/.test(l)));
  });
});

suite('painel com senha', async ({ check }) => {
  const senha = 'senha-de-teste';
  await withBot({ env: { PAINEL_SENHA: senha } }, async (bot) => {
    const login = (password) => request(bot, '/api/login', { method: 'POST', headers: JSON_POST, body: JSON.stringify({ password }) });
    check('a página abre, para mostrar o login', (await request(bot, '/')).status === 200);
    for (const [path, type] of [['/js/principal.js', 'text/javascript'], ['/js/abas/agora.js', 'text/javascript'], ['/css/cores.css', 'text/css']]) {
      const file = await request(bot, path);
      check(`o arquivo da página também: ${path}`, file.status === 200 && String(file.headers['content-type']).startsWith(type), file.status);
    }
    const sessao = JSON.parse((await request(bot, '/api/sessao')).body);
    check('a sessão diz que falta a senha', sessao.passwordRequired === true && sessao.loggedIn === false, sessao);
    for (const path of ['/api/estado', '/api/logs', '/api/config', '/api/galeria/arquivo?id=1']) {
      check(`sem entrar, ${path} é negado`, (await request(bot, path)).status === 401);
    }
    check('sem entrar, nada muda', (await request(bot, '/api/config', { method: 'POST', headers: JSON_POST, body: '{"changes":{"VERBOSE":"true"}}' })).status === 401);

    const entrou = await login(senha);
    const [cookie] = entrou.headers['set-cookie'] || [''];
    check('a senha certa entra, com cookie protegido', entrou.status === 200 && /HttpOnly; SameSite=Strict/.test(cookie) && !cookie.includes(senha), cookie);
    const Cookie = cookie.split(';')[0];
    check('com o cookie, o painel responde', (await request(bot, '/api/estado', { headers: { Cookie } })).status === 200);
    check('cookie inventado não entra', (await request(bot, '/api/estado', { headers: { Cookie: 'painel_sessao=abc' } })).status === 401);
    const saiu = await request(bot, '/api/sair', { method: 'POST', headers: { ...JSON_POST, Cookie }, body: '{}' });
    check('sair apaga o cookie', /Max-Age=0/.test(saiu.headers['set-cookie']?.[0]), saiu.headers);

    const erradas = [];
    for (let i = 0; i < 5; i++) erradas.push((await login('errada')).status);
    check('senha errada é recusada', erradas.every((s) => s === 401), erradas);
    check('depois de cinco erros, espera um minuto, até com a certa', (await login(senha)).status === 429);
    check('a senha não aparece no terminal', !bot.logs.includes(senha));
  });
});

suite('as rotas do painel', async ({ check }) => {
  await withBot({ env: { GALERIA_DIAS: '7' } }, async (bot) => {
    const get = (path) => bot.api(path);
    const post = (path, body = {}) => bot.api(path, body);
    const change = (changes, view) => post('/api/config', { changes, view });

    // um pouco de uso: um pedido que dá certo, um meme na galeria e um jogo aberto
    await bot.ask('!piada', { from: BIA });
    bot.ai.reply = ({ messages: [system] }) => (/meme/i.test(system.content) ? '{"caption":"piada","prompt":"a cat"}' : 'ok');
    bot.say('!meme segunda-feira');
    await waitFor(() => bot.telegram.sent.some((c) => c.method === 'sendPhoto'));
    await bot.ask('!votação pizza?', { until: /abriu a votação/ });

    // Agora, Histórico e Logs
    const estado = await get('/api/estado');
    check('Agora: os dois apps, a IA, o ComfyUI e o dia', estado.bot.whatsapp === 'conectado' && estado.bot.telegram.value === 'conectado' && estado.ai.ok && estado.comfy.ok && estado.today && estado.games === 1, estado);
    check('Agora: a GPU e o histórico dela', estado.comfy.gpu.vramTotal > 0 && Array.isArray(estado.hardware.history), estado.hardware);
    const historico = await get('/api/historico?limite=2');
    check('Histórico: respeita o limite', historico.records.length === 2, historico.records.length);
    const [rec] = historico.records;
    check('Histórico: um pedido pelo ID', (await get(`/api/tarefa?id=${rec.id}`)).record.id === rec.id);
    check('Histórico: pedido que não existe', (await get('/api/tarefa?id=99999')).status === 404);
    const logs = await get('/api/logs');
    check('Logs: linhas do terminal', logs.lines.length > 3 && logs.lines.every((l) => typeof l.text === 'string'), Object.keys(logs));

    // Configuração
    const cfg = await get('/api/config');
    check('Grupos e Cotas: comandos, grupos, admins e uso de hoje', cfg.commands.length > 20 && cfg.groups.ok && cfg.admins.some((a) => a.id === '900@tg') && cfg.usage.some((u) => u.id === `${ANA.id}@tg` && u.count >= 1), cfg.usage);
    const validas = [
      { MAX_PER_DAY: '10' }, { ALLOWED_GROUPS: `${GROUP.id}@tg` }, { GROUP_COMMANDS: `${GROUP.id}@tg:clima,quiz` }, { ADMIN_IDS: '5511999999999,900@tg' },
      { ALLOW_DIRECT: 'true' }, { PIX_KEY: 'chave@teste' }, { VERBOSE: 'false' }, { QUIZ_COMMAND: '!perguntas' }, { RESUMO_MAX_MESSAGES: '300' }, { AI_TEMPERATURE: '0.5' },
      { AI_MODEL: 'modelo-b' }, { IMAGE_MODEL: 'flux3' }, { VIDEO_DURATION_SEC: '8' }, { ALERT_WHATSAPP: 'admins' }, { QUIZ_WINDOW_SEC: '40' }, { GALERIA_DIAS: '3' },
    ];
    for (const changes of validas) {
      const r = await change(changes);
      const [[key, value]] = Object.entries(changes);
      check(`salva ${key}`, r.status === 200 && r.options[key].value === value, r.error || r.options?.[key]);
    }
    const invalidas = {
      'cota zero': { MAX_PER_DAY: '0' },
      'grupo com ID errado': { ALLOWED_GROUPS: 'abc' },
      'comando que não existe': { GROUP_COMMANDS: `${GROUP.id}@tg:nada` },
      'admin com letra': { ADMIN_IDS: 'fulano' },
      'sim no lugar de true': { ALLOW_DIRECT: 'sim' },
      'chave Pix em duas linhas': { PIX_KEY: 'a\nb' },
      'nome de comando sem !': { QUIZ_COMMAND: 'quiz' },
      'nome de outro comando': { QUIZ_COMMAND: '!piada' },
      'grafia extra de outro comando': { QUIZ_COMMAND: '!voto' },
      'temperatura alta demais': { AI_TEMPERATURE: '3' },
      'modelo que não existe': { AI_MODEL: 'nao-tem' },
      'modelo de imagem desconhecido': { IMAGE_MODEL: 'nada' },
      'aviso desconhecido': { ALERT_WHATSAPP: 'todos' },
      'tempo de jogo fora do limite': { QUIZ_WINDOW_SEC: '9999' },
      'opção que o painel não muda': { TELEGRAM_BOT_TOKEN: 'x' },
    };
    for (const [nome, changes] of Object.entries(invalidas)) {
      const r = await change(changes);
      check(`recusa: ${nome}`, r.status === 400 && r.error, r);
    }
    const voltou = await change({ AI_MODEL: null, QUIZ_COMMAND: null, ALLOWED_GROUPS: null, GROUP_COMMANDS: null });
    check('restaurar volta ao .env', voltou.options.AI_MODEL.value === 'modelo' && voltou.options.QUIZ_COMMAND.source !== 'painel', voltou.options.AI_MODEL);
    check('a resposta vem no formato da aba que salvou', (await change({ AI_TEMPERATURE: '0.6' }, 'modelos')).values.AI_TEMPERATURE === '0.6' && (await change({ QUIZ_WINDOW_SEC: '41' }, 'jogos')).values.QUIZ_WINDOW_SEC === 41 && (await change({ ALERT_MAC: 'false' }, 'avisos')).values.ALERT_MAC === 'false' && Array.isArray((await change({ GALERIA_DIAS: '5' }, 'galeria')).items));

    const zerada = await post('/api/cota/zerar', { id: `${ANA.id}@tg` });
    check('zerar a cota de uma pessoa', zerada.status === 200 && !zerada.usage.some((u) => u.id === `${ANA.id}@tg` && u.count > 0), zerada.usage);
    check('zerar a cota sem dizer de quem', (await post('/api/cota/zerar')).status === 400);

    // Modelos, Jogos, Estatísticas e Avisos
    const modelos = await get('/api/modelos');
    check('Modelos: a lista do servidor, os valores e as opções', modelos.text.ok && modelos.text.models.length === 2 && modelos.values.AI_MODEL === 'modelo' && modelos.choices.IMAGE_MODEL.length > 1, modelos.text);
    const jogos = await get('/api/jogos');
    check('Jogos: a votação aberta, com o nome do grupo', jogos.games.length === 1 && jogos.games[0].chatName === GROUP.title, jogos.games);
    check('Jogos: encerrar', (await post('/api/jogos/encerrar', { chatJid: `${GROUP.id}@tg` })).games.length === 0);
    check('Jogos: encerrar de novo', (await post('/api/jogos/encerrar', { chatJid: `${GROUP.id}@tg` })).status === 409);
    check('Estatísticas', (await get('/api/estatisticas?dias=7')).now > 0);
    const avisos = await get('/api/avisos');
    check('Avisos: o que é vigiado e onde avisa', avisos.checks.some((c) => c.key === 'telegram') && avisos.values.ALERT_WHATSAPP === 'admins', avisos.checks);
    const teste = await post('/api/avisos/testar');
    check('Avisos: mandar um teste', teste.status === 200 && teste.test && bot.telegram.sent.some((c) => c.chat_id === '900'), teste.test);

    // Galeria: arquivo inteiro, um pedaço (vídeo e música avançam assim), baixar e apagar
    const { items } = await get('/api/galeria');
    check('Galeria: o meme está lá', items.length === 1 && items[0].kind === 'meme', items);
    const file = `/api/galeria/arquivo?id=${encodeURIComponent(items[0]?.id)}`;
    const inteiro = await request(bot, file);
    check('Galeria: a imagem, isolada da página', inteiro.status === 200 && /^image\//.test(inteiro.headers['content-type']) && /sandbox/.test(inteiro.headers['content-security-policy']), inteiro.headers);
    const pedaco = await request(bot, file, { headers: { Range: 'bytes=0-99' } });
    check('Galeria: só um pedaço', pedaco.status === 206 && pedaco.body.length === 100 && pedaco.body.equals(inteiro.body.subarray(0, 100)), pedaco.headers);
    check('Galeria: o fim do arquivo', (await request(bot, file, { headers: { Range: 'bytes=-10' } })).body.equals(inteiro.body.subarray(-10)));
    check('Galeria: pedaço depois do fim', (await request(bot, file, { headers: { Range: 'bytes=999999999-' } })).status === 416);
    check('Galeria: baixar', /^attachment/.test((await request(bot, `${file}&baixar=1`)).headers['content-disposition']));
    check('Galeria: apagar um que não existe', (await post('/api/galeria/apagar', { id: 'nada' })).status === 404);
    check('Galeria: apagar tudo', (await post('/api/galeria/apagar', { all: true })).items.length === 0);

    // Controles
    const controle = async (acao, id) => (await post('/api/controle', { acao, id })).status;
    check('controle: tirar a IA da GPU', (await controle('tirar-ia')) === 200);
    check('controle: liberar a VRAM do ComfyUI', (await controle('liberar-comfy')) === 200);
    check('controle: cancelar um pedido que já saiu da fila', (await controle('cancelar', 99999)) === 409);
    check('controle: interromper o que não está gerando', (await controle('interromper', 99999)) === 409);
    check('controle: reiniciar só com o supervisor', (await controle('reiniciar')) === 409);
    check('controle: ação desconhecida', (await controle('explodir')) === 400);
    check('nenhum erro inesperado no terminal', !/❌|não tratad|⚠️ {2}Painel:/i.test(bot.logs), bot.logs.split('\n').filter((l) => /❌|não tratad|Painel:/i.test(l)));
  });
});
