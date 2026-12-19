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
| `!Impostor` | Todos | **Jogo**: sorteia uma frase real dita hoje no grupo e quem adivinhar o autor primeiro ganha ponto (`!Impostor placar` mostra o ranking) — sem IA (**não consome cota**). Vale marcar a pessoa ou escrever o nome (inteiro ou uma parte, mesmo no meio da frase); chutar várias pessoas na mesma mensagem não vale |
| `!Duelo @a @b` | Todos | **Duelo**: a IA julga quem venceu a discussão de hoje entre os 2 lutadores (mencione os dois), com veredito escrito e zoação do perdedor — IA local (**consome cota**) |
| `!Meme [rapido] <tema>` | Todos | **Meme**: a IA local inventa a piada e o **ComfyUI** desenha a imagem (**Qwen Image 2.1** padrão; use `!Meme rapido <tema>` para **FLUX 3 Klein**); o bot **queima a frase na imagem** e manda no grupo — **consome cota**. Também aceita **foto + comando**: a foto é editada pelo **Qwen Image 2.1** (mantém o rosto; `rapido` usa o FLUX 3 Klein) |
| `!Figurinha [texto]` | Todos | **Sticker**: com foto anexada/respondida, converte direto em figurinha do WhatsApp com legenda opcional (**grátis, sem cota**); só com texto (`!Figurinha <tema>`), gera via IA + ComfyUI (**consome cota**). Aceita `!Sticker` |
| `!Musica [hq] [estilo] [tema/@pessoa]` | Todos | **Música (MP3)**: a IA escreve a letra (do tema ou do histórico de hoje da pessoa/grupo) e o ComfyUI gera o MP3 cantado (**ACE-Step 1.5 XL Turbo** padrão; use `!Musica hq ...` para **MiniMax Music 3**) — **consome cota**. Aceita `!Música`. Se o estilo não vier no começo ou no fim do pedido, a IA escolhe lendo o pedido inteiro (ex.: "faça um jingle…" → jingle; artistas de funk citados → funk) |
| `!Video [hq] [horizontal\|vertical] <cena>` | Todos | **Vídeo (MP4)**: a IA descreve a cena em inglês e o **ComfyUI (Wan 2.2 14B)** gera um vídeo MP4 de 5s (**modo rápido ~1 min** padrão; use `!Video hq ...` para **20 passos ~7 min**) — **consome cota**. Aceita `!Vídeo`.<br>📸 **Com foto** (anexada com o comando na legenda, ou respondendo a uma foto): o vídeo **começa na foto** e anima quem está nela — **Wan 2.2 I2V 14B** + Lightning quando instalado no ComfyUI (rápido ~1 min / `hq` ~6 min), senão **Wan 2.2 TI2V 5B** (rápido ~1 min / `hq` ~3 min); escolha com `VIDEO_PHOTO_MODEL`. O tamanho segue a proporção da foto. Se o pedido muda a foto (roupa, camisa de time, objetos, cenário), a IA separa a **edição** do **movimento**: o **Qwen Image 2.1** edita a foto primeiro (~10s, mantendo o rosto e a proporção) e depois o Wan anima a foto editada. Só a foto + `!Video` sem texto = "dá vida" à foto com movimento sutil |
| `!Traduza <texto>` | Todos | Traduz para o português (se já estiver em pt, traduz para o inglês) — IA local |
| `!Melhora <texto>` | Todos | Reescreve o texto em modo profissional (estilo e-mail de trabalho) — IA local |
| `!Decisão [opções]` | Todos | A IA decide por você com justificativa duvidosa (ex.: `!Decisão café ou chá`) — IA local (aceita também `!decisao` sem acento) |
| `!Piada [tema]` | Todos | Uma piada fresquinha, com tema opcional — IA local |
| `!Horóscopo [signo]` | Todos | Horóscopo duvidoso do dia, com ou sem signo — IA local |
| `!Receita [ingrediente]` | Todos | Receita rápida e fácil, com ingrediente opcional — IA local |
| `!Drink [ingrediente]` | Todos | Drink fácil de fazer em casa, com ingrediente opcional — IA local |
| `!Comandos` | Todos | Ajuda: lista os comandos disponíveis (**livre, não consome cota**) |
| `!Grupos` | ⚠️ **Só o dono do bot** | Lista os grupos onde o bot está (nome, ID e nº de membros) — útil para preencher `ALLOWED_GROUPS` |

> 🙅 `!Meme` e `!Video` **com foto** recusam pedidos de nudez, roupa íntima ou sexo (não gastam cota), com qualquer modelo de IA: a trava fica no código, antes e depois da IA (`src/commands/media.js`). Montagem que põe uma pessoa real em cena íntima é crime (Código Penal, art. 216-B). Roupa de praia (sunga, biquíni) passa.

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
   Versão sem censura do Qwen 3.8 27B (mesma qualidade e tamanho; responde palavrão e humor negro): no Windows, `ollama pull orcarouter/Qwen3.8-27B-Uncensored:q4_K_M` e depois crie uma cópia com a aceleração do modelo oficial (`draft_num_predict 4`; sem ela fica ~2× mais lento):
   ```
   FROM orcarouter/Qwen3.8-27B-Uncensored:q4_K_M
   PARAMETER draft_num_predict 4
   PARAMETER temperature 1
   PARAMETER top_k 20
   PARAMETER top_p 0.95
   PARAMETER min_p 0
   PARAMETER repeat_penalty 1
   PARAMETER presence_penalty 0
   ```
   (salve como `Modelfile` e rode `ollama create qwen3.8-27b-sem-censura -f Modelfile`; use `OLLAMA_MODEL=qwen3.8-27b-sem-censura`).

5. **Rodar o bot**
   ```bash
   npm run start:forever
   ```
   Mantém o bot no ar: se ele cair, religa sozinho em 5s, e o Mac não dorme enquanto ele roda. `Ctrl+C` encerra de vez.
   Para rodar uma vez só (sem religar), use `npm start`.

6. **Escanear o QR code**
   - Aparece no terminal
   - No celular: WhatsApp → **Aparelhos conectados** → **Conectar aparelho**
   - O login fica salvo em `.wwebjs_auth` — nas próximas vezes não precisa escanear

## Teste

1. Mande uma mensagem **direta** para o seu número (só funciona com `ALLOW_DIRECT=true`; volte para `false` depois, senão qualquer um que tenha o número usa o bot no privado):
   ```
   !Pesquisa quem foi Nikola Tesla?
   ```
2. Depois teste no grupo.

### Descobrir o ID do grupo (opcional)

Para restringir o bot a grupos específicos, use o próprio bot (como **dono**): mande `!Grupos` em qualquer grupo e ele manda **no seu privado** (conversa com você mesmo) o nome + ID + nº de membros de cada grupo — nunca dentro do grupo. Copie os IDs e preencha `ALLOWED_GROUPS` no `.env`.

> `!Grupos` é admin-only: o bot só responde ao próprio número (ou aos IDs em `ADMIN_IDS`).

## Configuração (.env)

Ao iniciar, o bot confere o `.env` e avisa no terminal o que estiver errado. Por exemplo: um comando com nome errado no `GROUP_COMMANDS` (que ficaria bloqueado sem aviso), um grupo que não termina em `@g.us`, dois comandos com o mesmo nome ou texto no lugar de número. Uma URL inválida no `OLLAMA_BASE_URL` ou no `COMFYUI_BASE_URL` impede o bot de subir, com a explicação.

| Variável | Default | Descrição |
|---|---|---|
| `COMMAND` | `!Pesquisa` | Comando que ativa o bot |
| `LIST_GROUPS_COMMAND` | `!Grupos` | Comando **admin-only** que lista os grupos do bot |
| `HELP_COMMAND` | `!Comandos` | Ajuda pública (livre, não consome cota) |
| `ADMIN_IDS` | *(vazio)* | Admins extras, separados por vírgula: número (`5511999999999`), `...@c.us` ou `...@lid` (vazio = só o próprio número do bot). Funciona também nos grupos em que o WhatsApp mostra as pessoas por @lid |
| `RESUMO_COMMAND` | `!Resumo` | Comando do resumão do dia (com zoeira) |
| `RESUMO_MAX_MESSAGES` | `150` | Quantas mensagens recentes o `!Resumo` analisa |
| `HISTORIA_MAX_MESSAGES` | `5000` | Teto de mensagens buscadas no WhatsApp para completar o dia de `!Top10`, `!QuemDisse` e `!Resumo`. O bot grava o dia num arquivo e só busca no WhatsApp na 1ª leitura de cada grupo (ou depois de reconectar), aos poucos, parando ao chegar em ontem |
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
| `IMPOSTOR_COMMAND` | `!Impostor` | Jogo de adivinhar quem disse uma frase de hoje (grátis) |
| `IMPOSTOR_WINDOW_SEC` | `45` | Janela (s) do `!Impostor` |
| `DUELO_COMMAND` | `!Duelo` | Duelo: IA julga quem venceu a discussão entre 2 lutadores (consome cota) |
| `MEME_COMMAND` | `!Meme` | Meme: IA escreve a piada + ComfyUI (Windows) desenha a imagem (consome cota) |
| `FIGURINHA_COMMAND` | `!Figurinha` | Converte foto em figurinha (grátis) ou gera via IA+ComfyUI (consome cota) |
| `MUSICA_COMMAND` | `!Musica` | Cria letra (IA) + MP3 cantado no ComfyUI (consome cota) |
| `VIDEO_COMMAND` | `!Video` | Cria cena (IA) + vídeo MP4 via Wan 2.2 14B no ComfyUI (consome cota) |
| `IMAGE_MODEL` | `qwen21` | Modelo padrão de imagem t2i (`qwen21` \| `flux3` \| `flux1` \| `z-image`) |
| `MUSIC_MODEL` | `acestep-xl` | Modelo padrão de música (`acestep-xl` \| `minimax` \| `acestep-aio`) |
| `VIDEO_FAST_MODE` | `true` | Modo padrão do `!Video` (`true` = Lightning 4 passos ~1m; `false` = 20 passos ~7m) |
| `VIDEO_PHOTO_MODEL` | `auto` | Modelo do `!Video` com foto: `auto` = Wan 2.2 I2V 14B se instalado no ComfyUI, senão TI2V 5B; `14b` \| `5b` força |
| `OLLAMA_KEEP_ALIVE` | `5m` | Tempo máximo que o Ollama mantém o modelo na VRAM (teto: `5m`) |
| `OLLAMA_WARMUP_AFTER_MEDIA` | `true` | Depois de imagem/vídeo/música, com a fila vazia, já recarrega a IA de texto (o próximo pedido responde na hora em vez de esperar ~10s) |
| `MAX_PENDING_PER_PERSON` | `1` | Pedidos de IA na fila ao mesmo tempo por pessoa (admin sem limite) |
| `CHROME_PATH` | *(vazio)* | Navegador do WhatsApp Web. Vazio = Chrome for Testing do Puppeteer (recomendado). Trocar pode exigir escanear o QR de novo |

> 🩺 **Auto-recuperação:** se a aba do WhatsApp Web morrer (log `Frame principal ... desconectado` / `detached Frame`), o bot reinicia o cliente sozinho com a sessão salva (sem QR) e reenvia a mídia que estava saindo. Só encerra se não conseguir reconectar após 3 tentativas.

## Estrutura do código

```
index.js                 horário nos logs, erros soltos não derrubam o bot, chama createBot()
src/bot.js               cliente do WhatsApp (QR, reconexão, boas-vindas) e o filtro de cada mensagem
src/commands/            os comandos, um arquivo por assunto
  index.js               ORDER: a ordem em que os comandos são testados + resposta a comando desconhecido
  text.js                !Pesquisa, !Resumo, !Zoa, !Duelo, !Traduza, !Piada e cia.
  media.js               !Meme, !Figurinha/!Sticker, !Musica, !Video
  games.js               !10seg, !Quiz, !Votação/!vote, !Impostor e as respostas dentro de um jogo
  info.js                !Comandos, !Grupos, !Clima, !Mega, !Dolar
  warzone.js, ranking.js !Meta/!Arma/!Diff e !Top10/!QuemDisse
src/core/                o que os comandos compartilham
  whatsapp.js            envio seguro, menções, admins; quota.js (cota); queue.js (fila da GPU)
  permissions.js         GROUP_COMMANDS; media.js (fotos e arquivos temporários); history.js (mensagens do dia)
  configCheck.js         conferência do .env ao iniciar; housekeeping.js (limpezas)
src/*.js                 integrações: ai (Ollama), comfyuiClient, memeComfyui, video, musica, warzone...
```

**Criar um comando:** escreva a entrada `{ name, match, run }` no arquivo do assunto em `src/commands/`, acrescente o `name` em `ORDER` (`src/commands/index.js`) e, se ele puder ser bloqueado por grupo, a chave em `GROUP_COMMAND_DEFS` (`src/core/permissions.js`). Dentro do `run`, `refuseBlocked(ctx, chave, comando)` cuida do "não liberado neste grupo" e `refuseNoQuota(msg, userName)` da cota.
