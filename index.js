// DNS do Tailscale no Mac: duas consultas simultâneas do mesmo nome atrasavam 5 s (src/core/dnsCache.js)
require('./src/core/dnsCache').install();

// O Node dá 250 ms para cada endereço de um servidor abrir a conexão e então pula para o próximo.
// O Telegram fica a ~200 ms daqui: qualquer oscilação fazia ele largar o IPv4, que funciona, pelo
// IPv6, que muitas redes não têm, e a conexão falhava com ETIMEDOUT.
require('net').setDefaultAutoSelectFamilyAttemptTimeout(3000);

// Horário em todo log. Cada linha também vai para o painel (aba Logs) e, se foi escrita
// durante um pedido, fica guardada junto dele (histórico do painel).
const logBuffer = require('./src/core/logBuffer');
const tasks = require('./src/core/tasks');
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    const now = new Date();
    const stamp = now.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    original(`[${stamp}]`, ...args);
    try {
      const text = logBuffer.push(level, args);
      tasks.attachLog(level, text);
    } catch {
      /* o log do terminal nunca pode falhar por causa do painel */
    }
  };
}

// Um erro esquecido em algum ponto assíncrono (timer de jogo, envio com a aba morta...) não
// pode derrubar o bot inteiro: o Node 24 encerra o processo numa rejeição não tratada.
process.on('unhandledRejection', (err) => {
  console.error('⚠️  Erro não tratado (o bot continua no ar):', (err && err.stack) || err);
});
// Exceção síncrona solta deixa o processo num estado incerto: registra e encerra
// (scripts/run-forever.sh religa o bot em 5s).
process.on('uncaughtException', (err) => {
  console.error('❌ Exceção não tratada — encerrando o bot:', (err && err.stack) || err);
  process.exit(1);
});

const { createBot } = require('./src/bot');

createBot();
