'use strict';
/**
 * SSD e GPU do servidor de IA, para o painel.
 *   SSD: espaço, velocidade de leitura e gravação, swap e temperatura. Modelo que não cabe na VRAM
 *        nem na RAM é lido do SSD durante a resposta, e aí o disco vira o gargalo.
 *   GPU: quanto está trabalhando, temperatura, energia e ventoinha (a VRAM vem do ComfyUI).
 *
 * O ComfyUI e o llama-swap não informam nada disso. O bot abre UMA conexão SSH (SERVIDOR_SSH, com
 * chave, sem senha) e deixa nela um laço que só lê /sys, /proc, df e nvidia-smi a cada 3 s. Nada é
 * instalado nem gravado no servidor, e o laço acaba junto com a conexão. Sem SERVIDOR_SSH, fica
 * desligado; servidor sem nvidia-smi mostra só o SSD.
 */
const { spawn } = require('child_process');

const config = require('../config');

const STALE_MS = 15000; // sem leitura há mais que isso = sem resposta
const RETRY_MIN_MS = 5000;
const RETRY_MAX_MS = 60000;
const SECTOR = 512; // unidade de /sys/block/*/stat, qualquer que seja o setor do disco

// usuario@servidor, servidor ou um Host do ~/.ssh/config. Não começa com "-" (viraria opção do ssh).
const HOST_RE = /^(?:[A-Za-z0-9_][\w.-]*@)?[A-Za-z0-9][\w.-]*$/;
const isValidHost = (host) => HOST_RE.test(host);

// O disco é o da pasta do usuário, onde ficam os modelos. A entrada padrão fica aberta enquanto o
// bot vive: se ele morrer, até por kill -9, ela fecha, o vigia mata o laço e a conexão acaba.
const REMOTE_SCRIPT = `
exec 3<&0
(cat <&3 > /dev/null; kill $$ 2>/dev/null) > /dev/null 2>&1 &
SRC=$(df --output=source "$HOME" | tail -n 1)
D=$(lsblk -nslo NAME,TYPE "$SRC" 2>/dev/null | awk '$2 == "disk" { print $1; exit }')
if [ -z "$D" ] || [ ! -r "/sys/block/$D/stat" ]; then echo "E|disco"; exit 3; fi
M=$(lsblk -dno MODEL "/dev/$D" | sed 's/[| ]*$//')
T=$(ls /sys/block/$D/device/hwmon*/temp1_input /sys/block/$D/device/hwmon/hwmon*/temp1_input 2>/dev/null | head -n 1)
N=$(command -v nvidia-smi)
echo "I|$D|$M|\${N:+gpu}"
while :; do
  read -r up rest < /proc/uptime
  read -r a b rs c d e ws rest < "/sys/block/$D/stat"
  sw=$(awk 'NR > 1 && $1 !~ /zram/ { t += $3; u += $4 } END { print t + 0 "|" u + 0 }' /proc/swaps)
  sp=$(df -B1 --output=used,avail "$HOME" | awk 'END { print $1 "|" $2 }')
  t=
  if [ -n "$T" ]; then read -r t < "$T"; fi
  printf 'S|%s|%s|%s|%s|%s|%s\\n' "$up" "$rs" "$ws" "$sp" "$sw" "$t" || exit 0
  if [ -n "$N" ]; then
    g=$(timeout 3 "$N" --query-gpu=utilization.gpu,temperature.gpu,fan.speed,power.draw,power.limit --format=csv,noheader,nounits 2>/dev/null | head -n 1 | tr -d ' ' | tr ',' '|')
    printf 'G|%s\\n' "$g" || exit 0
  fi
  sleep 3
done
`;

let child = null;
let retryTimer = null;
let retryMs = RETRY_MIN_MS;
let info = null; // { name, model, gpu: o servidor tem nvidia-smi }
let sample = null; // última leitura
let rates = { read: null, write: null }; // bytes/s entre as duas últimas leituras
let mark = null; // leitura em que readRateSinceLast() parou
let gpu = null; // última leitura da GPU
let gpuUse = { sum: 0, n: 0 }; // uso somado desde o último gpuUseSinceLast()
let error = null;

const enabled = () => !!config.servidorSsh && isValidHost(config.servidorSsh);

// 0, 36.19, [N/A]: o que a placa não informa vira null
const gpuNumber = (s) => (s && Number.isFinite(Number(s)) ? Number(s) : null);
function handleGpu(f, now) {
  const [use, temp, fan, power, powerLimit] = f.map(gpuNumber);
  if (use == null) return; // nvidia-smi falhou ou demorou: a leitura anterior vence sozinha
  gpu = { at: now, use, temp, fan, power, powerLimit };
  gpuUse.sum += use;
  gpuUse.n++;
}

function handleLine(line, now = Date.now()) {
  const f = line.trim().split('|');
  if (f[0] === 'E') {
    error = 'não achei o disco da pasta do usuário no servidor';
    return;
  }
  if (f[0] === 'I') {
    info = { name: f[1], model: f[2] || f[1], gpu: f[3] === 'gpu' };
    return;
  }
  if (f[0] === 'G') return handleGpu(f.slice(1), now);
  if (f[0] !== 'S') return; // aviso do shell, mensagem de boas-vindas
  const [up, rs, ws, used, avail, swapTotalKb, swapUsedKb] = f.slice(1, 8).map(Number);
  if (![up, rs, ws, used, avail].every(Number.isFinite) || used + avail <= 0) return;
  const next = {
    at: now,
    up,
    read: rs * SECTOR,
    written: ws * SECTOR,
    used,
    avail,
    swapTotal: (swapTotalKb || 0) * 1024,
    swapUsed: (swapUsedKb || 0) * 1024,
    temp: f[8] ? Math.round(Number(f[8]) / 1000) || null : null,
  };
  // contador menor que o anterior = o servidor reiniciou: a conta recomeça
  if (sample && next.up > sample.up && next.read >= sample.read && next.written >= sample.written) {
    const secs = next.up - sample.up;
    rates = { read: (next.read - sample.read) / secs, write: (next.written - sample.written) / secs };
  } else {
    rates = { read: null, write: null };
    mark = null;
  }
  sample = next;
  if (!mark) mark = next;
  if (error) console.log('💽 SSD e GPU do servidor: leitura de volta');
  error = null;
  retryMs = RETRY_MIN_MS;
}

/** Erro do ssh em uma frase que diz o que fazer. */
function explain(stderr, code) {
  if (/Permission denied/i.test(stderr)) return 'o servidor recusou a chave SSH (o bot não digita senha)';
  if (/Host key verification failed/i.test(stderr)) return 'servidor ainda desconhecido: entre nele uma vez por ssh no terminal';
  if (/Could not resolve/i.test(stderr)) return 'não achei o servidor pelo nome';
  if (/timed out|refused|unreachable|No route|closed by|reset by|Broken pipe/i.test(stderr)) return 'sem conexão SSH com o servidor';
  return `a conexão SSH caiu (código ${code})`;
}

function connect() {
  retryTimer = null;
  if (child || !enabled()) return;
  let out = '';
  let err = '';
  const p = spawn('ssh', [
    '-T',
    '-o', 'BatchMode=yes', // nunca pede senha
    '-o', 'ConnectTimeout=8',
    '-o', 'ServerAliveInterval=5',
    '-o', 'ServerAliveCountMax=2',
    '-o', 'ControlPath=none',
    '-o', 'ClearAllForwardings=yes',
    '-o', 'ForwardAgent=no',
    config.servidorSsh,
    `sh -c '${REMOTE_SCRIPT.replace(/'/g, `'\\''`)}'`,
  ], { stdio: ['pipe', 'pipe', 'pipe'] });
  child = p;
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (chunk) => {
    out += chunk;
    const lines = out.split('\n');
    out = lines.pop().slice(-2000);
    lines.forEach((l) => handleLine(l));
  });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (chunk) => { err = (err + chunk).slice(-2000); });
  p.stdin.on('error', () => {}); // só fica aberta (ver REMOTE_SCRIPT); nada é escrito

  let ended = false;
  const finish = (why) => {
    if (ended) return;
    ended = true;
    child = null;
    if (why) {
      if (why !== error) console.warn(`⚠️  SSD e GPU do servidor: ${why}. Tento de novo sozinho.`);
      error = why;
    }
    retryTimer = setTimeout(connect, retryMs);
    if (retryTimer.unref) retryTimer.unref();
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  };
  p.on('error', (e) => finish(e.code === 'ENOENT' ? 'o comando ssh não existe neste computador' : e.message));
  // o "disco não encontrado" já deixou o próprio erro
  p.on('close', (code) => finish(code === 3 && error ? error : explain(err, code)));
}

function start() {
  if (!config.servidorSsh || child || retryTimer) return;
  if (!enabled()) return; // o configCheck avisa que o valor é inválido
  connect();
  process.once('exit', () => { if (child) child.kill(); });
}

/** O SSD, para o painel. null = desligado (sem SERVIDOR_SSH). */
function disk(now = Date.now()) {
  if (!enabled()) return null;
  if (!sample || now - sample.at > STALE_MS) {
    return { ok: false, connecting: !error && !sample, error: error || (sample ? 'sem leitura há alguns segundos' : null) };
  }
  return {
    ok: true,
    model: info ? info.model : null,
    used: sample.used,
    free: sample.avail,
    // como o df: a reserva do sistema (5% no ext4) não conta como espaço para usar
    total: sample.used + sample.avail,
    readBps: rates.read,
    writeBps: rates.write,
    swapTotal: sample.swapTotal,
    swapUsed: sample.swapUsed,
    temp: sample.temp,
  };
}

/** O trabalho da GPU, para o painel. null = desligado ou servidor sem nvidia-smi. */
function gpuLoad(now = Date.now()) {
  if (!enabled() || (info && !info.gpu)) return null;
  if (!gpu || now - gpu.at > STALE_MS) return { ok: false };
  return { ok: true, use: gpu.use, temp: gpu.temp, fan: gpu.fan, power: gpu.power, powerLimit: gpu.powerLimit };
}

/** Uso médio da GPU (%) desde a chamada anterior, para o gráfico; null = sem leitura. */
function gpuUseSinceLast() {
  const { sum, n } = gpuUse;
  gpuUse = { sum: 0, n: 0 };
  return n ? Math.round(sum / n) : null;
}

/** Média de leitura do SSD (bytes/s) desde a chamada anterior, para o gráfico; null = sem leitura. */
function readRateSinceLast(now = Date.now()) {
  if (!sample || now - sample.at > STALE_MS) {
    mark = null;
    return null;
  }
  const from = mark;
  mark = sample;
  if (!from || sample.up <= from.up || sample.read < from.read) return null;
  return (sample.read - from.read) / (sample.up - from.up);
}

module.exports = { start, disk, gpuLoad, readRateSinceLast, gpuUseSinceLast, isValidHost, __test: { handleLine, explain, REMOTE_SCRIPT } };
