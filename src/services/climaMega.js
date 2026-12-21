/**
 * 🌤️ !Clima — tempo via Open-Meteo (grátis, sem chave)
 * 🍀 !Mega — último resultado da Mega-Sena (API pública grátis)
 * 💵 !Dolar — cotação USD/EUR/BTC em BRL via AwesomeAPI (grátis, sem chave)
 *
 * Todos são "de graça" (não usam IA local, não consomem cota do usuário).
 * Falha de rede/devolve erro amigável — nunca quebra o bot.
 */

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const MEGA_URL = 'https://loteriascaixa-api.herokuapp.com/api/megasena/latest';
const DOLAR_URL = 'https://economia.awesomeapi.com.br/last/USD-BRL,EUR-BRL,BTC-BRL';

/** Códigos WMO → descrição PT-BR (só o que costuma cair no Brasil + básicos) */
const WMO = {
  0: 'céu limpo ☀️',
  1: 'predominantemente limpo 🌤️',
  2: 'parcialmente nublado ⛅',
  3: 'nublado ☁️',
  45: 'névoa 🌫️',
  48: 'névoa com geada 🌫️',
  51: 'garoa fraca 🌦️',
  53: 'garoa 🌦️',
  55: 'garoa intensa 🌧️',
  61: 'chuva fraca 🌧️',
  63: 'chuva 🌧️',
  65: 'chuva forte 🌧️',
  66: 'chuva congelante 🥶',
  67: 'chuva congelante forte 🥶',
  71: 'neve fraca 🌨️',
  73: 'neve 🌨️',
  75: 'neve forte ❄️',
  77: 'grãos de neve ❄️',
  80: 'pancadas de chuva leves 🌦️',
  81: 'pancadas de chuva 🌧️',
  82: 'pancadas de chuva violentas ⛈️',
  85: 'pancadas de neve 🌨️',
  86: 'pancadas de neve fortes ❄️',
  95: 'trovoada ⛈️',
  96: 'trovoada com granizo ⛈️',
  99: 'trovoada com granizo forte ⛈️',
};

function wmo(code) {
  return WMO[Number(code)] || 'clima estranho 🤷';
}

async function fetchJson(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'whatsapp-pesquisa-bot/1.0', Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function brl(valor) {
  return Number(valor || 0)
    .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
    .replace(/,\s*$/, '');
}

/**
 * !Clima <cidade> — tempo AGORA + previsão de hoje (máx/mín + chance de chuva).
 * Retorna o texto pronto para o grupo. Lança erro amigável se a cidade não existir.
 */
async function getClima(cidade) {
  const nome = String(cidade || '').trim();
  if (!nome) throw new Error('SEM_CIDADE');

  // 1) Geocodificação (prefere cidades do Brasil)
  const geo = await fetchJson(
    `${GEO_URL}?name=${encodeURIComponent(nome)}&count=5&language=pt&format=json`
  );
  const resultados = (geo && geo.results) || [];
  if (!resultados.length) {
    throw new Error(`NÃO_ENCONTROU: ${nome}`);
  }
  const lugar =
    resultados.find((r) => r.country_code === 'BR') || resultados[0];

  // 2) Previsão (fuso local da cidade)
  const params = new URLSearchParams({
    latitude: String(lugar.latitude),
    longitude: String(lugar.longitude),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto',
    forecast_days: '1',
  });
  const fx = await fetchJson(`${FORECAST_URL}?${params}`);

  const agora = fx.current || {};
  const hoje = fx.daily || {};
  const local = [lugar.name, lugar.admin1, lugar.country].filter(Boolean).join(', ');

  const linhas = [
    `🌤️ Clima agora em ${local}:`,
    `${wmo(agora.weather_code)} — ${Math.round(agora.temperature_2m)}°C (sensação ${Math.round(agora.apparent_temperature)}°C)`,
    `Umidade ${agora.relative_humidity_2m}% · Vento ${Math.round(agora.wind_speed_10m)} km/h`,
    `Hoje: máx ${Math.round(hoje.temperature_2m_max?.[0] ?? 0)}°C / mín ${Math.round(hoje.temperature_2m_min?.[0] ?? 0)}°C · chance de chuva ${hoje.precipitation_probability_max?.[0] ?? 0}%`,
  ];
  return linhas.join('\n');
}

/**
 * !Mega — último concurso da Mega-Sena + acúmulo.
 * Retorna o texto pronto para o grupo.
 */
async function getMegaSena() {
  const d = await fetchJson(MEGA_URL, 15000);
  if (!d || !d.dezenas) throw new Error('RESPOSTA VAZIA');

  const dezenas = d.dezenas.join(' · ');
  const premio = (d.premiacoes || []).find((p) => p.faixa === 1);
  let premioTexto;
  if (d.acumulou) {
    const acum = d.valorAcumuladoProximoConcurso || d.valorEstimadoProximoConcurso;
    premioTexto = `🏦 ACUMULOU! Próximo prêmio estimado: ${brl(acum)}`;
  } else {
    premioTexto = `💰 Prêmio (6 acertos): ${brl(premio?.valorPremio)} para ${premio?.ganhadores || 0} sortudo(s)`;
  }

  const linhas = [
    `🍀 Mega-Sena — concurso ${d.concurso} (${d.data})`,
    `Dezenas: ${dezenas}`,
    premioTexto,
    d.dataProximoConcurso
      ? `Próximo sorteio: ${d.dataProximoConcurso} (concurso ${d.proximoConcurso}) — alguém vai pagar a rodada? 🎟️`
      : '',
  ].filter(Boolean);
  return linhas.join('\n');
}

function brlDec(valor, casas = 2) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
}

function formatCotacao(label, emoji, item, casas = 2) {
  const pct = Number(item.pctChange || 0);
  const seta = pct > 0 ? '📈' : pct < 0 ? '📉' : '➡️';
  const sinal = pct > 0 ? '+' : '';
  const pctTexto = `${sinal}${pct.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  return (
    `${emoji} *${label}:* ${brlDec(item.bid, casas)} (${seta} ${pctTexto})\n` +
    `   Máx ${brlDec(item.high, casas)} · Mín ${brlDec(item.low, casas)}`
  );
}

/**
 * !Dolar — cotação atual de dólar, euro e bitcoin em reais (AwesomeAPI).
 * Retorna o texto pronto para o grupo.
 */
async function getDolar() {
  const d = await fetchJson(DOLAR_URL, 12000);
  const usd = d && d.USDBRL;
  if (!usd || usd.bid === undefined) throw new Error('RESPOSTA VAZIA');

  const linhas = [
    formatCotacao('Dólar (USD)', '💵', usd, 2),
  ];
  if (d.EURBRL && d.EURBRL.bid !== undefined) {
    linhas.push(formatCotacao('Euro (EUR)', '💶', d.EURBRL, 2));
  }
  if (d.BTCBRL && d.BTCBRL.bid !== undefined) {
    linhas.push(formatCotacao('Bitcoin (BTC)', '₿', d.BTCBRL, 0));
  }

  const atualizado = usd.create_date ? usd.create_date.slice(11, 16) : '';
  if (atualizado) {
    linhas.push('', `Atualizado às ${atualizado} (AwesomeAPI)`);
  }
  return linhas.join('\n');
}

module.exports = { getClima, getMegaSena, getDolar };
