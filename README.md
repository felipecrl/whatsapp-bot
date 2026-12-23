# WhatsApp Pesquisa Bot 🤖📱

Bot de WhatsApp (e, se você quiser, também de [Telegram](#telegram-opcional)) que funciona como **Agente de IA**: qualquer pessoa no grupo digita

```
!Pesquisa <sua pergunta>
```

e o bot consulta a **IA local** (servidor Ubuntu com llama-swap) e responde no grupo, mencionando quem perguntou.

- ✅ Cada pessoa tem **10 consultas por dia** (meia-noite em São Paulo; configurável via `MAX_PER_DAY`)
- ✅ Respostas processadas **em fila** (uma por vez, na ordem da pergunta)
- ✅ **Meta do COD (Warzone, MW4, BO7)**: `!Meta [jogo]` (top 5) e `!Arma <nome> [jogo]` (build + código p/ importar) via [MetaRadar](https://metaradar.gg/developers) (API gratuita, sem chave, cache de 1h por jogo)
- ✅ Limite de grupos configurável (opcional)
- ✅ Os mesmos comandos no **WhatsApp e no Telegram** ao mesmo tempo, com uma fila só para a GPU
- ⚠️ Usa WhatsApp Web (não-oficial) — evite uso agressivo para não correr risco de banimento

## Comandos

| Comando | Quem usa | O que faz |
|---|---|---|
| `!Pesquisa <pergunta>` | Todos | A IA local responde no grupo. Com serviços ligados na aba [Conectores](#painel), ela consulta antes: primeiro o serviço que serve para a pergunta (tempo, voos, hotéis...), depois a busca na internet, e a resposta diz de onde veio. Com um modelo pago, a busca é a do próprio serviço. Sem nada disso, ou se não trouxerem a resposta, usa a memória: consulta a si mesma 3 vezes, em separado, e só afirma os fatos em que as três concordam; no resto, diz que não tem certeza |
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
| `!Quiz [tema]` | Todos | **Jogo**: o bot lança uma pergunta (IA local, que confere a própria pergunta sem ver a resposta e troca as que não batem); 1º a responder certo leva a coroa 🤴 — cota gasta **só na geração da pergunta** |
| `!Votação <tema>` | Todos | **Votação do grupo**: abre uma votação; o grupo vota com `!vote sim` / `!vote não` e o bot apura com veredito engraçado — sem IA (**não consome cota**) |
| `!Impostor` | Todos | **Jogo**: sorteia uma frase real dita hoje no grupo e quem adivinhar o autor primeiro ganha ponto (`!Impostor placar` mostra o ranking) — sem IA (**não consome cota**). Vale marcar a pessoa ou escrever o nome (inteiro ou uma parte, mesmo no meio da frase); chutar várias pessoas na mesma mensagem não vale |
| `!Duelo @a @b` | Todos | **Duelo**: a IA julga quem venceu a discussão de hoje entre os 2 lutadores (mencione os dois), com veredito escrito e zoação do perdedor — IA local (**consome cota**) |
| `!Meme [rapido] <tema>` | Todos | **Meme**: a IA local inventa a piada e o **ComfyUI** desenha a imagem (**Qwen Image 2.1** padrão; use `!Meme rapido <tema>` para **FLUX 3 Klein**); o bot **queima a frase na imagem** e manda no grupo — **consome cota**. Também aceita **foto + comando**: a foto é editada pelo **Qwen Image 2.1** (mantém o rosto; `rapido` usa o FLUX 3 Klein) |
| `!Figurinha [texto]` | Todos | **Sticker**: com foto anexada/respondida, converte direto em figurinha do WhatsApp com legenda opcional (**grátis, sem cota**); só com texto (`!Figurinha <tema>`), gera via IA + ComfyUI (**consome cota**). Aceita `!Sticker` |
| `!Musica [hq] [estilo] [tema/@pessoa]` | Todos | **Música (MP3)**: a IA escreve a letra (do tema ou do histórico de hoje da pessoa/grupo) e o ComfyUI gera o MP3 cantado (**ACE-Step 1.5 XL Turbo** padrão; use `!Musica hq ...` para **MiniMax Music 3**) — **consome cota**. Aceita `!Música`. Se o estilo não vier no começo ou no fim do pedido, a IA escolhe lendo o pedido inteiro (ex.: "faça um jingle…" → jingle; artistas de funk citados → funk) |
| `!Video [10s] [hq] [horizontal\|vertical] <cena>` | Todos | **Vídeo (MP4)**: a IA descreve a cena em inglês e o **ComfyUI (Wan 2.2 14B)** gera um vídeo MP4 de 5s (**modo rápido ~1 min** padrão; use `!Video hq ...` para **20 passos ~7 min**) — **consome cota**. Aceita `!Vídeo`.<br>⏱️ **`!Video 10s ...`** faz um vídeo de 10s, e `VIDEO_DURATION_SEC` muda a duração padrão (até 8s). O Wan 2.2 foi treinado com clipes de 5s, então acima disso o bot gera **dois trechos emendados** (o segundo continua os últimos quadros do primeiro) e a IA escreve o que acontece em cada um: leva o dobro do tempo e precisa do **Wan 2.2 I2V 14B**; sem ele, sai com 5s.<br>📸 **Com foto** (anexada com o comando na legenda, ou respondendo a uma foto): o vídeo **começa na foto** e anima quem está nela — **Wan 2.2 I2V 14B** + Lightning quando instalado no ComfyUI (rápido ~1 min / `hq` ~6 min), senão **Wan 2.2 TI2V 5B** (rápido ~1 min / `hq` ~3 min); escolha com `VIDEO_PHOTO_MODEL`. O tamanho segue a proporção da foto. Se o pedido muda a foto (roupa, camisa de time, objetos, cenário), a IA separa a **edição** do **movimento**: o **Qwen Image 2.1** edita a foto primeiro (~10s, mantendo o rosto e a proporção) e depois o Wan anima a foto editada. Só a foto + `!Video` sem texto = "dá vida" à foto com movimento sutil |
| `!Traduza <texto>` | Todos | Traduz para o português (se já estiver em pt, traduz para o inglês) — IA local |
| `!Melhora <texto>` | Todos | Reescreve o texto em modo profissional (estilo e-mail de trabalho) — IA local |
| `!Decisão [opções]` | Todos | A IA decide por você com justificativa duvidosa (ex.: `!Decisão café ou chá`) — IA local (aceita também `!decisao` sem acento) |
| `!Piada [tema]` | Todos | Uma piada fresquinha — IA local. Sem tema, o bot sorteia um assunto |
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

- Node.js 20+ (testado com Node 24)
- Servidor de IA Ubuntu acessível via Tailscale: llama-swap na porta 8080 (com chave) e ComfyUI na 8188, ligando sozinhos como serviços

## Setup (uma vez)

1. **Instalar dependências**
   ```bash
   npm install
   ```

2. **Criar o .env**
   ```bash
   cp .env.example .env
   ```

3. **Apontar o bot para o servidor de IA**

   O servidor Ubuntu roda a IA de texto (llama-swap) e o ComfyUI. Nos exemplos, ele se chama `meu-servidor` no Tailscale: troque pelo nome do seu. No `.env`:
   ```env
   AI_BASE_URL=http://meu-servidor:8080/v1
   AI_API_KEY=<chave do llama-swap>
   AI_MODEL=qwen3.8-27b-uncensored
   COMFYUI_BASE_URL=http://meu-servidor:8188
   ```
   - A chave fica no servidor: `ssh usuario@meu-servidor cat .config/llama-swap/chave.txt`. Sem ela, todo pedido de IA volta com erro 401.
   - Modelos de texto: `qwen3.8-27b`, `qwen3.8-27b-uncensored` (responde palavrão e humor negro) e `qwen3.8-flash-next`.
   - Use o nome do servidor, não o IP: o `qwen3.8-flash-next` (PolyStrata) só aceita os nomes liberados em `STRATA_ALLOWED_HOSTS` e responde 403 "Host is not allowed" a qualquer outro.
   - Confira o servidor e os modelos com:
   ```bash
   npm run models
   ```
   Ao conectar, o bot também escreve no terminal se a IA de texto e o ComfyUI estão no ar.

   O raciocínio do modelo é desligado com `chat_template_kwargs: {"enable_thinking": false}`. Antes de gerar imagem, vídeo ou música, o bot tira a IA de texto da GPU (`POST /api/models/unload` no llama-swap) e a recarrega quando a fila esvazia. Parado, o llama-swap tira o modelo da GPU sozinho depois de 5 min (`ttl: 300`).

4. **Rodar o bot**
   ```bash
   npm run start:forever
   ```
   Mantém o bot no ar: se ele cair, religa sozinho em 5s, e o Mac não dorme enquanto ele roda. `Ctrl+C` encerra de vez. É também o que libera o botão **Reiniciar o bot** do [painel](#painel).
   Para rodar uma vez só (sem religar), use `npm start`.

5. **Escanear o QR code**
   - Aparece no terminal e na aba **Agora** do [painel](#painel) (o painel troca o código sozinho quando o WhatsApp gera outro)
   - No celular: WhatsApp → **Aparelhos conectados** → **Conectar aparelho**
   - O login fica salvo em `.wwebjs_auth` — nas próximas vezes não precisa escanear

## Telegram (opcional)

O bot atende o WhatsApp e o Telegram ao mesmo tempo, no mesmo processo. Sem `TELEGRAM_BOT_TOKEN`, o Telegram fica desligado.

1. **Criar o bot:** no Telegram, fale com o [@BotFather](https://t.me/BotFather), mande `/newbot` e siga os passos. Ele devolve um token: é a senha do bot, não mande para ninguém.
2. **Deixar o bot ler o grupo:** ainda no @BotFather, `/setprivacy` → escolha o bot → **Disable**. Sem isso o Telegram não entrega ao bot os `!comandos` nem as conversas do grupo (de que o `!Resumo`, o `!Zoa` e os jogos precisam). Se o bot já estava num grupo, tire e ponha de novo. Outro jeito é deixar o bot como admin do grupo.
3. **Pôr o token no `.env`** e reiniciar o bot:
   ```env
   TELEGRAM_BOT_TOKEN=<token do BotFather>
   ```
   O terminal mostra `✅ Telegram conectado: @seu_bot`.
4. **Pôr o bot no grupo e liberar:** o grupo aparece na aba **Grupos** do [painel](#painel), com o selo do Telegram. Se o bot só responde nos grupos marcados, o novo começa em **Desligados**: abra essa parte e ligue.
5. **Virar admin (opcional):** mande `/start` no privado do bot. Ele responde com o seu ID (ex.: `123456789@tg`): ponha na aba **Cotas e admins** do painel ou em `ADMIN_IDS`. No Telegram o bot não tem um "próprio número", então sem isso ninguém é admin lá. É também o que faz os [avisos](#painel) de queda chegarem no seu privado.

Qualquer pessoa acha um bot do Telegram pelo @usuário. Mantenha `ALLOWED_GROUPS` preenchido e `ALLOW_DIRECT=false`; com `/setjoingroups` → **Disable**, no @BotFather, ninguém mais o põe em grupos novos.

**O que muda no Telegram:**

- Os comandos também valem com barra e sem acento: `/votacao` é o mesmo que `!Votação`.
- Os IDs terminam em `@tg`: `123456789@tg` (pessoa) e `-1001234567890@tg` (grupo). Eles entram em `ALLOWED_GROUPS`, `GROUP_COMMANDS` e `ADMIN_IDS` junto com os do WhatsApp.
- A cota é por conta: a mesma pessoa tem uma no WhatsApp e outra no Telegram.
- O bot não busca mensagens antigas. `!Resumo`, `!Top10` e `!QuemDisse` usam o que ele viu desde que entrou no grupo. O que chegou com ele desligado entra no histórico (o Telegram guarda até 24 h), mas comando com mais de 5 min não é respondido.
- `@usuario` só vira pessoa se ela já falou num grupo com o bot; quem não tem @usuário é marcado pelo nome.
- Limites do Telegram: fotos e vídeos recebidos até 20 MB, arquivos enviados até 50 MB e cerca de 20 mensagens por minuto em cada grupo (o bot espera e reenvia).
- Se o WhatsApp cair de vez, o Telegram continua no ar e o bot tenta reconectar o WhatsApp a cada 5 min.

## Teste

1. Mande uma mensagem **direta** para o seu número (só funciona com `ALLOW_DIRECT=true`; volte para `false` depois, senão qualquer um que tenha o número usa o bot no privado):
   ```
   !Pesquisa quem foi Nikola Tesla?
   ```
2. Depois teste no grupo.

### Descobrir o ID do grupo (opcional)

O jeito mais fácil é a aba **Grupos** do [painel](#painel): ela lista os grupos pelo nome e você marca onde o bot responde.

Pelo WhatsApp: mande `!Grupos` (como **dono**) em qualquer grupo e o bot manda **no seu privado** (conversa com você mesmo) o nome + ID + nº de membros de cada grupo — nunca dentro do grupo. Copie os IDs e preencha `ALLOWED_GROUPS` no `.env`.

> `!Grupos` é admin-only: o bot só responde ao próprio número (ou aos IDs em `ADMIN_IDS`).

## Painel

Com o bot ligado, abra **http://localhost:3210** no navegador do Mac. As abas ficam no menu lateral (no celular, no botão ☰), e o tema segue o sistema ou fica claro ou escuro pelo botão no pé do menu. O painel mostra:

- **Agora:** o que o bot está fazendo, os números do dia, a GPU e a RAM do servidor (ícones que se enchem conforme o uso, a VRAM dividida entre a IA de texto e o ComfyUI e um gráfico dos últimos 30 min), o SSD do servidor (se `SERVIDOR_SSH` estiver preenchido: espaço, leitura e gravação ao vivo, swap, temperatura e a leitura dos últimos 30 min, que sobe quando um modelo não cabe na VRAM e na RAM), o trabalho da GPU pela mesma conexão (uso, temperatura, energia e ventoinha, com o uso também no gráfico), qual modelo está na GPU (e quando sai dela), a fila de pedidos com a etapa de cada um (ex.: "ComfyUI: gerando") e os pedidos por hora e por comando. Quando o WhatsApp pede login, o QR code aparece aqui. Os controles:
  - **Reconectar** o WhatsApp (com a sessão salva, sem QR) e **Reiniciar o bot** (só com `npm run start:forever`, que religa o processo);
  - **Tirar da GPU** a IA de texto e **Liberar a VRAM** do ComfyUI;
  - na fila, **Cancelar** um pedido que espera e **Interromper** a geração no ComfyUI. Quem pediu recebe o aviso e a cota não é gasta.
- **Histórico:** os últimos 300 pedidos (quem pediu, onde, quanto esperou na fila, quanto usou a GPU, a velocidade da IA e se deu certo). Clique num pedido para ver a linha do tempo (quanto esperou na fila e quanto ficou na GPU) e as linhas de log dele. Fica guardado em `data/painel-historico.json`.
- **Estatísticas:** 7, 30 ou 90 dias de uso: pedidos por dia (concluídos, falhas e recusas), cada comando (taxa de acerto, tempo médio, GPU gasta), horários de pico, quem mais usa e os grupos mais ativos. Fica em `data/painel-estatisticas.json` (um resumo por dia, até 120 dias).
- **Galeria:** os memes, figurinhas, músicas e vídeos que o bot mandou, com filtro e busca. Abre cada um com quem pediu, onde e o pedido, baixa ou apaga. Guarda 7 dias (`GALERIA_DIAS`, muda na própria aba) em `data/galeria/`, até 400 itens e 3 GB.
- **Logs:** o terminal do bot ao vivo, com filtro de avisos e erros e o modo **detalhado** (`VERBOSE`), que mostra cada mensagem que chega.
- **Grupos:** onde o bot responde, com filtro por WhatsApp e Telegram. Clique num grupo para escolher os comandos dele, por categoria, e copiar a escolha para outros grupos. Também conversas diretas e boas-vindas.
- **Comandos:** todos os comandos por categoria, com as opções que cada um aceita (`10s`, `hq`, `horizontal`…) e uma busca que também procura nas opções. Clique num comando para ver como usar, os exemplos, se gasta cota e em quantos grupos ele está liberado, e para mudar o nome dele (ex.: trocar `!Piada` por `!Piadinha`), que vale na hora nos grupos e no `!Comandos`. No fim da aba, quantas mensagens o `!Resumo` lê e o `!Top10`/`!QuemDisse` buscam. O painel recusa nome repetido ou igual a um atalho fixo (`!vote`, `!sticker`…).
- **Cotas e admins:** a cota diária, os pedidos na fila por pessoa, a chave PIX (com a prévia da mensagem de cota esgotada), quanto cada pessoa usou hoje (com "zerar a cota de hoje") e os admins.
- **Jogos:** os jogos rolando agora em cada grupo (tempo que falta, votos, a resposta do quiz), com **Encerrar** (o bot manda o resultado no grupo, como no fim do tempo), e quanto tempo cada jogo dura.
- **Modelos:** uma linha por tarefa (texto, imagem, música, vídeo e vídeo com foto) com o modelo em uso e se o de texto está na GPU. Clique numa tarefa para trocar o modelo: o de texto vem da lista do servidor de IA e dos serviços pagos que você conectar ([como funciona](#usar-modelos-pagos-claude-gpt-gemini-e-outros)); com mais de 8, ela ganha busca, e os do servidor ficam separados por família (qwen, llama, gemma…). Na mesma gaveta ficam os ajustes da tarefa: formato do `!Meme`, duração da música, formato e duração do vídeo. Abaixo, os da IA de texto: temperatura, raciocínio, teto de tokens, tempo máximo esperando a IA e recarga depois de mídia. Ao trocar o modelo de texto com a fila vazia, o bot já o carrega na GPU.
- **Avisos:** o painel confere a cada 20 s o servidor de IA, o ComfyUI, o WhatsApp, o Telegram (se ligado) e a fila da GPU (um pedido preso por mais de 20 min). Quando algo cai, e quando volta, avisa no WhatsApp (no chat do próprio bot ou no privado dos admins: `ALERT_WHATSAPP`), no privado dos admins do Telegram (`ALERT_TELEGRAM`), na central de notificações do Mac (`ALERT_MAC`), no navegador (se você ligar) e numa faixa vermelha no topo de todas as abas. Tem um botão de aviso de teste e as últimas 50 ocorrências, em `data/painel-avisos.json`.
- **Prompts:** a **Persona do bot** e a tarefa de cada comando de IA. A persona é o jeito do bot falar, escrita uma vez só: ela entra antes do prompt dos comandos que conversam com o grupo (!Pesquisa, !Resumo, !Zoa, !Duelo, !Decisão, !Piada, !Horóscopo, !Receita, !Drink, !Meme e !Figurinha), e o prompt de cada um diz só o que fazer e em que formato. Os técnicos (!Traduza, !Melhora, !Quiz, !Musica e !Video) não usam a persona. O **Testar** manda o texto, mesmo sem salvar, com uma mensagem de exemplo, para o modelo que você escolher, local ou da internet; o teste não gasta a cota de ninguém (com um modelo local, ele entra na fila da GPU). Nos prompts cuja resposta o bot lê em JSON (!Quiz, !Meme, !Musica, !Video com foto), o painel não deixa salvar sem os campos que o comando lê, e o teste avisa se a resposta veio fora do formato. As regras de segurança contra prompt injection entram sempre e não aparecem ali.
- **Conectores:** os serviços da internet que o bot usa. Em cima, os de **inteligência artificial** (Anthropic, OpenAI, Gemini e os que você adicionar): cole a chave aqui e escolha o modelo na aba Modelos ([como funciona](#usar-modelos-pagos-claude-gpt-gemini-e-outros)). Embaixo, os de **consulta**, que ajudam o bot a responder melhor. O [Firecrawl](https://www.firecrawl.dev), a busca do `!Pesquisa`, já vem na lista; os outros entram no botão **Adicionar serviço** ([como funciona](#adicionar-um-serviço-mcp)). Cada um tem liga/desliga, a chave de acesso, os grupos em que vale, o consumo do mês e um teste que mostra o que a busca achou. **Todos começam desligados**, e antes de ligar o painel mostra o que sai do bot: no Firecrawl, só o texto da pergunta, sem o nome de quem perguntou, sem o grupo e sem menções ou telefones. A chave fica em `data/conectores.json` (ou no `.env`, em `FIRECRAWL_API_KEY`) e o painel nunca a mostra de volta. Se um serviço falhar ou os créditos acabarem, o bot procura a resposta de outro jeito e o motivo aparece nesta aba.

O que você muda no painel vale na hora, sem reiniciar o bot, e fica em `data/painel.json` (opções) e `data/painel-prompts.json` (prompts), por cima do `.env` e do padrão do código. Cada opção e cada prompt mostram de onde vem o valor; "voltar ao .env" ou "restaurar o padrão" apagam o valor do painel. Na partida, o terminal avisa o que está vindo do painel.

**Acesso:** por padrão o painel só abre no próprio Mac. Para abrir pelo celular via Tailscale, ponha no `.env` `PAINEL_HOST=0.0.0.0` e uma senha em `PAINEL_SENHA` (sem senha, o painel não abre fora do Mac) e acesse `http://<nome-do-mac>:3210`. `PAINEL_PORT=0` desliga o painel.

## Configuração (.env)

Grupos, comandos por grupo, nomes dos comandos (`*_COMMAND`), admins, cota, chave PIX, conversas diretas, boas-vindas, duração dos jogos (`*_WINDOW_SEC`), `RESUMO_MAX_MESSAGES`, `HISTORIA_MAX_MESSAGES`, `VERBOSE`, avisos (`ALERT_WHATSAPP`, `ALERT_TELEGRAM`, `ALERT_MAC`), `GALERIA_DIAS`, modelos (`AI_MODEL`, `AI_CLOUD_MODEL`, `AI_CLOUD_LIMIT_USD`, `AI_CLOUD_GROUP_MESSAGES`, `AI_CLOUD_SEARCH`, `IMAGE_CLOUD_MODEL`, `MUSIC_CLOUD_MODEL`, `VIDEO_CLOUD_MODEL`, `VIDEO_PHOTO_CLOUD_MODEL`, `AI_CLOUD_PHOTOS`, `AI_TEMPERATURE`, `AI_REASONING`, `AI_MAX_TOKENS`, `AI_TIMEOUT_MS`, `AI_WARMUP_AFTER_MEDIA`, `IMAGE_MODEL`, `IMAGE_ASPECT_RATIO`, `MUSIC_MODEL`, `MUSICA_DURATION_SEC`, `VIDEO_FAST_MODE`, `VIDEO_FORMAT`, `VIDEO_DURATION_SEC`, `VIDEO_PHOTO_MODEL`) e prompts (`SYSTEM_PROMPT`, `SYSTEM_PROMPT_RESUMO` e os dos outros comandos) também mudam pelo [painel](#painel), sem reiniciar.

Ao iniciar, o bot confere o `.env` e avisa no terminal o que estiver errado. Por exemplo: um comando com nome errado no `GROUP_COMMANDS` (que ficaria bloqueado sem aviso), um grupo que não termina em `@g.us`, dois comandos com o mesmo nome ou texto no lugar de número. Uma URL inválida no `AI_BASE_URL` ou `COMFYUI_BASE_URL` impede o bot de subir, com a explicação. Também avisa se faltar a `AI_API_KEY` do llama-swap.

| Variável | Default | Descrição |
|---|---|---|
| `COMMAND` | `!Pesquisa` | Comando que ativa o bot |
| `LIST_GROUPS_COMMAND` | `!Grupos` | Comando **admin-only** que lista os grupos do bot |
| `HELP_COMMAND` | `!Comandos` | Ajuda pública (livre, não consome cota) |
| `ADMIN_IDS` | *(vazio)* | Admins extras, separados por vírgula: número (`5511999999999`), `...@c.us`, `...@lid` ou, no Telegram, `123456789@tg` (vazio = só o próprio número do bot). Funciona também nos grupos em que o WhatsApp mostra as pessoas por @lid |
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
| `MEME_COMMAND` | `!Meme` | Meme: IA escreve a piada + ComfyUI desenha a imagem (consome cota) |
| `FIGURINHA_COMMAND` | `!Figurinha` | Converte foto em figurinha (grátis) ou gera via IA+ComfyUI (consome cota) |
| `MUSICA_COMMAND` | `!Musica` | Cria letra (IA) + MP3 cantado no ComfyUI (consome cota) |
| `VIDEO_COMMAND` | `!Video` | Cria cena (IA) + vídeo MP4 via Wan 2.2 14B no ComfyUI (consome cota) |
| `IMAGE_MODEL` | `qwen21` | Modelo padrão de imagem t2i (`qwen21` \| `flux3` \| `flux1` \| `z-image`) |
| `MUSIC_MODEL` | `acestep-xl` | Modelo padrão de música (`acestep-xl` \| `minimax` \| `acestep-aio`) |
| `MUSICA_DURATION_SEC` | vazio | Duração do `!Musica`, de 15 a 180 s; a letra acompanha. Vazio = automática, pelo ritmo e pela letra. No MiniMax é o máximo: ele para quando a letra acaba. O jingle tem sempre ~22 s |
| `IMAGE_ASPECT_RATIO` | `1:1 (Square)` | Formato do `!Meme` sem foto: `3:4 (Portrait Standard)`, `4:3 (Standard)`, `16:9 (Widescreen)`... (os do ResolutionSelector do ComfyUI). A figurinha é sempre quadrada |
| `VIDEO_FORMAT` | `quadrado` | Formato do `!Video` sem foto: `quadrado` \| `vertical` \| `horizontal`. Vazio com `VIDEO_WIDTH`/`VIDEO_HEIGHT` definidos = esse tamanho |
| `VIDEO_DURATION_SEC` | `5` | Duração do `!Video`, de 1 a 8 s. Acima de 5, são dois trechos emendados e leva o dobro do tempo |
| `VIDEO_FAST_MODE` | `true` | Modo padrão do `!Video` (`true` = Lightning 4 passos ~1m; `false` = 20 passos ~7m) |
| `VIDEO_PHOTO_MODEL` | `auto` | Modelo do `!Video` com foto: `auto` = Wan 2.2 I2V 14B se instalado no ComfyUI, senão TI2V 5B; `14b` \| `5b` força |
| `AI_BASE_URL` | `http://localhost:8080/v1` | IA de texto (llama-swap no Ubuntu: `http://meu-servidor:8080/v1`) |
| `AI_API_KEY` | *(vazio)* | Chave do llama-swap (`~/.config/llama-swap/chave.txt` no servidor) |
| `AI_MODEL` | *(vazio)* | Modelo de texto (`qwen3.8-27b` \| `qwen3.8-27b-uncensored` \| `qwen3.8-flash-next`) |
| `AI_REASONING` | `true` | `false` = a IA de texto responde sem raciocinar antes (mais rápido). A cena do `!Video` sempre raciocina; a letra do `!Musica`, só quando a rima não sai nos rascunhos rápidos, no jingle e nos modelos pagos |
| `AI_MAX_TOKENS` / `AI_TEMPERATURE` / `AI_TIMEOUT_MS` | `512` / `0.7` / `180000` | Teto de tokens, temperatura e prazo de cada resposta |
| `AI_CLOUD_MODEL` | *(vazio)* | [Modelo pago](#usar-modelos-pagos-claude-gpt-gemini-e-outros) que responde os comandos de texto, como `serviço/modelo` (ex.: `anthropic/claude-opus-5-5`). Vazio = IA local. Com ele, o `AI_MODEL` vira a reserva |
| `AI_CLOUD_LIMIT_USD` | `20` | Limite de gasto por mês com modelos pagos, em dólares (estimativa do bot). No limite, a IA local responde |
| `AI_CLOUD_GROUP_MESSAGES` | `true` | O `!Resumo`, o `!Zoa`, o `!Duelo` e o `!Musica` sem tema mandam a conversa do grupo para o serviço pago. `false` = eles ficam na IA local |
| `AI_CLOUD_SEARCH` | `true` | O modelo pago usa a [busca na internet](#usar-modelos-pagos-claude-gpt-gemini-e-outros) do próprio serviço (cerca de US$ 0,01 por busca). `false` = responde sem buscar |
| `IMAGE_CLOUD_MODEL` | *(vazio)* | [Modelo pago](#usar-modelos-pagos-claude-gpt-gemini-e-outros) que desenha o `!Meme` e a `!Figurinha`, como `serviço/modelo` (ex.: `gemini/gemini-nano-banana-3`). Vazio = ComfyUI. Com ele, o `IMAGE_MODEL` vira a reserva |
| `MUSIC_CLOUD_MODEL` | *(vazio)* | [Modelo pago](#usar-modelos-pagos-claude-gpt-gemini-e-outros) que canta o `!Musica`, como `serviço/modelo` (ex.: `gemini/lyria-4`). Vazio = ComfyUI. Com ele, o `MUSIC_MODEL` vira a reserva |
| `VIDEO_CLOUD_MODEL` | *(vazio)* | [Modelo pago](#usar-modelos-pagos-claude-gpt-gemini-e-outros) que faz o `!Video`, como `serviço/modelo` (ex.: `gemini/gemini-omni-1.2-flash`). Vazio = ComfyUI. Com ele, o `VIDEO_FAST_MODE` vira a reserva |
| `VIDEO_PHOTO_CLOUD_MODEL` | *(vazio)* | Modelo pago que anima a foto no `!Video` com foto, como `serviço/modelo`. Vazio = ComfyUI, e a foto não sai do computador. Com ele, o `VIDEO_PHOTO_MODEL` vira a reserva |
| `AI_CLOUD_PHOTOS` | `true` | No `!Meme` com foto, a foto vai para o serviço pago editar. `false` = o meme com foto fica no ComfyUI |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` / `COMFY_API_KEY` | *(vazio)* | Chaves dos serviços pagos; a `COMFY_API_KEY` é a do [ComfyUI pago](#usar-modelos-pagos-claude-gpt-gemini-e-outros), de platform.comfy.org (é mais simples colar na aba [Conectores](#painel)) |
| `COMFYUI_BASE_URL` | `http://127.0.0.1:8188` | ComfyUI (Ubuntu: `http://meu-servidor:8188`) |
| `AI_WARMUP_AFTER_MEDIA` | `true` | Depois de imagem/vídeo/música, com a fila vazia, já recarrega a IA de texto (o próximo pedido responde na hora em vez de esperar ~10s) |
| `MAX_PENDING_PER_PERSON` | `1` | Pedidos de IA na fila ao mesmo tempo por pessoa (admin sem limite) |
| `CHROME_PATH` | *(vazio)* | Navegador do WhatsApp Web. Vazio = Chrome for Testing do Puppeteer (recomendado). Trocar pode exigir escanear o QR de novo |
| `TELEGRAM_BOT_TOKEN` | *(vazio)* | Token do @BotFather, para o bot atender também no [Telegram](#telegram-opcional). Vazio = desligado |
| `FIRECRAWL_API_KEY` | *(vazio)* | Chave do [Firecrawl](https://www.firecrawl.dev) para a busca na internet do `!Pesquisa` (também pela aba [Conectores](#painel), onde ela é ligada). Cada busca gasta 2 créditos; o plano grátis tem 1.000 por mês |
| `PAINEL_PORT` | `3210` | Porta do [painel](#painel) (`0` desliga) |
| `PAINEL_HOST` | `127.0.0.1` | Onde o painel escuta. `127.0.0.1` = só este Mac; `0.0.0.0` = também pela rede/Tailscale (exige `PAINEL_SENHA`) |
| `PAINEL_SENHA` | *(vazio)* | Senha do painel. Obrigatória quando `PAINEL_HOST` não é o próprio Mac |
| `SERVIDOR_SSH` | *(vazio)* | `usuario@meu-servidor`, para o [painel](#painel) mostrar o SSD do servidor de IA e o trabalho da GPU (uso, temperatura, energia e ventoinha). O bot mantém uma conexão SSH que só lê o disco e o `nvidia-smi`; nada é instalado. Exige entrar com chave, sem senha. Vazio = sem o SSD e sem esses números |
| `ALERT_WHATSAPP` | `bot` | Onde os [avisos](#painel) de queda chegam no WhatsApp: `off` \| `bot` (chat do próprio bot) \| `admins` (privado de cada `ADMIN_IDS`) |
| `ALERT_TELEGRAM` | `true` | Avisos de queda também no privado de cada admin do Telegram (`ADMIN_IDS` com `@tg`), inclusive quando o próprio WhatsApp cai |
| `ALERT_MAC` | `true` | Avisos de queda também na central de notificações do Mac |
| `GALERIA_DIAS` | `7` | Dias que as mídias geradas ficam na galeria do painel (`0` = não guarda) |
| `PIX_KEY` | *(vazio)* | Chave PIX mostrada quando a cota acaba (vazio = só a piada) |
| `VERBOSE` | `false` | Log detalhado de cada mensagem que chega (depuração) |

> 🩺 **Auto-recuperação:** se a aba do WhatsApp Web morrer (log `Frame principal ... desconectado` / `detached Frame`), o bot reinicia o cliente sozinho com a sessão salva (sem QR) e reenvia a mídia que estava saindo. Só encerra se não conseguir reconectar após 3 tentativas (com o [Telegram](#telegram-opcional) ligado, não encerra: tenta de novo a cada 5 min).

## Estrutura do código

```
index.js                 cache de DNS, horário nos logs (e cópia para o painel), erros soltos não derrubam o bot
src/bot.js               cliente do WhatsApp (QR, reconexão), boas-vindas e o filtro de cada mensagem, dos dois apps
src/config.js            lê o .env (com o que foi mudado no painel por cima)
src/commands/            os comandos, um arquivo por assunto
  index.js               ORDER: a ordem em que os comandos são testados + resposta a comando desconhecido
  text.js                !Pesquisa, !Resumo, !Zoa, !Duelo, !Traduza, !Piada e cia.
  media.js               !Meme, !Figurinha/!Sticker, !Musica, !Video
  games.js               !10seg, !Quiz, !Votação/!vote, !Impostor e as respostas dentro de um jogo
  info.js                !Comandos, !Grupos, !Clima, !Mega, !Dolar
  warzone.js, ranking.js !Meta/!Arma/!Diff e !Top10/!QuemDisse
src/telegram/            o Telegram com a mesma cara do whatsapp-web.js, para os comandos servirem aos dois
  index.js               recebe as mensagens e monta msg, chat e client; api.js (chamadas à Bot API)
  text.js                formatação, menções e /comandos; store.js (grupos e pessoas vistos: data/telegram.json)
src/core/                o que os comandos compartilham
  whatsapp.js            envio seguro (deliver), menções, admins; ids.js (IDs dos dois apps); quota.js (cota); queue.js (fila da GPU)
  permissions.js         GROUP_COMMANDS; media.js (fotos e arquivos temporários); history.js (mensagens do dia)
  configCheck.js         conferência do .env ao iniciar; housekeeping.js (limpezas); date.js (a data de hoje para a IA)
  settings.js            opções que o painel muda com o bot rodando (data/painel.json por cima do .env)
  prompts.js             prompts da IA: a persona do bot e a tarefa de cada comando; o painel edita (data/painel-prompts.json)
  aiServices.js          IA paga: chaves, modelos, gasto do mês e pausa quando falha (data/ia-servicos.json)
  connectors.js          serviços da internet: liga/desliga, chave, grupos, ferramentas e consumo (data/conectores.json)
  tasks.js               registro de cada pedido para o painel (fila, etapa, tempos, logs); logBuffer.js (logs)
  stats.js               resumo de cada dia para as estatísticas; gallery.js (galeria de mídias)
  serverStats.js         SSD e GPU do servidor de IA por SSH (espaço, velocidade, uso, temperatura), para a aba Agora
  health.js              confere a IA, o ComfyUI, o WhatsApp, o Telegram e a fila e avisa quando algo cai
  waGuard.js             reconecta o WhatsApp quando a aba dele morre; rateLimiter.js (contagem da cota)
  historia.js            !Top10 e !QuemDisse a partir do dia gravado por historiaFile.js
  botStatus.js           estado do WhatsApp e do Telegram; dnsCache.js (consultas de DNS simultâneas atrasavam 5 s no Tailscale)
src/services/            serviços de fora: ai.js (a IA de texto: local ou da internet), comfyuiClient.js, warzone.js, climaMega.js
  cloud/                 um arquivo por formato de IA paga: anthropic.js, openai.js, gemini.js, comfy.js (o ComfyUI pago), chat.js (os demais); prices.js (preços)
  firecrawl.js           busca na internet (conector); pesquisa.js (a resposta do !Pesquisa: serviços, busca ou memória)
  mcp.js                 conversa com os serviços MCP adicionados no painel
src/media/               gera imagem, figurinha, música e vídeo; memeCaption.js escreve a legenda do meme, letra.js a letra da música (rimas.js confere a rima; letrasFeitas.js lembra as que o grupo já ouviu, em data/letras.json)
src/games/               jogos.js (os jogos em andamento em cada conversa) e impostor.js
src/workflows/           os fluxos do ComfyUI (JSON) que src/media usa
src/painel/              o servidor do painel: server.js (quem pode entrar e o caminho até a rota)
  routes/                o que cada rota faz, um arquivo por assunto (agora.js, config.js, modelos.js…)
  login.js               senha e sessão; http.js (leitura do pedido e cabeçalhos de segurança); page.js (entrega a página)
  hardware.js            histórico da GPU e da memória; names.js (nomes de pessoas e grupos); validation.js (confere as opções)
src/painel/pagina/       a página, sem framework nem etapa de build: mudou o arquivo, é só recarregar
  index.html             os ícones, o menu e o esqueleto de cada aba
  css/                   o visual: cores.css, as peças comuns e um arquivo por aba
  js/principal.js        o começo: carrega as abas e mantém a tela em dia; js/abas/ (um arquivo por aba)
  js/base.js, pecas.js   o que todas usam; api.js (pedidos ao bot), menu.js (abas), estado.js, config.js e pedidos.js
test/                    os testes automáticos (veja abaixo)
```

**Criar um comando:** escreva a entrada `{ name, match, run }` no arquivo do assunto em `src/commands/`, acrescente o `name` em `ORDER` (`src/commands/index.js`) e, se ele puder ser bloqueado por grupo, a chave em `GROUP_COMMAND_DEFS` (`src/core/permissions.js`). Dentro do `run`, `refuseBlocked(ctx, chave, comando)` cuida do "não liberado neste grupo" e `refuseNoQuota(msg, userName)` da cota. Para mandar mensagem fora do `replyMentioned`, use `deliver(msg, rótulo, fn)`: ele protege o envio no WhatsApp e funciona no Telegram. Se ele usa a IA, registre o prompt com `prompts.define(chave, { label, group, text, sample, persona })` e passe `prompts.system(chave)` ao `askAI`: assim ele aparece na aba Prompts do painel. Com `persona: true`, a persona do bot entra antes dele, e o texto só precisa dizer a tarefa e o formato. A descrição que aparece na aba Comandos fica em `src/painel/pagina/js/comandos-info.js` (sem ela, o comando cai em "Outros").

**Criar uma aba no painel:** um arquivo em `src/painel/pagina/js/abas/` que chama `addTab(nome, { title, desc, load })`, o `import` dele em `principal.js`, e no `index.html` o link do menu e a `<section id="view-nome">`. Se ela pede dados novos ao bot, a rota vai em `src/painel/routes/`, com o nome do assunto em `SUBJECTS` (`src/painel/server.js`).

### Usar modelos pagos (Claude, GPT, Gemini e outros)

1. Em **Conectores**, abra a Anthropic, a OpenAI ou o Google Gemini e cole a chave de acesso (a gaveta leva à página onde se cria uma). O bot confere a chave na hora e a guarda só no computador dele, em `data/ia-servicos.json`; o painel nunca a mostra de volta.
2. Em **Modelos → Texto**, escolha um modelo da lista: eles aparecem abaixo dos locais, com o preço aproximado. Antes de trocar, o bot faz um pedido de teste.

**Adicionar outra** conecta qualquer serviço "compatível com a OpenAI": OpenRouter, Groq, DeepSeek, Mistral e xAI já têm atalho, e para os demais basta o endereço (inclusive um segundo servidor seu, na rede de casa).

- **O que usa:** tudo o que o bot escreve: todos os comandos de texto e a parte escrita do `!Meme`, do `!Musica` e do `!Video`. Os comandos só de texto não entram na fila da GPU: respondem mesmo com um vídeo sendo gerado.
- **Imagem:** o Gemini (Nano Banana), o GPT Image e os modelos de imagem do OpenRouter também desenham o `!Meme` e a `!Figurinha`. Em **Modelos → Imagem**, eles aparecem abaixo dos do ComfyUI, por serviço, com o preço por imagem (o GPT cobra pelo tamanho do pedido, então aparece "preço pelo uso"). Escolher não gasta nada: o bot só confere se o modelo está na lista do serviço. A imagem feita na internet não espera a fila da GPU, e o ComfyUI fica de reserva: desenha quando o serviço falha, recusa o pedido, fica sem crédito ou chega no limite do mês, e também quando quem pede escolhe o modelo na mensagem (`!Meme rapido`). Com foto, a foto vai para o serviço editar, menor e sem os dados do arquivo; para ela ficar no ComfyUI, desligue **Mandar fotos ao serviço**. A Anthropic não desenha.
- **Música:** o Gemini também canta o `!Musica`, com o Lyria. Em **Modelos → Música**, os modelos aparecem abaixo dos do ComfyUI, com o preço por música e quanto tempo cada um faz (o `lyria-4` faz de 45 s a 5 min, então o jingle sai mais longo; o `lyria-3-clip-preview` faz sempre 30 s). A letra continua sendo escrita pela IA de texto; o serviço recebe o estilo, a duração e a letra, e devolve o MP3, que não espera a fila da GPU. O ComfyUI fica de reserva, como na imagem, e também canta o `!Musica hq` e os outros modelos escolhidos na mensagem. Com **Mandar a conversa do grupo** desligado, o `!Musica` sem tema fica no ComfyUI.
- **Vídeo:** o Gemini (Omni) e o Grok (xAI, pelo **Adicionar outra**) também fazem o `!Video`, com som. Em **Modelos → Vídeo** e **Modelos → Vídeo com foto**, os modelos aparecem abaixo dos do ComfyUI, com o preço de um vídeo da duração escolhida (o Omni cobra cerca de US$ 0,07 por segundo; o Grok, de US$ 0,02 a 0,08). A cena continua sendo escrita pela IA de texto; o serviço devolve o MP4 em 720p num clipe só, mesmo com 10 s, sem esperar a fila da GPU. O Omni só faz vídeo em pé ou deitado: o quadrado sai deitado. No vídeo com foto, a foto vai para o serviço, menor e sem os dados do arquivo; sem modelo escolhido em **Vídeo com foto**, ela fica no ComfyUI. O ComfyUI fica de reserva, como na imagem, e também faz o `!Video hq` e o `!Video rapido`. O serviço cobra mesmo quando barra o vídeo pelo conteúdo, e se a conexão cair no meio do pedido o bot não pede de novo, para não pagar duas vezes.
- **ComfyUI pago:** os nós pagos do seu ComfyUI (Kling, Veo, Flux, Seedance, MiniMax e outros), cobrados nos créditos da conta da Comfy. Em **Conectores → ComfyUI pago**, cole a chave criada em platform.comfy.org; a gaveta mostra o saldo da conta. Ele não responde texto: os nós aparecem em **Modelos → Imagem**, **Música**, **Vídeo** e **Vídeo com foto**, um por modelo de cada nó, por empresa, com o preço da etiqueta do nó (uma estimativa; o nó cobrado por segundo de GPU aparece como "preço pelo uso"). A lista vem do próprio ComfyUI, então ele precisa estar ligado, e um ComfyUI atualizado traz nós novos. Os nós que pedem o que o bot não tem (outro vídeo, um áudio, duas fotos) ficam de fora, e os que só animam uma foto aparecem só em **Vídeo com foto**. O vídeo sai em 720p, quando o nó deixa escolher, e com som; a música manda a letra no campo da letra. O pedido vai para o seu ComfyUI e, de lá, para a empresa do nó; ele não usa a GPU e passa na frente da fila do ComfyUI, mas o ComfyUI faz uma coisa de cada vez: o nó pago espera uma geração que já esteja rodando, e uma geração na GPU espera o nó pago terminar. O ComfyUI de graça fica de reserva, como nos outros serviços.
- **Internet:** o Claude, o GPT, o Gemini e os modelos do OpenRouter usam a busca do próprio serviço e mostram a fonte. No `!Pesquisa`, buscam sempre que a pergunta é sobre um fato (até 5 vezes); nos outros comandos, só quando precisam (até 2), e o `!Traduza` e o `!Melhora` nunca. Custa cerca de US$ 0,01 por busca, mais o texto lido, e se desliga na gaveta do modelo. Se a busca falhar, o modelo responde sem ela, e o painel avisa. Os outros serviços não buscam: o painel mostra isso, e o `!Pesquisa` usa o Firecrawl, se ele estiver ligado.
- **Reserva:** se o serviço falhar, recusar o pedido ou ficar sem crédito, a IA local responde no lugar, e o motivo aparece no painel.
- **Gasto:** o bot soma uma estimativa pelo preço de cada modelo e para no limite do mês (US$ 20, na gaveta do modelo), um só para o texto, a imagem, a música e o vídeo; a gaveta mostra quanto foi de cada. Modelo sem preço conhecido conta como caro (US$ 10 e 50 por milhão de tokens; US$ 0,25 por imagem; US$ 0,50 por música; US$ 0,25 por segundo de vídeo). O valor certo é o da conta no serviço: ponha um limite lá também.
- **O que sai do bot:** o que a pessoa escreveu no comando e as instruções dele. Não vai quem pediu nem de que grupo, e a menção vira "@alguém". O `!Resumo`, o `!Zoa`, o `!Duelo` e o `!Musica` sem tema mandam também as mensagens de hoje do grupo, com os nomes; para eles ficarem na IA local, desligue **Mandar a conversa do grupo**. Com um modelo de imagem pago, o `!Meme` com foto manda a foto; com um de música, vai a letra. Com o ComfyUI pago, o pedido passa pelo seu ComfyUI e vai para a empresa do nó escolhido.
- **Assinatura não é chave:** os planos do Claude, do ChatGPT e do Gemini não servem para o bot. Os planos Max, Ultra e Team do Claude dão um crédito mensal de API, que você resgata no claude.ai (Settings → Billing) e usa com uma chave.

**Um serviço com formato próprio:** faça um arquivo em `src/services/cloud/` com `listModels`, `ask` e, se ele buscar na internet, `canSearch` (veja o `chat.js`) e acrescente-o à lista do `src/core/aiServices.js`. Se ele desenhar, cantar ou filmar, exporte também `media.image`, `media.music` ou `media.video` com `list` e `make` (veja o `gemini.js`); o preço por imagem, por música e por segundo de vídeo fica no `prices.js`, ou vem no `price` de cada modelo da lista. Um serviço que só faz mídia (como o `comfy.js`) leva `mediaOnly: true` e confere a chave com `checkKey`.

### Adicionar um serviço MCP

MCP é o padrão que os conectores do Claude usam: o serviço publica uma lista de ferramentas ("buscar voos", "previsão por hora") e a IA escolhe qual usar. No painel, em **Conectores → Adicionar serviço**, cole o endereço e, se o serviço pedir, a chave. O bot se conecta, lê as ferramentas e guarda o serviço **desligado**; confira o que está marcado, ligue e salve. O teste da gaveta mostra que ferramenta a IA escolheu, o que ela enviou e o que voltou.

Três que funcionam sem chave (estão no próprio formulário): voos `https://mcp.kiwi.com`, hotéis `https://mcp.trivago.com/mcp` e previsão do tempo `https://demo-weather.sidetrip.ai/mcp`. Mais endereços no [registro oficial](https://registry.modelcontextprotocol.io/).

- **Só consulta:** ferramenta que o serviço marca como "altera alguma coisa" não pode ser ligada. As que não informam vêm desmarcadas.
- **O que sai do bot:** só os campos que a IA tira da pergunta (cidade, data, termos), sem o nome de quem perguntou, sem o grupo e sem menções, telefones ou e-mails. A resposta do serviço entra só como dado: a IA é orientada a ignorar ordens escritas nela, e quem escreve a resposta final não tem acesso às ferramentas.
- **Limites:** 30 ferramentas ligadas ao mesmo tempo, somando os serviços (com mais, a IA local erra a escolha), e 4 consultas por pergunta.
- **Não funciona:** serviço que pede login na tela (OAuth, como Gmail e Notion) ou que roda como programa no computador (stdio).

**Criar um conector no código:** faça um arquivo em `src/services/` com `connectors.define(id, { name, site, help, sends, usedBy, env, actions })` (`src/core/connectors.js`) e carregue-o no serviço que o usa. Cada ação recebe `(dados, { key })` e devolve `{ data, cost }`. Quem usa pergunta `connectors.available(id, conversa)` antes de `connectors.call(id, ação, dados)`. O cartão na aba Conectores (liga/desliga, chave, grupos, consumo e último erro) aparece sozinho. Em `sends`, escreva o que sai do bot: é o texto que o painel mostra antes de ligar.

## Testes automáticos

```
npm test
```

Leva uns 20 segundos e pode rodar com o bot ligado: cada teste usa uma cópia temporária do projeto, com o Telegram, o WhatsApp, a IA (a local e as pagas), o ComfyUI, o Firecrawl e os serviços MCP de mentira. Nada lê o seu `.env`, escreve no seu `data/` ou usa a GPU. Para um assunto só: `node --test test/painel-pagina.test.js`.

```
test/comandos.test.js         o que o grupo manda e o que o bot responde, nos dois apps
test/quedas.test.js           um app cai e o outro continua: reconexão, avisos, token inválido
test/prompts.test.js          a persona e o prompt de cada comando
test/precisao.test.js         o que o bot faz para não inventar (!Pesquisa e !Quiz)
test/firecrawl.test.js        a busca na internet; mcp.test.js e mcp-cliente.test.js (serviços MCP)
test/ia-internet.test.js      os modelos pagos: conectar, escolher, reserva, limite e o que sai do bot
test/ia-imagem.test.js        o !Meme e a !Figurinha desenhados na internet, com o ComfyUI de reserva
test/ia-musica.test.js        o !Musica cantado na internet (Lyria), com o ComfyUI de reserva
test/musica-letra.test.js     a letra do !Musica: ler a resposta da IA, recusar a frase do pedido colada e conferir a rima
test/ia-video.test.js         o !Video feito na internet (Omni, Grok), com o ComfyUI de reserva
test/ia-comfy.test.js         o ComfyUI pago: os nós pagos fazendo imagem, música e vídeo, com a GPU de reserva
test/painel-servidor.test.js  o servidor do painel: senha, pedidos hostis e cada rota
test/painel-pagina.test.js    as 13 abas num navegador de verdade e texto malicioso vindo dos grupos
test/helpers/                 o bot de teste e os serviços de mentira
```

## Licença

[MIT](LICENSE). A fonte das legendas do `!Meme` (Archivo Black, em `assets/fonts/`) tem licença própria, a [SIL Open Font License](assets/fonts/OFL.txt).
