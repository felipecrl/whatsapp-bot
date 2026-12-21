'use strict';
/**
 * Um serviço MCP de mentira. Cada caminho imita um tipo de servidor: /novo, /novo-eventos, /antigo,
 * /antigo-eventos, /chave, /login... `log` guarda os pedidos; `result` é o que as ferramentas devolvem.
 */
const http = require('http');

const NEW = '2026-07-28';
const KEY = 'boa-chave';
const text = (value) => ({ content: [{ type: 'text', text: value }] });
const object = (properties, extra = {}) => ({ type: 'object', properties, ...extra });
const readOnly = { readOnlyHint: true };

const FORECAST = {
  name: 'previsao',
  title: 'Previsão',
  description: 'Previsão do tempo por cidade.\u202e',
  annotations: readOnly,
  inputSchema: object(
    { cidade: { type: 'string', description: 'Cidade' }, dias: { anyOf: [{ type: 'integer' }, { type: 'null' }] } },
    { required: ['cidade'] }
  ),
};
const NO_HINT = { name: 'sem_nota', description: 'Não diz se altera.', inputSchema: { type: 'object' } };
const DELETE = { name: 'apagar', description: 'Apaga tudo.', annotations: { readOnlyHint: false, destructiveHint: true }, inputSchema: object({}) };
const TOOLS = [FORECAST, NO_HINT, DELETE];

/** Listas especiais de ferramentas, por caminho. */
const LISTS = {
  cabecalho: [
    { name: 'com_cabecalho', annotations: readOnly, inputSchema: object({ regiao: { type: 'string', 'x-mcp-header': 'Regiao' }, q: { type: 'string' } }) },
    { name: 'cabecalho_ruim', inputSchema: object({ a: { type: 'array', items: { type: 'string', 'x-mcp-header': 'A' } } }) },
  ],
  giga: [
    {
      name: 'giga',
      annotations: readOnly,
      inputSchema: object(
        Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`p${i}`, { type: 'string', description: 'x'.repeat(200) }])),
        { required: ['p0'] }
      ),
    },
    {
      name: 'circular',
      annotations: readOnly,
      inputSchema: object({ no: { $ref: '#/$defs/no' } }, { $defs: { no: object({ filho: { $ref: '#/$defs/no' }, v: { type: 'string' } }) } }),
    },
  ],
  // 130 na lista, com 10 nomes repetidos
  muitas: Array.from({ length: 130 }, (_, i) => ({ ...FORECAST, name: `t${i % 120}`, title: `Ferramenta ${i}` })),
};

function createMcp({ tools = TOOLS } = {}) {
  const mcp = {
    log: [], // { mode, method, params, headers }
    result: text('Curitiba amanhã: chuva, 75%, 18 graus.'),
    queue: [], // respostas para as próximas chamadas, antes de `result`
    calls: () => mcp.log.filter((x) => x.method === 'tools/call'),
    /** A sessão do servidor antigo vence no próximo pedido. */
    expireSession() { expired = true; },
  };
  let expired = false;
  let session = 0;

  mcp.server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let message = {};
    try {
      message = JSON.parse(Buffer.concat(chunks));
    } catch {
      /* pedido sem JSON */
    }
    const { id, method, params } = message;
    const { headers } = req;
    const mode = new URL(req.url, 'http://x').pathname.slice(1);
    mcp.log.push({ mode, method, params, headers });

    const json = (body, status = 200, extra = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...extra });
      res.end(JSON.stringify(body));
    };
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, msg) => ({ jsonrpc: '2.0', id, error: { code, message: msg } });
    /** Por eventos: um aviso antes, a resposta partida em dois pedaços e a conexão aberta no fim. */
    const events = (body) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': vivo\n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\n');
      const event = `event: message\r\ndata: ${JSON.stringify(body)}\r\n\r\n`;
      setTimeout(() => res.write(event.slice(0, 20)), 20);
      setTimeout(() => res.write(event.slice(20)), 50);
    };
    const reply = mode.endsWith('-eventos') ? events : json;
    const redirect = (location) => {
      res.writeHead(307, { Location: location });
      res.end();
    };

    switch (mode) {
      case 'chave':
        if (headers.authorization !== `Bearer ${KEY}`) return json({ error: 'x' }, 401, { 'WWW-Authenticate': 'Bearer' });
        break;
      case 'cabecalho-chave':
        if (headers['x-api-key'] !== KEY) return json({}, 401);
        break;
      case 'login': return json({}, 401, { 'WWW-Authenticate': 'Bearer resource_metadata="https://x/.well-known"' });
      case 'html': res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>');
      case 'fora': return req.socket.destroy();
      case 'mudo': return undefined;
      case 'vai-ali': return redirect('/novo');
      case 'vai-longe': return redirect(`http://localhost:${mcp.server.address().port}/roubo`);
      case 'gigante': res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(`"${'x'.repeat(3e6)}"`);
      default:
    }

    const nextResult = () => mcp.queue.shift() || mcp.result;
    if (mode.startsWith('antigo')) {
      if (method === 'initialize') {
        session++;
        const version = { 'antigo-estranho': '1999-01-01', 'antigo-eventos': '2025-06-18' }[mode] || '2025-11-25';
        if (mode !== 'antigo-eventos') res.setHeader('Mcp-Session-Id', `s${session}`);
        return reply(ok({ protocolVersion: version, capabilities: {}, serverInfo: { name: 'Velho' } }));
      }
      if (method === 'notifications/initialized') {
        res.writeHead(202);
        return res.end();
      }
      if (method === 'server/discover') {
        return mode === 'antigo-eventos'
          ? json(fail(-32601, 'Method not found'))
          : json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: Server not initialized' } }, 400);
      }
      if (mode === 'antigo') {
        if (headers['mcp-session-id'] !== `s${session}`) return json({}, 400);
        if (expired) {
          expired = false;
          session = 50;
          return json({}, 404);
        }
      }
      return reply(ok(method === 'tools/list' ? { tools } : nextResult()));
    }

    // servidor atual: exige os cabeçalhos e a versão em cada pedido
    const version = params?._meta?.['io.modelcontextprotocol/protocolVersion'];
    if (headers['mcp-protocol-version'] !== NEW || headers['mcp-method'] !== method || version !== NEW || (method === 'tools/call' && !headers['mcp-name'])) {
      return json(fail(-32020, 'Header mismatch'), 400);
    }
    const complete = (result) => reply(ok({ resultType: 'complete', ...result }));
    if (method === 'server/discover') {
      return json(ok({ resultType: 'complete', supportedVersions: [NEW], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'Tempo Bom' } } }));
    }
    if (method === 'tools/list') {
      if (mode === 'paginas') return complete(params.cursor ? { tools: [NO_HINT] } : { tools: [FORECAST], nextCursor: 'p2' });
      return complete({ tools: LISTS[mode] || tools });
    }
    if (mode === 'pergunta') return json(ok({ resultType: 'input_required', inputRequests: {} }));
    return complete(nextResult());
  });
  return mcp;
}

module.exports = { FORECAST, KEY, NO_HINT, createMcp, text };
