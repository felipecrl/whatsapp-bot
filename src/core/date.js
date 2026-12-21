'use strict';
/** A data de hoje para a IA, que não tem relógio. Sempre no horário de Brasília. */
const TIMEZONE = 'America/Sao_Paulo';

/** Hoje (ou daqui a `offset` dias) no formato pedido. options: as do Intl.DateTimeFormat. */
const day = (options, offset = 0) => new Intl.DateTimeFormat('pt-BR', { timeZone: TIMEZONE, ...options }).format(new Date(Date.now() + offset * 86400000));

/** "Agora é segunda-feira, 21 de dezembro de 2026, 13:45 (horário de Brasília)." */
const nowText = () => `Agora é ${day({ dateStyle: 'full' })}, ${day({ timeStyle: 'short' })} (horário de Brasília).`;

module.exports = { TIMEZONE, day, nowText };
