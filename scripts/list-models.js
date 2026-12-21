require('dotenv').config();
const config = require('../src/config');
const { listModels } = require('../src/services/ai');

listModels()
  .then((models) => {
    console.log(`Modelos no servidor de IA (${config.ai.baseUrl}):`);
    for (const id of models) console.log(`  ${id === config.ai.model ? '→' : '-'} ${id}`);
    if (!config.ai.model) console.log('\n⚠️  AI_MODEL vazio no .env: escolha um dos modelos acima');
    else if (!models.includes(config.ai.model)) console.log(`\n⚠️  AI_MODEL="${config.ai.model}" não está nessa lista`);
    else console.log('\n→ = modelo configurado em AI_MODEL no .env');
  })
  .catch((err) => {
    console.error(`Não foi possível consultar o servidor de IA (${config.ai.baseUrl}): ${err.message}`);
    console.error('Verifique se o servidor está ligado, se o Tailscale está conectado e se a AI_API_KEY está certa.');
    process.exit(1);
  });
