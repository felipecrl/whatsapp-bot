'use strict';
/** Os erros dos serviços de IA da internet, com a explicação que o painel mostra. */

/**
 * kind:
 * - key, credits, model: não passa sem alguém mexer (chave, saldo, modelo que saiu do ar)
 * - busy, down: passa sozinho (limite de pedidos, serviço ou internet fora do ar)
 * - params: o serviço não aceitou este pedido, mas pode aceitar o próximo
 * - refused: o filtro de conteúdo do serviço barrou o pedido
 */
class CloudError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const TEXT = {
  key: 'o serviço não aceitou a chave',
  credits: 'a conta do serviço está sem crédito ou no limite de gasto',
  model: 'esse modelo não está disponível na sua conta',
  busy: 'o serviço está limitando os pedidos agora',
  down: 'o serviço está fora do ar',
  refused: 'o serviço recusou o pedido',
};

const cloudError = (kind, detail = '') => new CloudError(kind, TEXT[kind] ? `${TEXT[kind]}${detail ? ` (${detail})` : ''}` : detail);

/** O detalhe que o serviço mandou, numa linha curta e sem a chave (alguns repetem a chave no erro). */
function shorten(text, key = '') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return (key ? clean.split(key).join('•••') : clean).slice(0, 200);
}

module.exports = { CloudError, cloudError, shorten };
