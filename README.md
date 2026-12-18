# WhatsApp Pesquisa Bot 🤖📱

Bot de WhatsApp que funciona como **Agente de IA**: qualquer pessoa no grupo digita

```
!Pesquisa <sua pergunta>
```

e o bot consulta a **IA local (Ollama)** e responde no grupo, mencionando quem perguntou.

- ✅ Cada pessoa tem **10 consultas por dia** (meia-noite em São Paulo; configurável via `MAX_PER_DAY`)
- ✅ Respostas processadas **em fila** (uma por vez, na ordem da pergunta)
- ✅ **Meta do COD (Warzone, MW4, BO7)**: `!Meta [jogo]` (top 5) e `!Arma <nome> [jogo]` (build + código p/ importar) via [MetaRadar](https://metaradar.gg/developers) (API gratuita, sem chave, cache de 1h por jogo)
- ✅ Limite de grupos configurável (opcional)
- ⚠️ Usa WhatsApp Web (não-oficial) — evite uso agressivo para não correr risco de banimento

## Comandos

| Comando | Quem usa | O que faz |
|---|---|---|
| `!Pesquisa <pergunta>` | Todos | A IA local pesquisa e responde no grupo |
| `!Resumo` | Todos | Resumão do dia em tom engraçado, com zoeira leve dos envolvidos (usa as últimas `RESUMO_MAX_MESSAGES` mensagens de hoje) |
| `!Meta [jogo]` | Todos | **Top 5 do momento** (tier, build e loadout code) — via MetaRadar; enviado em **cards separados** (🥇–5º), uma mensagem por arma. Jogos: `warzone` (padrão), `mw4`, `bo7` — ex.: `!Meta mw4` |
| `!Arma <nome> [jogo]` | Todos | **Build de uma arma** (ex.: `!Arma axion`, `!Arma kg7 mw4`); `!Arma` sem nome = top 5 (mesmos cards do `!Meta`) |
| `!Diff [jogo]` | Todos | **Buff/nerf do último patch** (quais armas subiram ⬆/desceram ⬇) — via MetaRadar; jogos: `warzone` (padrão), `mw4`, `bo7` — ex.: `!Diff mw4` |
| `!QuemDisse <texto>` | Todos | Busca no histórico de **hoje inteiro**: "quem foi que falou isso?" (**100% local, não consome cota**) |
| `!Top10` | Todos | Ranking do **dia inteiro**: quem mais falou, medalha de "kkk infinito", mais chamados (**100% local, não consome cota**) |
| `!Clima <cidade>` | Todos | Clima agora + hoje da cidade (ex.: `!Clima Curitiba`) — API pública Open-Meteo (**grátis, não consome cota**) |
| `!Mega` | Todos | Último resultado da Mega-Sena + quem vai pagar a rodada — API pública (**grátis, não consome cota**) |
| `!Dolar` | Todos | Cotação atual do dólar, euro e bitcoin em reais (aceita `!dólar`) — AwesomeAPI (**grátis, não consome cota**) |
| `!Zoa @pessoa` | Todos | Zoa individual do dia: as mensagens daquela pessoa hoje, resumidas com carinho (e maldade) — IA local (**consome cota**); aceita `@menção` ou só o nome (com/sem acento); `!Zoar` também funciona |
| `!10seg` | Todos | **Jogo**: quem responder primeiro em 10s **paga a rodada** 🍻 — sem IA (**não consome cota**) |
| `!Quiz [tema]` | Todos | **Jogo**: o bot lança uma pergunta (IA local); 1º a responder certo leva a coroa 🤴 — cota gasta **só na geração da pergunta** |
| `!Votação <tema>` | Todos | **Votação do grupo**: abre uma votação; o grupo vota com `!vote sim` / `!vote não` e o bot apura com veredito engraçado — sem IA (**não consome cota**) |
| `!Duelo @a @b` | Todos | **Duelo**: a IA julga quem venceu a discussão de hoje entre os 2 lutadores (mencione os dois), com veredito escrito e zoação do perdedor — IA local (**consome cota**) |
| `!Meme <tema>` | Todos | **Meme**: a IA local inventa a piada e o **ComfyUI + Flux no Windows (RTX 4090)** desenha a imagem (via Tailscale); o bot **queima a frase na imagem** (branco bold com contorno, estilo meme clássico) e manda só a foto no grupo — **consome cota**. Dá pra mandar **foto + comando** (ex.: `!Meme zoar o Dudu` com uma foto): a imagem vira meme (img2img), mantendo o rosto |
| `!Traduza <texto>` | Todos | Traduz para o português (se já estiver em pt, traduz para o inglês) — IA local |
| `!Melhora <texto>` | Todos | Reescreve o texto em modo profissional (estilo e-mail de trabalho) — IA local |
| `!Decisão [opções]` | Todos | A IA decide por você com justificativa duvidosa (ex.: `!Decisão café ou chá`) — IA local (aceita também `!decisao` sem acento) |
| `!Piada [tema]` | Todos | Uma piada fresquinha, com tema opcional — IA local |
| `!Horóscopo [signo]` | Todos | Horóscopo duvidoso do dia, com ou sem signo — IA local |
| `!Receita [ingrediente]` | Todos | Receita rápida e fácil, com ingrediente opcional — IA local |
| `!Drink [ingrediente]` | Todos | Drink fácil de fazer em casa, com ingrediente opcional — IA local |
| `!Comandos` | Todos | Ajuda: lista os comandos disponíveis (**livre, não consome cota**) |
| `!Grupos` | ⚠️ **Só o dono do bot** | Lista os grupos onde o bot está (nome, ID e nº de membros) — útil para preencher `ALLOWED_GROUPS` |

> `!Resumo`, `!Zoa`, `!Duelo`, `!Quiz` e `!Meme` também consomem 1 uso da cota diária de quem chamar (`!Comandos`, `!Clima`, `!Mega`, `!10seg` e `!Votação` não).
>
> 🎉 O bot também dá **boas-vindas quando alguém entra no grupo** e faz **choro falso quando alguém sai** (mensagens fixas, sem IA — desligue com `WELCOME_GOODBYE=false`).
>
> Durante os jogos (`!10seg`/`!Quiz`), mensagens comuns do grupo valem como resposta; comandos (`!...`) continuam funcionando normalmente. Na `!Votação`, o voto é `!vote sim` / `!vote não` (o host também pode votar; vale o último voto de cada um).
>
> `!Grupos` é **admin-only**: o dono do bot (o próprio número) sempre tem acesso; para adicionar outros admins, preencha `ADMIN_IDS` no `.env`.
>
> Quando a cota acaba, o bot responde com uma piada ("quer usar mais, faz o PIX" 😉) e, se `PIX_KEY` estiver preenchido, mostra a chave.
>
> Mensagem que começa com `!` + palavra (3+ letras) e não é nenhum comando acima → o bot responde uma dica amigável apontando `!Comandos` (evita o "cadê o bot?" do silêncio).
>
> 🎧 O bot **só responde** nos grupos de `ALLOWED_GROUPS` (e em conversas diretas, se `ALLOW_DIRECT=true`). Mensagens de outros grupos/DMs são descartadas na chegada — sem log, sem processamento.
>
> (Nota: no whatsapp-web.js, o Client entrega todas as mensagens num evento global e `Chat` não é EventEmitter — por isso o filtro é no handler, não por assinatura por chat.)

## Pré-requisitos

- Node.js 18+ (testado com Node 24)
- Ollama rodando no PC Windows (com o modelo baixado) — acessível via Tailscale
- ComfyUI + Flux rodando no PC Windows (para o `!Meme`) — acessível via Tailscale

## Setup (uma vez)

1. **Instalar dependências**
   ```bash
   npm install
   ```

2. **Criar o .env**
   ```bash
   cp .env.example .env
   ```

3. **Garantir que o Ollama está rodando no Windows**
    - No Windows: `ollama list` para ver os modelos (baixe com `ollama pull <modelo>` se preciso)
    - Confirme que o Ollama está acessível pelo IP do Tailscale do Windows
    - No .env do Mac, aponte `OLLAMA_BASE_URL` para `http://IP-TAILSCALE-WINDOWS:11434/v1`
   - Confirme com:
   ```bash
   npm run models
   ```
   Isso lista os ids de modelos disponíveis.

4. **Definir o modelo no .env**
   ```env
   OLLAMA_MODEL=<o-id-listado-acima>
   ```

5. **Rodar o bot**
   ```bash
   npm start
   ```

6. **Escanear o QR code**
   - Aparece no terminal
   - No celular: WhatsApp → **Aparelhos conectados** → **Conectar aparelho**
   - O login fica salvo em `.wwebjs_auth` — nas próximas vezes não precisa escanear

## Teste

1. Mande uma mensagem **direta** para o seu número (funciona se `ALLOW_DIRECT=true`):
   ```
   !Pesquisa quem foi Nikola Tesla?
   ```
2. Depois teste no grupo.

### Descobrir o ID do grupo (opcional)

Para restringir o bot a grupos específicos, use o próprio bot (como **dono**): mande `!Grupos` em qualquer grupo e ele responde com nome + ID + nº de membros. Copie os IDs e preencha `ALLOWED_GROUPS` no `.env`.

> `!Grupos` é admin-only: o bot só responde ao próprio número (ou aos IDs em `ADMIN_IDS`).

## Configuração (.env)

| Variável | Default | Descrição |
|---|---|---|
| `COMMAND` | `!Pesquisa` | Comando que ativa o bot |
| `LIST_GROUPS_COMMAND` | `!Grupos` | Comando **admin-only** que lista os grupos do bot |
| `HELP_COMMAND` | `!Comandos` | Ajuda pública (livre, não consome cota) |
| `ADMIN_IDS` | *(vazio)* | JIDs extras de admin (vazio = só o próprio número do bot) |
| `RESUMO_COMMAND` | `!Resumo` | Comando do resumão do dia (com zoeira) |
| `RESUMO_MAX_MESSAGES` | `150` | Quantas mensagens recentes o `!Resumo` analisa |
| `HISTORIA_MAX_MESSAGES` | `5000` | Janela do histórico para `!Top10` e `!QuemDisse` (5000 = máx. do WhatsApp; cobre o dia inteiro) |
| `META_COMMAND` | `!Meta` | Comando do top 5 do Warzone |
| `ARMA_COMMAND` | `!Arma` | Comando de build de uma arma (`!Arma` sem nome = top 5) |
| `DIFF_COMMAND` | `!Diff` | Comando do buff/nerf do último patch (`!Diff [jogo]`) |
| `QUEMDISSE_COMMAND` | `!QuemDisse` | Busca "quem disse X" no histórico de hoje (local, sem cota) |
| `TOP10_COMMAND` | `!Top10` | Ranking do dia (local, sem cota) |
| `TRADUZA_COMMAND` | `!Traduza` | Tradução pt↔en (IA local) |
| `MELHORA_COMMAND` | `!Melhora` | Reescrita profissional do texto (IA local) |
| `DECISAO_COMMAND` | `!Decisão` | A IA decide por você (IA local) |
| `PIADA_COMMAND` | `!Piada` | Piada curta (IA local) |
| `HOROSCOPO_COMMAND` | `!Horóscopo` | Horóscopo duvidoso (IA local) |
| `RECEITA_COMMAND` | `!Receita` | Receita rápida (IA local) |
| `DRINK_COMMAND` | `!Drink` | Drink fácil (IA local) |
| `CLIMA_COMMAND` | `!Clima` | Clima da cidade (Open-Meteo, grátis) |
| `MEGA_COMMAND` | `!Mega` | Último resultado da Mega-Sena (API pública) |
| `DOLAR_COMMAND` | `!Dolar` | Cotação do dólar, euro e bitcoin (AwesomeAPI, grátis) |
| `ZOA_COMMAND` | `!Zoa` | Zoa individual do dia (IA local, consome cota) |
| `SEG10_COMMAND` | `!10seg` | Jogo: 1º a responder paga a rodada |
| `SEG10_WINDOW_SEC` | `10` | Janela (s) do desafio `!10seg` |
| `QUIZ_COMMAND` | `!Quiz` | Jogo: IA pergunta, 1º a acertar ganha |
| `QUIZ_WINDOW_SEC` | `60` | Janela (s) do `!Quiz` |
| `VOTACAO_COMMAND` | `!Votação` | Votação do grupo (`!vote sim` / `!vote não`) — grátis, sem IA |
| `VOTACAO_WINDOW_SEC` | `300` | Janela (s) da `!Votação` |
| `DUELO_COMMAND` | `!Duelo` | Duelo: IA julga quem venceu a discussão entre 2 lutadores (consome cota) |
| `MEME_COMMAND` | `!Meme` | Meme: IA escreve a piada + ComfyUI (Windows) desenha a imagem (consome cota) |
