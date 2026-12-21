/** O que o painel conta sobre cada comando: categoria, uso, opções e exemplos. */
import { cfg } from './config.js';

const CMD_CATS = {
  ia: ['Pesquisa e IA', 'sparkles'], zoeira: ['Zoeira', 'chat'], midia: ['Mídia', 'image'], jogos: ['Jogos do grupo', 'dice'],
  consultas: ['Consultas e histórico', 'search'], cod: ['COD (MetaRadar)', 'globe'], menu: ['Menu e admin', 'list'],
};

const COD_GAMES = [['warzone', 'Warzone (também “wz”).'], ['mw4', 'Modern Warfare 4.'], ['bo7', 'Black Ops 7.']];
// Um comando novo ganha uma linha aqui; sem ela, ele aparece em "Outros", só com o nome.
// args: o que vem depois do nome · opts: as palavras que ele entende (aparecem na lista e na busca) · ex: exemplos, sem o nome
// also: outros nomes que sempre funcionam · cost: 'livre', 'admin' ou um texto (sem nada, gasta 1 da cota) · tag: aviso na lista
export const CMD_INFO = {
  COMMAND: { cat: 'ia', help: 'Pergunta qualquer coisa para a IA', args: '<pergunta>', ex: ['o que é computação quântica?'] },
  RESUMO_COMMAND: { cat: 'ia', help: 'Resume a conversa de hoje', note: 'Quantas mensagens ele lê fica em “Leitura das conversas”, no fim desta aba.' },
  TRADUZA_COMMAND: { cat: 'ia', help: 'Traduz um texto', args: '<texto>', ex: ['see you later alligator'], note: 'Traduz para o português. Se o texto já estiver em português, vai para o inglês.' },
  MELHORA_COMMAND: { cat: 'ia', help: 'Reescreve um texto melhor', args: '<texto>', ex: ['cara preciso falar com o chefe hoje'], note: 'O texto volta em tom profissional, de e-mail de trabalho.' },
  DECISAO_COMMAND: { cat: 'ia', help: 'Ajuda a decidir entre opções', args: '[escolhas]', ex: ['café ou chá'], also: ['!decisao'] },
  ZOA_COMMAND: { cat: 'zoeira', help: 'Zoeira do dia com alguém', args: '<@pessoa ou nome>', ex: ['@Fulano', 'fulano'], also: (n) => [`${n}r`] },
  DUELO_COMMAND: { cat: 'zoeira', help: 'Julga a discussão entre duas pessoas', args: '<@pessoa> <@pessoa>', ex: ['@Fulano @Beltrano'], note: 'As duas pessoas precisam ser mencionadas com @.' },
  PIADA_COMMAND: { cat: 'zoeira', help: 'Piada rápida', args: '[tema]', ex: ['de programador'], note: 'Sem tema, o bot sorteia um assunto.' },
  HOROSCOPO_COMMAND: { cat: 'zoeira', help: 'Horóscopo do dia', args: '[signo]', ex: ['leão'], also: ['!horoscopo'] },
  RECEITA_COMMAND: { cat: 'zoeira', help: 'Receita rápida', args: '[ingrediente]', ex: ['frango'] },
  DRINK_COMMAND: { cat: 'zoeira', help: 'Drink fácil', args: '[ingrediente]', ex: ['limão'] },
  MEME_COMMAND: { cat: 'midia', help: 'Cria um meme (aceita foto)', args: '[rapido] <tema>', ex: ['dia de segunda-feira', 'rapido dia de segunda-feira'],
    opts: [['rapido', 'Desenha com o FLUX 3 Klein, mais rápido que o modelo padrão.']],
    note: 'A foto pode ir junto com o comando, ou o comando pode responder a uma foto. Com foto, o tema é opcional.' },
  FIGURINHA_COMMAND: { cat: 'midia', help: 'Transforma foto ou texto em figurinha', args: '[rapido] [texto]', ex: ['gato de óculos'], also: ['!sticker'],
    opts: [['rapido', 'Só sem foto: desenha com o FLUX 3 Klein, mais rápido que o modelo padrão.']],
    note: 'Com uma foto (junto ou respondida), ela vira a figurinha e o texto vai em cima. Sem foto, a IA desenha o tema.',
    cost: 'Grátis com foto. Só com texto, gasta 1 por pedido', tag: 'grátis com foto' },
  MUSICA_COMMAND: { cat: 'midia', help: 'Cria uma música', args: '[hq] [estilo] [tema ou @pessoa]', ex: ['pagode sobre boleto atrasado', 'hq rock @Fulano'], also: ['!música'],
    opts: [['hq', 'Canta com o MiniMax Music 3, de mais qualidade.'], ['rapido', 'Canta com o ACE-Step 1.5 XL.']],
    note: 'Estilos: pagode, samba, funk, sertanejo, piseiro, forró, rap, trap, rock, metal, MPB, reggae, gospel, jingle e dezenas de outros. Sem estilo, a IA escolhe. Sem tema, a letra sai das mensagens de hoje.' },
  VIDEO_COMMAND: { cat: 'midia', help: 'Cria um vídeo (aceita foto)', args: '[opções] <cena>', ex: ['um cachorro de terno bebendo café', '10s horizontal uma praia ao pôr do sol'], also: ['!vídeo'],
    opts: [['10s', 'Vídeo de 10 segundos, em vez da duração padrão. Demora mais.'], ['hq', 'Mais qualidade. Demora bem mais.'], ['horizontal', 'Deitado (16:9).'],
      ['vertical', 'Em pé, para o celular (9:16).'], ['quadrado', 'Quadrado (1:1).'], ['rapido', 'Geração rápida, se o padrão for hq.']],
    note: 'Dá para juntar opções, sempre antes da cena. Com uma foto (junto ou respondida), o vídeo começa nela e segue o formato dela.' },
  SEG10_COMMAND: { cat: 'jogos', help: 'Desafio: quem responder primeiro paga a rodada', note: 'Só funciona em grupo.', cost: 'livre' },
  QUIZ_COMMAND: { cat: 'jogos', help: 'Quiz valendo a coroa', args: '[tema]', ex: ['futebol'], cost: 'Quem pede a pergunta gasta 1. Responder é grátis' },
  VOTACAO_COMMAND: { cat: 'jogos', help: 'Votação de sim ou não', args: '<tema>', ex: ['pizza hoje?'], note: 'O grupo vota com !vote sim ou !vote não.', cost: 'livre' },
  IMPOSTOR_COMMAND: { cat: 'jogos', help: 'Adivinhe quem mandou a frase', args: '[placar]', opts: [['placar', 'Em vez de jogar, mostra quem mais pontuou no grupo.']], note: 'Só funciona em grupo.', cost: 'livre' },
  CLIMA_COMMAND: { cat: 'consultas', help: 'Tempo agora e hoje', args: '<cidade>', ex: ['Curitiba'], cost: 'livre' },
  MEGA_COMMAND: { cat: 'consultas', help: 'Último resultado da Mega-Sena', cost: 'livre' },
  DOLAR_COMMAND: { cat: 'consultas', help: 'Dólar, euro e bitcoin', also: ['!dólar'], cost: 'livre' },
  TOP10_COMMAND: { cat: 'consultas', help: 'Ranking de quem mais falou hoje', cost: 'livre' },
  QUEMDISSE_COMMAND: { cat: 'consultas', help: 'Busca quem disse algo hoje', args: '<texto>', ex: ['pizza'], cost: 'livre' },
  META_COMMAND: { cat: 'cod', help: 'Top 5 armas e builds', args: '[jogo]', ex: ['mw4'], opts: COD_GAMES, note: 'Sem o jogo, vale o jogo padrão do bot.' },
  ARMA_COMMAND: { cat: 'cod', help: 'Build de uma arma', args: '[nome da arma] [jogo]', ex: ['kg7', 'kg7 mw4'], also: (n) => [`${n}s`], opts: COD_GAMES, note: 'O jogo vem depois do nome; sem ele, vale o jogo padrão do bot. Sem o nome da arma, mostra o top 5.' },
  DIFF_COMMAND: { cat: 'cod', help: 'Buffs e nerfs do patch', args: '[jogo]', ex: ['warzone'], opts: COD_GAMES, note: 'Sem o jogo, vale o jogo padrão do bot.' },
  HELP_COMMAND: { cat: 'menu', help: 'Mostra o menu de comandos', cost: 'livre' },
  LIST_GROUPS_COMMAND: { cat: 'menu', help: 'Lista os grupos em que o bot está', note: 'Pedida num grupo, a lista vai no privado de quem pediu.', cost: 'admin' },
};

export const cmdInfo = (k) => CMD_INFO[k] || { help: '' };
/** [nome, ícone, chaves] de cada categoria; o que não está em CMD_INFO cai em "Outros". */
export function cmdCats() {
  const names = cfg.commandNames.map((x) => x.key);
  return [...Object.entries(CMD_CATS).map(([id, [name, ic]]) => [name, ic, Object.keys(CMD_INFO).filter((k) => CMD_INFO[k].cat === id && names.includes(k))]),
    ['Outros', 'list', names.filter((k) => !CMD_INFO[k])]].filter(([, , keys]) => keys.length);
}
