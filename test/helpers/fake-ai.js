'use strict';
/** O servidor de IA de mentira (llama-swap, formato da OpenAI). `reply` decide a resposta de cada chamada. */
const http = require('http');

const DEFAULT_REPLY = 'Resposta *forte* da IA <ok> & tal';

function createAi(models = ['modelo', 'modelo-b']) {
  const ai = {
    calls: [], // o corpo de cada chamada
    models,
    reply: null, // (corpo) → texto, ou { content, tool_calls }
  };
  ai.server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const answer = (body) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/v1/models') return answer({ data: ai.models.map((id) => ({ id })) });
    if (req.url === '/running') return answer({ running: [] });
    if (req.url !== '/v1/chat/completions') return answer({});
    const body = JSON.parse(Buffer.concat(chunks));
    ai.calls.push(body);
    const reply = ai.reply ? ai.reply(body) : DEFAULT_REPLY;
    const message = reply && typeof reply === 'object' ? reply : { content: reply };
    return answer({ choices: [{ message, finish_reason: 'stop' }], usage: { completion_tokens: 9 } });
  });
  return ai;
}

/** Uma resposta em que a IA pede uma ferramenta. */
const toolCall = (name, args) => ({
  content: '',
  tool_calls: [{ id: 'a', type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }],
});

module.exports = { createAi, toolCall };
