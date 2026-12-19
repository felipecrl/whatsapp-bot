// Horário em todo log (o terminal é o único registro do que aconteceu)
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    const now = new Date();
    const stamp = now.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    original(`[${stamp}]`, ...args);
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
