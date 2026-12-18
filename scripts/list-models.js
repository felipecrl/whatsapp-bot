require('dotenv').config();
const { listModels } = require('../src/ai');

listModels()
  .then((models) => {
    console.log('Modelos disponíveis no Ollama:');
    for (const id of models) console.log('  -', id);
    console.log('\nUse esse id em OLLAMA_MODEL no arquivo .env');
  })
  .catch((err) => {
    console.error('Não foi possível consultar o Ollama:', err.message);
    console.error('Verifique se o Ollama está rodando (porta 11434) e se o Tailscale está conectado.');
    process.exit(1);
  });
