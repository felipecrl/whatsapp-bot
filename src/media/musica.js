'use strict';

/**
 * 🎵 !Musica <estilo> <tema> — composição de letra (IA de texto) + geração de MP3
 * cantado no ComfyUI (PC da IA com RTX 4090, via Tailscale).
 *
 * Modelos suportados:
 *   - acestep-xl  (padrão, rápido): ACE-Step 1.5 XL Turbo (`ace_step_1_5_xl_turbo.json`)
 *   - minimax     (qualidade):      MiniMax Music 3 (`minimax_music_3.json`)
 *   - acestep-aio (legado):         ACE-Step 1.5 Turbo AIO (`ace_step_1.5_turbo_aio.safetensors`)
 */
const path = require('path');
const config = require('../config');
const comfy = require('../services/comfyuiClient');
const { unloadModel, askAI } = require('../services/ai');

// Perfis curados por gênero: garantem instrumentação, BPM, tom e guia de letra fiéis ao estilo.
const STYLE_PROFILES = {
  pagode: {
    bpm: 98,
    keyscale: 'C major',
    timesignature: '4',
    tags: 'Brazilian pagode, roda de samba, bright cavaquinho strumming, pandeiro, tantan, surdo, acoustic nylon guitar, groovy electric bass, syncopated samba percussion, charismatic Brazilian male lead vocal, lively chorus backing vocals, 98 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian pagode, upbeat roda de samba groove. 98 BPM, C major, festive, sunny and cheeky mood. Warm live Brazilian acoustic production.\n\n' +
      'Vocal Details: Charismatic Brazilian male lead vocal singing naturally in Portuguese with bouncy samba swing, playful phrasing, and lively group backing vocals echoing the catchy chorus.\n\n' +
      'Arrangement: Intro: bright cavaquinho riff with pandeiro and tantan entering. Verses: syncopated cavaquinho strumming, nylon guitar chords, warm round bass, pandeiro and surdo heartbeat. Chorus: full festive samba percussion, crowd singalong backing vocals, upbeat hook. Outro: playful cavaquinho lick.',
    lyricGuide: 'Pagode animado de roda de samba: conte cenas concretas do tema com gingado brasileiro e refrão pegajoso em coro.',
  },
  samba: {
    bpm: 102,
    keyscale: 'G major',
    timesignature: '2',
    tags: 'Brazilian samba, cavaquinho, pandeiro, tamborim, cuica, surdo, nylon acoustic guitar, warm Brazilian male vocal, festive carnival percussion, 102 BPM',
    minimaxCaption:
      'Global Metadata: Classic Brazilian samba. 102 BPM, G major, vibrant and festive acoustic percussion feel.\n\n' +
      'Vocal Details: Warm expressive Brazilian male lead vocal in Portuguese with syncopated samba phrasing and cheerful backing chorus.\n\n' +
      'Arrangement: Acoustic nylon guitar, bright cavaquinho, crisp pandeiro, tamborim, deep surdo pulse, upbeat group chorus.',
    lyricGuide: 'Samba de raiz com malandragem leve, versos curtos e refrão cantável em coro.',
  },
  funk: {
    bpm: 130,
    keyscale: 'C minor',
    timesignature: '4',
    tags: 'Brazilian baile funk, heavy tamborzao beat, sub 808 bass, punchy kick, minimal synth lead, energetic Brazilian male MC vocal, rhythmic flow, 130 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian baile funk, energetic club track. 130 BPM, C minor, bold and cheeky attitude.\n\n' +
      'Vocal Details: Confident Brazilian male MC vocal singing rhythmically in Portuguese, punchy short phrases, call-and-response hook.\n\n' +
      'Arrangement: Heavy Brazilian tamborzao percussion, booming 808 sub bass, sharp synth stabs, energetic chorus drop.',
    lyricGuide: 'Funk carioca/paulista: frases bem curtas (4 a 7 palavras), batida marcada e refrão repetitivo que gruda na cabeça.',
  },
  'brega funk': {
    bpm: 135,
    keyscale: 'F minor',
    timesignature: '4',
    tags: 'Brazilian brega funk, bouncy synth melody, heavy bass drop, electronic beat, expressive Brazilian vocal, energetic party vibe, 135 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian brega funk, high-energy Recife party beat. 135 BPM, F minor, catchy and humorous.\n\n' +
      'Vocal Details: Energetic Brazilian male vocal in Portuguese, rhythmic playful delivery.\n\n' +
      'Arrangement: Bouncy bright lead synth hook, heavy electronic bass drops, sharp claps and snare rolls.',
    lyricGuide: 'Brega funk dançante: refrão bem curto e repetido com palavras simples e diretas.',
  },
  sertanejo: {
    bpm: 94,
    keyscale: 'D major',
    timesignature: '4',
    tags: 'Brazilian sertanejo universitario, acoustic steel guitar, accordion, warm electric bass, pop country drums, emotional Brazilian male vocal with duo harmony, 94 BPM',
    minimaxCaption:
      'Global Metadata: Modern Brazilian sertanejo universitario. 94 BPM, D major, dramatic barroom singalong mood.\n\n' +
      'Vocal Details: Expressive Brazilian male lead vocal in Portuguese with rich country vibrato and second-voice vocal harmony in the chorus.\n\n' +
      'Arrangement: Acoustic guitar strumming, bright accordion melodies, steady pop-country drums, warm bass, big anthemic chorus.',
    lyricGuide: 'Sertanejo universitário de boteco: sofrência exagerada com humor, refrão aberto e emotivo.',
  },
  'sertanejo universitario': {
    aliasOf: 'sertanejo',
  },
  piseiro: {
    bpm: 148,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'Brazilian piseiro, electronic forro keyboard accordion lead, punchy synth bass, fast danceable beat, energetic Brazilian male vocal, 148 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian piseiro, modern danceable northeast party beat. 148 BPM, A minor, lively and cheeky.\n\n' +
      'Vocal Details: Energetic Brazilian male vocal singing clearly in Portuguese with upbeat rhythmic phrasing.\n\n' +
      'Arrangement: Catchy synthetic accordion keyboard riff, punchy piseiro kick and bass groove, lively dance chorus.',
    lyricGuide: 'Piseiro animado: refrão curto e dançante, linguagem popular direta.',
  },
  forro: {
    bpm: 138,
    keyscale: 'G major',
    timesignature: '2',
    tags: 'Brazilian forro, accordion sanfona, zabumba drum, triangle percussion, acoustic guitar, joyful Brazilian male vocal, 138 BPM',
    minimaxCaption:
      'Global Metadata: Traditional upbeat Brazilian forro. 138 BPM, G major, festive dance mood.\n\n' +
      'Vocal Details: Joyful Brazilian male vocal in Portuguese with warm northeast phrasing.\n\n' +
      'Arrangement: Bright accordion melody, deep zabumba beat, crisp metallic triangle, acoustic guitar rhythm.',
    lyricGuide: 'Forró animado: versos leves, rima simples e refrão festivo.',
  },
  brega: {
    bpm: 88,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'Brazilian romantic brega, retro synth pads, clean electric guitar arpeggios, dramatic saxophone fill, melodramatic Brazilian male vocal, 88 BPM',
    minimaxCaption:
      'Global Metadata: Classic Brazilian dramatic brega ballad. 88 BPM, A minor, melodramatic and hilarious over-the-top romance.\n\n' +
      'Vocal Details: Dramatic emotional Brazilian male vocal in Portuguese with theatrical delivery and big chorus vibrato.\n\n' +
      'Arrangement: Clean chorus-drenched electric guitar, retro synth strings, expressive sax fills, steady slow drum groove.',
    lyricGuide: 'Brega dramático exagerado: trate o tema como uma tragédia épica de amor.',
  },
  rap: {
    bpm: 92,
    keyscale: 'C minor',
    timesignature: '4',
    tags: 'Brazilian hip hop boom bap rap, dusty drum break, deep bassline, moody piano chords, sharp Brazilian male rap vocal, rhythmic flow, 92 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian boom-bap hip-hop. 92 BPM, C minor, gritty and sharp sarcastic attitude.\n\n' +
      'Vocal Details: Crisp Brazilian male rapper delivering tight rhyming bars in Portuguese with confident rhythmic flow.\n\n' +
      'Arrangement: Punchy boom-bap kick and snare, deep sub bass, jazzy minor piano loop.',
    lyricGuide: 'Rap boom-bap: rimas internas e finais muito afiadas, versos no tempo exato da batida.',
  },
  trap: {
    bpm: 140,
    keyscale: 'F minor',
    timesignature: '4',
    tags: 'Brazilian trap, rolling hi-hats, heavy 808 bass, dark bell synth melody, melodic autotuned Brazilian male vocal, 140 BPM',
    minimaxCaption:
      'Global Metadata: Modern Brazilian trap. 140 BPM, F minor, dark moody flex vibe.\n\n' +
      'Vocal Details: Melodic Brazilian male trap vocal in Portuguese with tight cadence and subtle ad-libs.\n\n' +
      'Arrangement: Booming 808 glides, crisp fast hi-hat rolls, dark atmospheric synth melody.',
    lyricGuide: 'Trap brasileiro: frases curtas com rima forte, ironia e deboche.',
  },
  rock: {
    bpm: 128,
    keyscale: 'E minor',
    timesignature: '4',
    tags: 'energetic garage pop rock, crunchy distorted electric guitars, driving bass, punchy live acoustic drums, gritty Brazilian male rock vocal, anthemic chorus, 128 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat crunchy alternative rock. 128 BPM, E minor, rebellious and sarcastic energy.\n\n' +
      'Vocal Details: Raw energetic male rock vocal singing clearly in Portuguese with loud anthemic gang chorus.\n\n' +
      'Arrangement: Overdriven electric guitar riffs, driving bassline, live acoustic drum kit, explosive chorus.',
    lyricGuide: 'Rock direto e rebelde: versos curtos de impacto e refrão gritável.',
  },
  metal: {
    bpm: 155,
    keyscale: 'D minor',
    timesignature: '4',
    tags: 'heavy metal, fast palm-muted distorted electric guitars, double kick drums, aggressive bass, powerful dramatic male vocal, 155 BPM',
    minimaxCaption:
      'Global Metadata: Heavy metal anthem. 155 BPM, D minor, intense dramatic power.\n\n' +
      'Vocal Details: Powerful dramatic male metal vocal singing in Portuguese with epic chorus.\n\n' +
      'Arrangement: Heavy distorted twin guitars, double-bass drums, thunderous bass.',
    lyricGuide: 'Metal épico: transforme o tema em batalha apocalíptica.',
  },
  pop: {
    bpm: 116,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'modern upbeat synth pop, funky clean guitar, bright synth chords, punchy electronic drums, catchy vocal melody, 116 BPM',
    minimaxCaption:
      'Global Metadata: Catchy upbeat synth-pop. 116 BPM, G major, bright and playful.\n\n' +
      'Vocal Details: Clear expressive lead vocal in Portuguese with layered pop chorus harmonies.\n\n' +
      'Arrangement: Crisp pop drums, bouncy synth bass, bright keyboard hooks, polished chorus.',
    lyricGuide: 'Pop radiofônico super chiclete, refrão fácil e repetitivo.',
  },
  mpb: {
    bpm: 96,
    keyscale: 'A major',
    timesignature: '4',
    tags: 'Brazilian MPB, warm nylon acoustic guitar, soft Rhodes piano, light brushed drums, smooth upright bass, expressive Brazilian vocal, 96 BPM',
    minimaxCaption:
      'Global Metadata: Warm Brazilian MPB groove. 96 BPM, A major, relaxed and ironic.\n\n' +
      'Vocal Details: Smooth intimate Brazilian vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Intricate nylon acoustic guitar, warm Rhodes chords, soft brushed percussion, upright bass.',
    lyricGuide: 'MPB irônica: poesia elegante e cheia de imagens para falar do tema.',
  },
  'lo-fi': {
    bpm: 78,
    keyscale: 'D minor',
    timesignature: '4',
    tags: 'chill lo-fi hip hop, dusty boom bap drums, warm Rhodes piano chords, vinyl crackle, soft mellow vocal, 78 BPM',
    minimaxCaption:
      'Global Metadata: Lo-fi chillhop. 78 BPM, D minor, lazy late-night bedroom vibe with vinyl crackle.\n\n' +
      'Vocal Details: Laid-back soft half-sung vocal in Portuguese with lazy behind-the-beat delivery.\n\n' +
      'Arrangement: Warm detuned Rhodes piano, dusty boom-bap kick and snare, round sub bass.',
    lyricGuide: 'Lo-fi tranquilo: versos calmos e curtos.',
  },
  reggae: {
    bpm: 84,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'roots reggae, offbeat clean skank guitar, warm organ bubble, deep dub bassline, laid-back one-drop drums, relaxed male vocal, 84 BPM',
    minimaxCaption:
      'Global Metadata: Warm roots reggae groove. 84 BPM, G major, relaxed sunny vibe.\n\n' +
      'Vocal Details: Laid-back melodic male vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Classic offbeat skank electric guitar, organ chops, heavy round dub bass, one-drop drums.',
    lyricGuide: 'Reggae zen e leve: clima de paz e amor, versos tranquilos.',
  },
  eletronica: {
    bpm: 126,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'upbeat dance house EDM, four-on-the-floor kick, bright synth plucks, sidechained bass, energetic vocal hook, 126 BPM',
    minimaxCaption:
      'Global Metadata: Energetic dance house club track. 126 BPM, A minor, upbeat festival drop.\n\n' +
      'Vocal Details: Crisp rhythmic vocal in Portuguese with catchy repeated drop hook.\n\n' +
      'Arrangement: Driving four-on-the-floor kick, bouncy house bassline, euphoric synth build and drop.',
    lyricGuide: 'Música eletrônica: bem poucas palavras e refrão super repetitivo pro drop.',
  },
  vaneira: {
    bpm: 122,
    keyscale: 'G major',
    timesignature: '2',
    tags: 'Brazilian vaneira gauchesca, lively button accordion gaita, rhythmic acoustic guitar, driving electric bass, upbeat dance drums, cheerful Southern Brazilian male vocal, 122 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian vaneira gauchesca, Southern Brazil traditional dance hall groove. 122 BPM, G major, lively and festive.\n\n' +
      'Vocal Details: Cheerful Brazilian male gaucho vocal singing clearly in Portuguese with bouncy phrasing and festive chorus.\n\n' +
      'Arrangement: Lead button accordion gaita melody, brisk acoustic guitar strumming, driving electric bass, punchy upbeat dance drums.',
    lyricGuide: 'Vaneira gaúcha animada de baile: ritmo dançante, versos bem curtos, clima de fandango/churrasco e refrão alegre.',
  },
  xote: {
    bpm: 100,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'Brazilian xote, accordion gaita sanfona, acoustic guitar, zabumba, triangle, warm Brazilian male vocal, cozy dance groove, 100 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian xote, warm accordion dance groove. 100 BPM, G major, playful and cozy.\n\n' +
      'Vocal Details: Warm Brazilian male vocal in Portuguese with rhythmic dance phrasing.\n\n' +
      'Arrangement: Melodic accordion lead, rhythmic acoustic guitar, soft zabumba and triangle groove.',
    lyricGuide: 'Xote dançante animado: versos curtos, humor leve e refrão fácil.',
  },
  arrocha: {
    bpm: 126,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'Brazilian arrocha, romantic keyboard lead, clean electric guitar, punchy electronic bass and drums, dramatic Brazilian male vocal, 126 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian arrocha, dramatic barroom dance groove. 126 BPM, A minor, melodramatic and catchy.\n\n' +
      'Vocal Details: Dramatic expressive Brazilian male vocal in Portuguese with big chorus vibrato.\n\n' +
      'Arrangement: Bright synth keyboard lead, clean electric guitar fills, punchy electronic arrocha bass and percussion.',
    lyricGuide: 'Arrocha dramático de bar: sofrência exagerada com refrão bem chiclete.',
  },
  'bossa nova': {
    bpm: 118,
    keyscale: 'F major',
    timesignature: '4',
    tags: 'Brazilian bossa nova, nylon acoustic guitar fingerpicking, soft upright bass, brushed snare drums, gentle Rhodes piano, intimate smooth Brazilian vocal, 118 BPM',
    minimaxCaption:
      'Global Metadata: Classic Brazilian bossa nova. 118 BPM, F major, breezy and ironic Rio cafe mood.\n\n' +
      'Vocal Details: Soft intimate Brazilian vocal singing softly in Portuguese.\n\n' +
      'Arrangement: Syncopated nylon guitar, warm upright bass, delicate brushed drums.',
    lyricGuide: 'Bossa nova elegante e irônica: contraste engraçado entre a música chique e o tema.',
  },
  modao: {
    bpm: 84,
    keyscale: 'E major',
    timesignature: '4',
    tags: 'Brazilian sertanejo raiz modao, viola caipira 10-string guitar, acoustic guitar, accordion, deep male vocal duo harmony, 84 BPM',
    minimaxCaption:
      'Global Metadata: Traditional Brazilian sertanejo raiz modao. 84 BPM, E major, dramatic storytelling mood.\n\n' +
      'Vocal Details: Deep traditional Brazilian male vocal duo singing in parallel thirds harmony.\n\n' +
      'Arrangement: 10-string viola caipira riffs, acoustic rhythm guitar, warm accordion fills.',
    lyricGuide: 'Modão sertanejo raiz: conte o tema como se fosse uma lenda épica da roça.',
  },
  baiao: {
    bpm: 124,
    keyscale: 'D minor',
    timesignature: '2',
    tags: 'Brazilian baiao, accordion sanfona, zabumba, triangle, acoustic guitar, energetic Brazilian male vocal, 124 BPM',
    minimaxCaption:
      'Global Metadata: Traditional Brazilian baiao. 124 BPM, D minor, lively northeast dance groove.\n\n' +
      'Vocal Details: Energetic Brazilian male vocal in Portuguese.\n\n' +
      'Arrangement: Driving zabumba and triangle, lively accordion melody, rhythmic acoustic guitar.',
    lyricGuide: 'Baião animado: versos rápidos e rima bem marcada.',
  },
  marchinha: {
    bpm: 132,
    keyscale: 'C major',
    timesignature: '2',
    tags: 'Brazilian carnival marchinha, brass horn section, trombone, trumpet, snare drum, festive crowd choir vocal, 132 BPM',
    minimaxCaption:
      'Global Metadata: Brazilian carnival marchinha. 132 BPM, C major, hilarious festive street parade.\n\n' +
      'Vocal Details: Theatrical Brazilian vocal with loud crowd chorus.\n\n' +
      'Arrangement: Bright brass trumpets and trombones, marching snare and surdo, carnival whistle.',
    lyricGuide: 'Marchinha de carnaval: refrão curtíssimo e sarcástico pra todo mundo gritar na rua.',
  },
  disco: {
    bpm: 120,
    keyscale: 'G minor',
    timesignature: '4',
    tags: '70s funky disco, slap electric bassline, wah-wah clean guitar, bright string hits, four-on-the-floor drums, energetic falsetto vocal, 120 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat 70s disco funk. 120 BPM, G minor, groovy dancefloor.\n\n' +
      'Vocal Details: Energetic soulful vocal in Portuguese with funky chorus harmonies.\n\n' +
      'Arrangement: Funky octave bass, wah guitar chops, orchestral disco strings, crisp four-on-the-floor beat.',
    lyricGuide: 'Disco anos 70 animado: refrão curto e dançante.',
  },
  punk: {
    bpm: 168,
    keyscale: 'E minor',
    timesignature: '4',
    tags: 'fast garage punk rock, raw power chords, driving bass, rapid snare drums, shouted energetic male vocal, 168 BPM',
    minimaxCaption:
      'Global Metadata: Fast rebellious punk rock. 168 BPM, E minor, raw high energy.\n\n' +
      'Vocal Details: Raw shouted male punk vocal singing fast in Portuguese with gang chorus shouts.\n\n' +
      'Arrangement: Buzzsaw electric guitar power chords, fast pounding punk drums, driving bass.',
    lyricGuide: 'Punk rápido e revoltado: frases bem curtas de 4 a 6 palavras e refrão pra gritar junto.',
  },
  grunge: {
    bpm: 112,
    keyscale: 'E minor',
    timesignature: '4',
    tags: '90s grunge rock, sludgy fuzz electric guitars, heavy bassline, loud acoustic drums, angsty raspy male vocal, quiet-loud dynamics, 112 BPM',
    minimaxCaption:
      'Global Metadata: 90s Seattle grunge rock. 112 BPM, E minor, sludgy and sarcastic.\n\n' +
      'Vocal Details: Raspy angsty male vocal in Portuguese with explosive screaming chorus.\n\n' +
      'Arrangement: Clean moody verse guitar exploding into heavy distorted chorus riffs.',
    lyricGuide: 'Grunge anos 90: sarcasmo existencial e melancólico sobre o tema.',
  },
  ska: {
    bpm: 148,
    keyscale: 'C major',
    timesignature: '4',
    tags: 'upbeat ska punk, clean upstroke guitar skank, bright brass horns trumpet trombone, walking bassline, fast energetic drums, cheerful male vocal, 148 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat brass ska. 148 BPM, C major, energetic party mood.\n\n' +
      'Vocal Details: Upbeat cheerful vocal in Portuguese with lively horn chorus.\n\n' +
      'Arrangement: Offbeat skank guitar, bright trumpet and trombone hooks, walking bass, bouncy drums.',
    lyricGuide: 'Ska animado com metais: refrão curto e divertido.',
  },
  blues: {
    bpm: 76,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'classic 12-bar electric blues, expressive bending electric guitar licks, upright bass, brushed shuffle drums, warm organ, soulful raspy vocal, 76 BPM',
    minimaxCaption:
      'Global Metadata: Classic smoky bar blues shuffle. 76 BPM, A minor, soulful and ironic.\n\n' +
      'Vocal Details: Deep raspy soulful male vocal singing in Portuguese with call-and-response guitar.\n\n' +
      'Arrangement: Bluesy clean tube guitar solos, Hammond organ swells, lazy shuffle drums, walking bass.',
    lyricGuide: 'Blues de bar esfumaçado: lamente o tema como uma desgraça poética.',
  },
  jazz: {
    bpm: 118,
    keyscale: 'F major',
    timesignature: '4',
    tags: 'swing jazz quartet, warm acoustic grand piano, walking upright bass, brushed ride cymbal drums, smooth tenor saxophone, crooner vocal, 118 BPM',
    minimaxCaption:
      'Global Metadata: Classic swing jazz club. 118 BPM, F major, sophisticated and cheeky.\n\n' +
      'Vocal Details: Smooth crooner vocal singing playfully in Portuguese.\n\n' +
      'Arrangement: Walking upright bass, jazz piano comping, tenor sax fills, swinging brushed drums.',
    lyricGuide: 'Jazz elegante e irônico: trate o tema com classe de clube noturno.',
  },
  country: {
    bpm: 108,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'classic American country rock, twangy telecaster electric guitar, acoustic strumming, pedal steel, fiddle, steady drums, warm male vocal, 108 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat outlaw country. 108 BPM, G major, dusty barroom swagger.\n\n' +
      'Vocal Details: Warm baritone male vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Acoustic rhythm guitar, twangy electric riffs, pedal steel glides, steady snare train beat.',
    lyricGuide: 'Country de estrada/saloon: ritmo firme e refrão aberto.',
  },
  gospel: {
    bpm: 86,
    keyscale: 'C major',
    timesignature: '4',
    tags: 'uplifting soulful gospel choir, grand piano, Hammond B3 organ, warm bass, tambourine, powerful lead vocal with huge choir harmonies, 86 BPM',
    minimaxCaption:
      'Global Metadata: Powerful soulful gospel anthem. 86 BPM, C major, dramatic and theatrical.\n\n' +
      'Vocal Details: Soaring soulful lead vocal in Portuguese backed by a rich choir.\n\n' +
      'Arrangement: Grand piano chords, Hammond B3 organ swells, steady drums, tambourine, explosive choir chorus.',
    lyricGuide: 'Gospel dramático paródia: peça "salvação" ou "milagre" para o tema.',
  },
  'k-pop': {
    bpm: 124,
    keyscale: 'F minor',
    timesignature: '4',
    tags: 'modern energetic K-pop dance pop, polished glossy synths, punchy electronic beat, crisp rap verse, catchy multi-layered pop chorus, 124 BPM',
    minimaxCaption:
      'Global Metadata: High-energy K-pop idol dance track. 124 BPM, F minor, bright and hyper-polished.\n\n' +
      'Vocal Details: Crisp idol vocals in Portuguese with punchy pre-chorus and catchy group hook.\n\n' +
      'Arrangement: Glossy synth leads, heavy club bass, tight electronic drums, dynamic drop.',
    lyricGuide: 'Pop dançante super chiclete com refrão curto repetido.',
  },
  opera: {
    bpm: 80,
    keyscale: 'D minor',
    timesignature: '4',
    tags: 'dramatic classical opera aria, full symphony orchestra strings, brass horns, timpani, dramatic operatic tenor and soprano vocals, 80 BPM',
    minimaxCaption:
      'Global Metadata: Grand dramatic classical opera. 80 BPM, D minor, theatrical and absurdly epic.\n\n' +
      'Vocal Details: Powerful operatic tenor vocal singing dramatically in Portuguese with rich vibrato.\n\n' +
      'Arrangement: Full sweeping orchestral strings, booming timpani, brass fanfares.',
    lyricGuide: 'Ópera trágica exagerada: transforme o tema em tragédia grega.',
  },
  phonk: {
    bpm: 138,
    keyscale: 'C minor',
    timesignature: '4',
    tags: 'aggressive drift phonk, distorted Memphis cowbell melody, heavy distorted 808 bass, fast trap hi-hats, dark rhythmic vocal, 138 BPM',
    minimaxCaption:
      'Global Metadata: Dark aggressive drift phonk. 138 BPM, C minor, intense hype energy.\n\n' +
      'Vocal Details: Dark low-pitched rhythmic vocal in Portuguese.\n\n' +
      'Arrangement: Iconic 808 cowbell lead riff, distorted booming sub bass, crisp fast trap drums.',
    lyricGuide: 'Phonk agressivo: frases curtas e secas com rimas fortes.',
  },
  soul: {
    bpm: 92,
    keyscale: 'Eb major',
    timesignature: '4',
    tags: 'classic 60s Motown soul, warm Rhodes, clean funky guitar, brass horn stabs, groovy bassline, passionate soulful vocal with backing harmonies, 92 BPM',
    minimaxCaption:
      'Global Metadata: Warm vintage Motown soul groove. 92 BPM, Eb major, classy and soulful.\n\n' +
      'Vocal Details: Expressive soulful vocal in Portuguese with sweet call-and-response harmonies.\n\n' +
      'Arrangement: Groovy pocket drums, warm bassline, crisp horn section hits, vintage electric piano.',
    lyricGuide: 'Soul clássico cheio de groove e refrão emotivo.',
  },
  'r&b': {
    bpm: 88,
    keyscale: 'Bb minor',
    timesignature: '4',
    tags: 'smooth modern R&B, warm lush synth pads, deep sub bass, crisp finger snaps and trap-lite drums, silky melismatic vocal, 88 BPM',
    minimaxCaption:
      'Global Metadata: Smooth modern R&B slow jam. 88 BPM, Bb minor, silky late-night vibe.\n\n' +
      'Vocal Details: Smooth intimate vocal in Portuguese with lush layered harmonies.\n\n' +
      'Arrangement: Lush Rhodes and synth pads, deep round bass, crisp minimal R&B drums.',
    lyricGuide: 'R&B envolvente e irônico com versos suaves.',
  },
  indie: {
    bpm: 120,
    keyscale: 'A major',
    timesignature: '4',
    tags: 'upbeat indie rock pop, jangly chorus clean electric guitars, warm synth pad, punchy live drums, melodic relaxed vocal, 120 BPM',
    minimaxCaption:
      'Global Metadata: Bright upbeat indie rock. 120 BPM, A major, nostalgic summer mood.\n\n' +
      'Vocal Details: Laid-back melodic vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Jangly reverbed guitars, driving melodic bass, crisp indie drums.',
    lyricGuide: 'Indie leve e sarcástico sobre a vida cotidiana.',
  },
  folk: {
    bpm: 106,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'warm acoustic indie folk, fingerpicked acoustic guitar, mandolin, warm upright bass, tambourine, heartfelt vocal harmonies, 106 BPM',
    minimaxCaption:
      'Global Metadata: Warm acoustic storytelling folk. 106 BPM, G major, campfire feel.\n\n' +
      'Vocal Details: Clear warm storytelling vocal in Portuguese with cozy group harmonies.\n\n' +
      'Arrangement: Acoustic guitars, mandolin fills, upright bass, soft foot-stomp percussion.',
    lyricGuide: 'Folk acústico contando o tema como um conto popular.',
  },
  drill: {
    bpm: 142,
    keyscale: 'F minor',
    timesignature: '4',
    tags: 'dark UK/Brazilian drill hip hop, sliding 808 sub bass, syncopated crisp hi-hats, ominous piano loop, hard rhythmic rap vocal, 142 BPM',
    minimaxCaption:
      'Global Metadata: Hard dark drill rap. 142 BPM, F minor, tense street energy.\n\n' +
      'Vocal Details: Sharp aggressive rap flow in Portuguese with tight rhythmic cadence.\n\n' +
      'Arrangement: Heavy gliding 808 bass, syncopated drill snare and hi-hats, dark minor piano.',
    lyricGuide: 'Drill pesado: rimas afiadas e versos diretos no beat.',
  },
  bolero: {
    bpm: 78,
    keyscale: 'D minor',
    timesignature: '4',
    tags: 'classic romantic Latin bolero, warm nylon guitar requinto, lush strings, soft maracas and bongos, dramatic crooner vocal, 78 BPM',
    minimaxCaption:
      'Global Metadata: Classic dramatic Latin bolero. 78 BPM, D minor, vintage romantic bar.\n\n' +
      'Vocal Details: Dramatic passionate male crooner singing clearly in Portuguese.\n\n' +
      'Arrangement: Expressive nylon guitar melodies, lush vintage strings, gentle bongos and maracas.',
    lyricGuide: 'Bolero romântico exagerado pra zoar drama ou saudade falsa.',
  },
  tango: {
    bpm: 112,
    keyscale: 'C minor',
    timesignature: '4',
    tags: 'dramatic Argentine tango, passionate bandoneon accordion, staccato violin strings, grand piano, upright bass, theatrical vocal, 112 BPM',
    minimaxCaption:
      'Global Metadata: Passionate dramatic tango. 112 BPM, C minor, sharp theatrical tension.\n\n' +
      'Vocal Details: Intense dramatic vocal singing in Portuguese.\n\n' +
      'Arrangement: Expressive bandoneon, staccato string section, dramatic piano chords.',
    lyricGuide: 'Tango teatral cheio de intriga e dramaticidade.',
  },
  valsa: {
    bpm: 96,
    keyscale: 'G major',
    timesignature: '3',
    tags: 'graceful classic waltz in 3/4 time, warm piano, acoustic strings, accordion, clear melodic storytelling vocal, 96 BPM',
    minimaxCaption:
      'Global Metadata: Graceful 3/4 waltz. 96 BPM, G major, ironic ballroom elegance.\n\n' +
      'Vocal Details: Clear theatrical vocal singing smoothly in Portuguese.\n\n' +
      'Arrangement: Classic 1-2-3 waltz rhythm with piano, strings, and gentle accordion.',
    lyricGuide: 'Valsa em compasso 3/4: cadência elegante e zoeira refinada.',
  },
  salsa: {
    bpm: 136,
    keyscale: 'C major',
    timesignature: '4',
    tags: 'energetic Latin salsa, bright brass trumpets and trombones, syncopated piano montuno, congas, timbales, cowbell, festive male vocal, 136 BPM',
    minimaxCaption:
      'Global Metadata: Festive energetic Latin salsa. 136 BPM, C major, vibrant dancehall.\n\n' +
      'Vocal Details: Lively expressive male vocal in Portuguese with call-and-response chorus.\n\n' +
      'Arrangement: Piano montuno, punchy horn section, congas, timbales, cowbell, tumbao bass.',
    lyricGuide: 'Salsa dançante e animada com refrão de coro.',
  },
  cumbia: {
    bpm: 100,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'festive Latin cumbia, catchy accordion riff, guiro scraper percussion, bouncy bassline, upbeat drums, cheerful vocal, 100 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat Latin cumbia. 100 BPM, A minor, playful party groove.\n\n' +
      'Vocal Details: Cheerful melodic vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Bouncy cumbia bass, bright accordion melody, crisp guiro and congas.',
    lyricGuide: 'Cumbia animada e bem humorada com refrão chiclete.',
  },
  reggaeton: {
    bpm: 96,
    keyscale: 'G minor',
    timesignature: '4',
    tags: 'modern Latin reggaeton, heavy dembow drum beat, deep sub bass, bright tropical pluck synth, rhythmic melodic male vocal, 96 BPM',
    minimaxCaption:
      'Global Metadata: Modern catchy reggaeton. 96 BPM, G minor, sunny club groove.\n\n' +
      'Vocal Details: Rhythmic melodic vocal in Portuguese with catchy hook.\n\n' +
      'Arrangement: Classic dembow kick-snare pattern, warm tropical synths, sub bass.',
    lyricGuide: 'Reggaeton dançante com frases curtas e refrão pegajoso.',
  },
  lambada: {
    bpm: 132,
    keyscale: 'G major',
    timesignature: '4',
    tags: '80s Brazilian lambada, bright tropical guitar and sax melody, driving Caribbean zouk percussion, bouncy synth bass, festive vocal, 132 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat classic Brazilian lambada. 132 BPM, G major, vibrant tropical dance.\n\n' +
      'Vocal Details: Cheerful energetic Brazilian vocal singing in Portuguese.\n\n' +
      'Arrangement: Bright tropical electric guitar, brassy synth/sax lead, fast lively lambada beat.',
    lyricGuide: 'Lambada animada anos 80/90 com refrão fácil e divertido.',
  },
  carimbo: {
    bpm: 130,
    keyscale: 'C major',
    timesignature: '2',
    tags: 'Brazilian Paraense carimbo, wooden curimbo hand drums, maracas, flute, banjo, energetic regional Brazilian vocal, 130 BPM',
    minimaxCaption:
      'Global Metadata: Traditional Northern Brazilian carimbo. 130 BPM, C major, joyful folk dance.\n\n' +
      'Vocal Details: Joyful expressive Brazilian vocal in Portuguese with lively chorus.\n\n' +
      'Arrangement: Driving wooden curimbo drums, maracas, lively banjo and flute melodies.',
    lyricGuide: 'Carimbó paraense animado e folclórico com refrão em coro.',
  },
  maracatu: {
    bpm: 105,
    keyscale: 'D minor',
    timesignature: '4',
    tags: 'Brazilian Pernambuco maracatu, thunderous alfaia bass drums, gongue cowbell, caixa snare, powerful choral chant vocal, 105 BPM',
    minimaxCaption:
      'Global Metadata: Powerful Brazilian maracatu groove. 105 BPM, D minor, heavy tribal percussion.\n\n' +
      'Vocal Details: Strong commanding Brazilian vocal with powerful group chant chorus.\n\n' +
      'Arrangement: Deep alfaia drums, crisp caixa, metallic gongue bell, intense rhythmic pulse.',
    lyricGuide: 'Maracatu percussivo forte com versos ritmados e coro potente.',
  },
  choro: {
    bpm: 112,
    keyscale: 'C major',
    timesignature: '2',
    tags: 'Brazilian chorinho, virtuoso bandolim mandolin, 7-string acoustic nylon guitar, cavaquinho, crisp pandeiro, playful vocal, 112 BPM',
    minimaxCaption:
      'Global Metadata: Traditional Brazilian choro. 112 BPM, C major, playful acoustic virtuosity.\n\n' +
      'Vocal Details: Playful witty Brazilian vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Fast bandolim and flute runs, 7-string guitar basslines, cavaquinho and pandeiro.',
    lyricGuide: 'Chorinho malandro e rápido com humor inteligente.',
  },
  axe: {
    bpm: 138,
    keyscale: 'G major',
    timesignature: '4',
    tags: 'Brazilian Bahia axe music, festive trio eletrico brass horns, timbau and surdo percussion, upbeat electric guitar, crowd party vocal, 138 BPM',
    minimaxCaption:
      'Global Metadata: High-energy Bahia axe carnival. 138 BPM, G major, explosive street party.\n\n' +
      'Vocal Details: Energetic celebratory Brazilian vocal with massive crowd chorus.\n\n' +
      'Arrangement: Driving timbau and surdo drums, punchy brass section, upbeat clean guitar.',
    lyricGuide: 'Axé de trio elétrico: energia lá em cima e refrão pra todo mundo pular.',
  },
  house: {
    bpm: 124,
    keyscale: 'A minor',
    timesignature: '4',
    tags: 'groovy club house music, four-on-the-floor kick, soulful piano chords, bouncy bassline, crisp hi-hats, catchy vocal hook, 124 BPM',
    minimaxCaption:
      'Global Metadata: Groovy uplifting club house. 124 BPM, A minor, energetic dancefloor.\n\n' +
      'Vocal Details: Crisp soulful vocal hook singing repeated catchy phrases in Portuguese.\n\n' +
      'Arrangement: Punchy house kick, bright piano chords, bouncy synth bass, crisp percussion.',
    lyricGuide: 'House music: frases bem curtas e refrão repetitivo.',
  },
  techno: {
    bpm: 136,
    keyscale: 'C minor',
    timesignature: '4',
    tags: 'driving peak-time techno, pounding four-on-the-floor kick, rolling acid bass, hypnotic dark synth arpeggio, rhythmic vocal chant, 136 BPM',
    minimaxCaption:
      'Global Metadata: Driving dark club techno. 136 BPM, C minor, relentless hypnotic pulse.\n\n' +
      'Vocal Details: Short rhythmic deadpan vocal phrases in Portuguese.\n\n' +
      'Arrangement: Pounding techno kick, rolling sub bass, acid synth sequences, crisp hats.',
    lyricGuide: 'Techno minimalista: frases bem curtas e hipnóticas.',
  },
  trance: {
    bpm: 138,
    keyscale: 'F minor',
    timesignature: '4',
    tags: 'euphoric uplifting trance, driving 138 BPM kick, lush supersaw synth pads, soaring arpeggiated melody, emotional vocal, 138 BPM',
    minimaxCaption:
      'Global Metadata: Euphoric uplifting trance. 138 BPM, F minor, soaring festival anthem.\n\n' +
      'Vocal Details: Soaring emotional vocal singing clearly in Portuguese.\n\n' +
      'Arrangement: Lush atmospheric breakdown, euphoric supersaw drop, rolling trance bassline.',
    lyricGuide: 'Trance eufórico: versos curtos de grande impacto emocional (irônico).',
  },
  dubstep: {
    bpm: 140,
    keyscale: 'E minor',
    timesignature: '4',
    tags: 'heavy melodic dubstep, half-time slamming drums, growling wobble bass drop, cinematic synth build, intense vocal, 140 BPM',
    minimaxCaption:
      'Global Metadata: Heavy dubstep bass drop. 140 BPM, E minor, aggressive electronic.\n\n' +
      'Vocal Details: Intense dramatic vocal in Portuguese building into heavy bass drop.\n\n' +
      'Arrangement: Atmospheric build-up, slamming half-time snare, heavy modulated wobble bass.',
    lyricGuide: 'Dubstep pesado: frases curtas antes do drop.',
  },
  synthwave: {
    bpm: 114,
    keyscale: 'A minor',
    timesignature: '4',
    tags: '80s retro synthwave outrun, warm analog Juno synth pads, arpeggiated bassline, gated reverb snare drums, nostalgic vocal, 114 BPM',
    minimaxCaption:
      'Global Metadata: 80s neon synthwave. 114 BPM, A minor, retro cinematic night drive.\n\n' +
      'Vocal Details: Smooth nostalgic 80s vocal singing in Portuguese.\n\n' +
      'Arrangement: Analog synth arpeggios, big gated-reverb snare, pulsing retro bass.',
    lyricGuide: 'Synthwave anos 80 nostálgico e sarcástico.',
  },
  'musica classica': {
    bpm: 90,
    keyscale: 'C major',
    timesignature: '4',
    tags: 'grand classical symphony orchestra, sweeping violins, cellos, woodwinds, French horns, dramatic choir vocal, 90 BPM',
    minimaxCaption:
      'Global Metadata: Grand classical orchestral piece. 90 BPM, C major, dramatic and majestic.\n\n' +
      'Vocal Details: Theatrical choral vocal singing in Portuguese.\n\n' +
      'Arrangement: Full string orchestra, woodwind melodies, dramatic brass and timpani.',
    lyricGuide: 'Estilo clássico majestoso: trate o tema como acontecimento histórico.',
  },
  anime: {
    bpm: 172,
    keyscale: 'E minor',
    timesignature: '4',
    tags: 'high-energy anime opening J-rock, fast melodic electric guitars, bright piano, driving double-time drums, passionate energetic vocal, 172 BPM',
    minimaxCaption:
      'Global Metadata: Hyper-energetic anime opening J-rock. 172 BPM, E minor, heroic and dramatic.\n\n' +
      'Vocal Details: Passionate high-energy vocal singing in Portuguese with explosive chorus.\n\n' +
      'Arrangement: Fast melodic lead guitars, anime piano runs, driving J-rock drums and bass.',
    lyricGuide: 'Abertura de anime épica: exagere o tema como uma batalha de shonen.',
  },
  jingle: {
    bpm: 124,
    keyscale: 'C major',
    timesignature: '4',
    durationSec: 22,
    isJingle: true,
    tags: 'upbeat commercial radio jingle, bright acoustic guitar, glockenspiel bell, crisp hand claps, cheerful pop brass, enthusiastic Brazilian choir vocals, catchy advertising hook, 124 BPM',
    minimaxCaption:
      'Global Metadata: Upbeat commercial TV and radio advertising jingle. 124 BPM, C major, bright, cheerful and ultra-catchy.\n\n' +
      'Vocal Details: Enthusiastic Brazilian lead vocal and cheerful commercial choir singing clearly in Portuguese, smiling energetic delivery, memorable brand hook.\n\n' +
      'Arrangement: Bright acoustic guitar strumming, crisp glockenspiel bell melody, snappy hand claps, bouncy bass, warm pop brass stabs, punchy ending.',
    lyricGuide: 'Jingle publicitário curto (22s): slogan chiclete repetindo o nome, a marca ou o slogan pedido para grudar na cabeça.',
  },
};

const STYLE_ALIASES = {
  'sertanejo universitario': 'sertanejo',
  'sertanejo universitário': 'sertanejo',
  'hip hop': 'rap',
  'funk melody': 'funk',
  'heavy metal': 'metal',
  'rock and roll': 'rock',
  'musica gaucha': 'vaneira',
  'música gaúcha': 'vaneira',
  vanera: 'vaneira',
  vaneirao: 'vaneira',
  vaneirão: 'vaneira',
  vanerao: 'vaneira',
  vanerão: 'vaneira',
  gaucha: 'vaneira',
  gaúcha: 'vaneira',
  chamame: 'xote',
  chamamé: 'xote',
  forró: 'forro',
  eletrônica: 'eletronica',
  edm: 'eletronica',
  lofi: 'lo-fi',
  tecnobrega: 'brega funk',
  kpop: 'k-pop',
  'j-pop': 'k-pop',
  'j-rock': 'anime',
  rnb: 'r&b',
  axé: 'axe',
  modão: 'modao',
  baião: 'baiao',
  frevo: 'marchinha',
  carimbó: 'carimbo',
  ópera: 'opera',
  chorinho: 'choro',
  'música clássica': 'musica classica',
  classica: 'musica classica',
  clássica: 'musica classica',
  'trilha sonora': 'musica classica',
  epico: 'musica classica',
  épico: 'musica classica',
  'jingle comercial': 'jingle',
  vinheta: 'jingle',
  comercial: 'jingle',
  propaganda: 'jingle',
};

const KNOWN_STYLES = [...new Set([...Object.keys(STYLE_PROFILES), ...Object.keys(STYLE_ALIASES)])];

const RANDOM_STYLES = ['pagode', 'funk', 'sertanejo', 'piseiro', 'brega', 'rock', 'rap'];

// Estilos que também são palavras comuns: no FIM da frase não decidem o estilo sozinhos
// ("...perdeu o emprego no comercial" não é jingle, "frango com salsa" não é salsa).
// Nesses casos a IA lê o pedido inteiro e escolhe (inferStyle). No início da frase continuam valendo.
const AMBIGUOUS_END_STYLES = new Set(
  ['comercial', 'propaganda', 'vinheta', 'epico', 'classica', 'gaucha', 'choro', 'disco', 'salsa', 'metal', 'brega', 'anime', 'trilha sonora']
);

function normStyle(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getStyleProfile(style) {
  const key = normStyle(style);
  const aliasTarget = STYLE_ALIASES[key] || STYLE_ALIASES[String(style || '').toLowerCase().trim()];
  let p = STYLE_PROFILES[key] || (aliasTarget && STYLE_PROFILES[aliasTarget]);
  if (p && p.aliasOf) p = STYLE_PROFILES[p.aliasOf];
  if (p) return p;

  return {
    bpm: 112,
    keyscale: 'C major',
    timesignature: '4',
    tags: `${style}, Brazilian popular music, expressive lead vocal in Portuguese, crisp percussion, groovy bass, catchy chorus`,
    minimaxCaption:
      `Global Metadata: ${style}, upbeat catchy production. 112 BPM, C major, energetic mood.\n\n` +
      'Vocal Details: Expressive Brazilian lead vocal singing clearly in Portuguese with lively chorus.\n\n' +
      'Arrangement: Full band arrangement fitting the style, tight verse and catchy chorus.',
    lyricGuide: `Estilo ${style}: versos curtos de 5 a 8 palavras, rimas exatas e refrão fácil de cantar.`,
  };
}

function resolveMusicModel(requested) {
  const m = normStyle(requested || config.musica.model || 'acestep-xl');
  if (m === 'minimax' || m === 'hq' || m === 'pro' || m === 'qualidade') return 'minimax';
  if (m === 'acestep-aio' || m === 'aio') return 'acestep-aio';
  return 'acestep-xl';
}

function parseStyleAndTheme(rawArg) {
  const text = String(rawArg || '').trim();
  if (!text) {
    return {
      style: RANDOM_STYLES[Math.floor(Math.random() * RANDOM_STYLES.length)],
      theme: '',
    };
  }
  const lowerNorm = normStyle(text);
  const sorted = [...KNOWN_STYLES].sort((a, b) => b.length - a.length);

  // 1) Estilo no início: "!musica vanera <tema>" ou "!musica sertanejo universitario <tema>"
  for (const st of sorted) {
    const stNorm = normStyle(st);
    if (lowerNorm === stNorm) return { style: text, theme: '' };
    if (lowerNorm.startsWith(stNorm + ' ')) {
      return {
        style: text.slice(0, st.length).trim(),
        theme: text.slice(st.length).trim(),
      };
    }
  }

  // 2) Pedido explícito no meio/fim: "... no estilo <estilo>" ou "... estilo <estilo>".
  //    Estilo conhecido vale com os dois; nome livre ("no estilo Mr Catra") só depois de
  //    "no/num/ao/em estilo" e com até 4 palavras: "sobre o estilo de vida do João" é tema.
  const explicitMatch = /(?:^|\s)(?:(no|num|ao|em)\s+)?estilo\s+([^,.;!?]+)$/i.exec(text);
  if (explicitMatch) {
    const explicitStyle = explicitMatch[2].trim();
    const restTheme = text.slice(0, explicitMatch.index).trim();
    const known = KNOWN_STYLES.some((st) => normStyle(st) === normStyle(explicitStyle));
    const freeForm = Boolean(explicitMatch[1]) && explicitStyle.split(/\s+/).length <= 4;
    if (explicitStyle && (known || freeForm)) return { style: explicitStyle, theme: restTheme };
  }

  // 3) Estilo conhecido no final da frase: "!musica <tema> vaneira"
  for (const st of sorted) {
    const stNorm = normStyle(st);
    if (AMBIGUOUS_END_STYLES.has(stNorm)) continue;
    if (lowerNorm.endsWith(' ' + stNorm)) {
      return {
        style: text.slice(text.length - st.length).trim(),
        theme: text.slice(0, text.length - st.length).trim(),
      };
    }
  }

  // Sem estilo no começo/fim: quem escolhe é a IA, lendo o pedido inteiro (inferStyle).
  // Antes era sorteado — "faça um jingle para..." virava rap e "Natal por Mr Catra" virava sertanejo.
  return { style: null, theme: text };
}

/** Estilo sorteado (música sem tema, feita sobre a conversa do dia). */
function randomStyle() {
  return RANDOM_STYLES[Math.floor(Math.random() * RANDOM_STYLES.length)];
}

/** Estilos com perfil de som próprio (os que a IA pode escolher). */
const AI_STYLE_CHOICES = Object.keys(STYLE_PROFILES).filter((k) => !STYLE_PROFILES[k].aliasOf);

/**
 * Escolhe o estilo a partir do pedido inteiro (gênero citado no meio da frase, artistas,
 * clima do tema). Rápido: sem raciocínio. Se a IA falhar, sorteia como antes.
 */
async function inferStyle(request) {
  try {
    const raw = await askAI(`Pedido: "${request}"`, {
      systemPrompt:
        'Escolha o estilo musical de uma música pedida num grupo de WhatsApp. ' +
        'Se o pedido citar um gênero (ex.: "faça um jingle", "em ritmo de forró"), use-o. ' +
        'Se citar artistas ou músicas famosas, use o gênero deles (ex.: MC ou funkeiro → funk; dupla sertaneja → sertanejo). ' +
        'Se não citar nada, escolha o estilo que combina com o tema. ' +
        `Responda SOMENTE com um destes estilos, exatamente como escrito: ${AI_STYLE_CHOICES.join(', ')}`,
      search: false,
      reasoningEffort: 'none',
      maxTokens: 30,
      maxRetries: 1,
    });
    const answer = normStyle(String(raw || '').replace(/["'.]/g, ''));
    const found = AI_STYLE_CHOICES.find((st) => normStyle(st) === answer);
    if (found) return found;
  } catch (err) {
    console.log(`⚠️  !Musica: não consegui escolher o estilo pela IA (${err.message}) — sorteando`);
  }
  return RANDOM_STYLES[Math.floor(Math.random() * RANDOM_STYLES.length)];
}

/** Lê o JSON da IA, que às vezes quebra a linha de verdade dentro do texto ou esquece a chave do fim. */
function parseLooseJson(raw) {
  const end = raw.lastIndexOf('}');
  const text = end > 0 ? raw.slice(0, end + 1) : raw;
  try {
    return JSON.parse(text);
  } catch {
    const inStrings = text.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (str) =>
      str.replace(/\r?\n/g, '\\n').replace(/\t/g, ' ')
    );
    try {
      return JSON.parse(inStrings);
    } catch {
      return JSON.parse(`${inStrings}}`); // esqueceu de fechar a chave
    }
  }
}

/** Extrai { title, lyrics } da resposta da IA e combina com o perfil sonoro curado do gênero. */
function parseMusicaAI(raw, fallbackStyle, fallbackTheme) {
  const profile = getStyleProfile(fallbackStyle);
  let text = String(raw || '').trim().replace(/```[a-zA-Z]*/g, '').trim();
  const first = text.indexOf('{');
  if (first !== -1) {
    try {
      const obj = parseLooseJson(text.slice(first));
      const title = String(obj.title || obj.titulo || '').trim();
      const lyrics = String(obj.lyrics || obj.letra || '').trim();
      if (lyrics) {
        return {
          title: title || `Hino de ${fallbackStyle}`,
          idea: String(obj.ideia || '').trim(),
          tags: profile.tags,
          caption: profile.minimaxCaption,
          bpm: profile.bpm,
          keyscale: profile.keyscale,
          timesignature: profile.timesignature,
          durationSec: profile.durationSec || null,
          isJingle: Boolean(profile.isJingle),
          lyrics,
        };
      }
    } catch {}
  }

  // fallback: true → a IA respondeu fora do formato; quem chama tenta de novo em vez de usar esta letra
  return {
    fallback: true,
    title: `Resenha de ${fallbackStyle}`,
    tags: profile.tags,
    caption: profile.minimaxCaption,
    bpm: profile.bpm,
    keyscale: profile.keyscale,
    timesignature: profile.timesignature,
    durationSec: profile.durationSec || null,
    isJingle: Boolean(profile.isJingle),
    lyrics:
      `[Verse]\n${fallbackTheme || 'Segunda-feira e ninguém quer trabalhar'}\n` +
      'Só tem desculpa no grupo do celular\n' +
      '[Chorus]\nDeixa pra amanhã, que hoje ninguém vai fazer\n' +
      'Bota a cerveja pra gelar até anoitecer',
  };
}

/** Marca o fim para o ACE-Step: sem isso, ele corre com a letra ou engole versos. Só vai no áudio, não na letra do grupo. */
const withEnding = (song) => (song.isJingle || /\[outro/i.test(song.lyrics) ? song.lyrics : `${song.lyrics.trim()}\n\n[Outro]`);

function buildAceStepXLWorkflow({ song, duration, seed }) {
  const wf = comfy.loadWorkflow('ace_step_1_5_xl_turbo.json');
  wf['94'].inputs.tags = song.tags;
  wf['94'].inputs.lyrics = withEnding(song);
  wf['94'].inputs.language = 'pt';
  wf['94'].inputs.bpm = song.bpm;
  wf['94'].inputs.keyscale = song.keyscale || 'C major';
  wf['94'].inputs.timesignature = song.timesignature || '4';
  wf['94'].inputs.cfg_scale = 2.5;
  wf['94'].inputs.duration = duration;
  wf['98'].inputs.seconds = duration;
  wf['109'].inputs.value = seed;
  return { workflow: wf, outputNodeId: '111', timeoutMs: config.comfyui.timeoutMs };
}

function buildMinimaxWorkflow({ song, duration, seed }) {
  const wf = comfy.loadWorkflow('minimax_music_3.json');
  wf['37:13'].inputs.caption = song.caption || getStyleProfile('pop').minimaxCaption;
  wf['37:13'].inputs.lyrics = song.lyrics;
  wf['37:13'].inputs.max_duration = duration;
  wf['37:13'].inputs.cfg_scale = 2.0;
  wf['37:38'].inputs.seed = seed;
  return { workflow: wf, outputNodeId: '35', timeoutMs: config.musica.minimaxTimeoutMs };
}

function buildAceStepAIOWorkflow({ song, duration, seed }) {
  const m = config.musica;
  const wf = {
    ckpt: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: m.ckptName } },
    shift: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['ckpt', 0], shift: 3.0 } },
    pos: {
      class_type: 'TextEncodeAceStepAudio1.5',
      inputs: {
        clip: ['ckpt', 1],
        tags: song.tags,
        lyrics: withEnding(song),
        seed,
        bpm: song.bpm,
        duration,
        timesignature: song.timesignature || '4',
        language: 'pt',
        keyscale: song.keyscale || 'C major',
        generate_audio_codes: true,
        cfg_scale: 2.5,
        temperature: 0.85,
        top_p: 0.9,
        top_k: 0,
        min_p: 0,
      },
    },
    neg: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['pos', 0] } },
    latent: { class_type: 'EmptyAceStep1.5LatentAudio', inputs: { seconds: duration, batch_size: 1 } },
    k: {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: m.steps,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1.0,
        model: ['shift', 0],
        positive: ['pos', 0],
        negative: ['neg', 0],
        latent_image: ['latent', 0],
      },
    },
    dec: { class_type: 'VAEDecodeAudio', inputs: { samples: ['k', 0], vae: ['ckpt', 2] } },
    save: {
      class_type: 'SaveAudioMP3',
      inputs: { audio: ['dec', 0], filename_prefix: 'botmusica', quality: 'V0' },
    },
  };
  return { workflow: wf, outputNodeId: 'save', timeoutMs: config.comfyui.timeoutMs };
}

function safeFileSlug(s) {
  return (
    String(s || 'musica')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 40) || 'musica'
  );
}

/**
 * Com MUSICA_DURATION_SEC, diz à IA quantos versos cabem: a letra padrão (4 estrofes) é para
 * uns 60 a 100 s. '' = a estrutura padrão serve. O jingle tem letra e duração próprias.
 */
function lyricLengthHint(profile) {
  const sec = config.musica.durationSec;
  if (!sec || profile.isJingle) return '';
  if (sec < 50) {
    return `Duração: ${sec} segundos. No lugar da estrutura padrão, escreva SÓ um [Verse] de 4 versos e um [Chorus] de 4 versos.\n`;
  }
  if (sec > 100) {
    return `Duração: ${sec} segundos. Depois da estrutura padrão, acrescente um [Verse 3] de 4 versos com cenas novas e repita o [Chorus].\n`;
  }
  return '';
}

const SEC_PER_SYLLABLE = 0.52;

/** As sílabas cantadas da letra, sem as marcações: grupos de vogais, juntando a do fim de uma palavra com a do começo da outra. */
function countSyllables(lyrics) {
  return String(lyrics || '')
    .split('\n')
    .filter((l) => l.trim() && !/^\s*\[.*\]\s*$/.test(l))
    .map((l) =>
      l
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z\s]/g, '')
        .replace(/([gq])u(?=[ei])/g, '$1')
        .replace(/([aeiou])\s+h?(?=[aeiou])/g, '$1')
    )
    .reduce((n, l) => n + (l.match(/[aeiou]+/g) || []).length, 0);
}

/**
 * Duração da música: a do jingle (~22s), a fixa (MUSICA_DURATION_SEC) ou a ideal pelas
 * sílabas da letra. No MiniMax é o máximo: ele termina quando a letra acaba.
 */
function resolveSongDuration(song, isMinimax = false) {
  if (isMinimax && config.musica.minimaxMaxDurationSec) return config.musica.minimaxMaxDurationSec;
  if (song && song.durationSec) {
    return isMinimax ? Math.min(40, song.durationSec + 4) : song.durationSec;
  }
  if (config.musica.durationSec) return config.musica.durationSec;

  // Com pouco tempo, o ACE-Step engole versos inteiros; com tempo demais, a letra acaba e sobra instrumental.
  // Medido nos áudios: o canto depende das sílabas (não do número de versos). Os 20 s são a introdução e o final.
  const base = Math.min(150, Math.max(50, Math.round(20 + countSyllables(song && song.lyrics) * SEC_PER_SYLLABLE)));

  return isMinimax ? Math.min(180, base + 10) : base;
}

/** Gera o MP3 no ComfyUI com swap de memória IA de texto ↔ ComfyUI. */
async function generateSongAudio(song, { model = null } = {}) {
  await comfy.assertAvailable();

  const effectiveModel = resolveMusicModel(model);
  await unloadModel(`ComfyUI/${effectiveModel}`);

  const seed = Math.floor(Math.random() * 1e12);
  const outputPath = path.join(
    config.musica.outputDir,
    `${safeFileSlug(song.title)}-${Date.now()}.mp3`
  );
  const duration = resolveSongDuration(song, effectiveModel === 'minimax');

  let built;
  if (effectiveModel === 'minimax') {
    built = buildMinimaxWorkflow({ song, duration, seed });
  } else if (effectiveModel === 'acestep-aio') {
    built = buildAceStepAIOWorkflow({ song, duration, seed });
  } else {
    built = buildAceStepXLWorkflow({ song, duration, seed });
  }

  try {
    await comfy.runWorkflowAndDownload({
      workflow: built.workflow,
      outputField: 'audio',
      outputNodeId: built.outputNodeId,
      outputPath,
      timeoutMs: built.timeoutMs,
      modelLabel: effectiveModel,
    });
    console.log(`🎵 !Musica: áudio MP3 gerado (ComfyUI/${effectiveModel}, ${duration}s)`);
    return outputPath;
  } finally {
    await comfy.freeMemory(effectiveModel);
  }
}

function cleanOldMusicas(maxAgeMs = 24 * 60 * 60 * 1000) {
  return comfy.cleanOldFiles(config.musica.outputDir, maxAgeMs);
}

const COPIED_WORDS = 4;

/**
 * A letra cola um pedaço do pedido (4 palavras seguidas ou mais) em vários versos? Uma vez passa:
 * pode ser o slogan. Devolve o pedaço, ou null. lines: os versos, sem contar o refrão repetido.
 */
function copiedFromRequest(lines, request, normWord) {
  // sem o "Pedido do usuário (...):" do começo; o que está entre aspas é slogan, para cantar igual
  const text = String(request).replace(/^Pedido do usuário[^:]*:/, '').replace(/["“][^"”]*["”]/g, ' | ');
  const words = text.split(/\s+/).filter(Boolean);
  const sung = lines.map((l) => ` ${l.split(/\s+/).map(normWord).filter(Boolean).join(' ')} `);
  for (let i = 0; i + COPIED_WORDS <= words.length; i++) {
    const piece = words.slice(i, i + COPIED_WORDS);
    const norm = piece.map(normWord);
    if (norm.some((w) => !w)) continue;
    if (sung.filter((l) => l.includes(` ${norm.join(' ')} `)).length >= 2) return piece.join(' ');
  }
  return null;
}

/**
 * Detecta defeitos óbvios de repetição na letra:
 * - duas linhas da mesma estrofe terminando com a MESMA palavra (ex.: some/some)
 * - mesma palavra de conteúdo (>=5 letras) repetida >=4 vezes fora do 2º refrão
 * Retorna null se estiver boa, ou uma string descrevendo o problema para pedir correção.
 */
/**
 * Procura a frase do pedido colada em vários versos e a repetição que deixa a letra pobre (dispara uma reescrita).
 * Não conta como defeito: gancho repetido no refrão ("É Natal, é Natal") e palavras do próprio
 * pedido (nomes, slogan) — reescrever por causa delas fazia a IA tirar o nome da pessoa da letra.
 * onlyCopied: só a frase colada (os modelos da internet repetem palavra de propósito).
 */
function findLyricIssues(lyrics, request = '', { onlyCopied = false } = {}) {
  const normWord = (w) =>
    String(w || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const fromRequest = new Set(String(request).split(/\s+/).map(normWord).filter((w) => w.length >= 3));

  const blocks = String(lyrics || '')
    .split(/\n\s*\n|(?=\[(?:Verse|Chorus|Bridge|Outro|Intro)[^\]]*\])/i)
    .map((b) => {
      const raw = b.split('\n').map((l) => l.trim());
      return {
        isChorus: raw.some((l) => /^\[chorus/i.test(l)),
        lines: raw.filter((l) => l && !/^\[.*\]$/.test(l)),
      };
    })
    .filter((b) => b.lines.length > 0);

  for (const { isChorus, lines } of blocks) {
    if (isChorus || onlyCopied) continue;
    const ends = lines.map((l) => normWord(l.split(/\s+/).pop())).filter(Boolean);
    const seen = new Set();
    for (const w of ends) {
      if (w.length >= 2 && seen.has(w) && !fromRequest.has(w)) {
        return `a palavra "${w}" se repetiu no final de dois versos da mesma estrofe`;
      }
      seen.add(w);
    }
  }

  // Conta palavras fora de estrofes duplicadas (2º refrão)
  const seenBlocks = new Set();
  const counts = new Map();
  const uniqueLines = [];
  for (const { lines } of blocks) {
    const sig = lines.map((l) => normWord(l)).join('|');
    if (seenBlocks.has(sig)) continue;
    seenBlocks.add(sig);
    uniqueLines.push(...lines);
    for (const l of lines) {
      for (const rawW of l.split(/\s+/)) {
        const w = normWord(rawW);
        if (w.length < 5 || fromRequest.has(w)) continue;
        if (/^(gente|grupo|ninguem|todos|tudo|agora|muito|ainda|quando|sobre)$/.test(w)) continue;
        counts.set(w, (counts.get(w) || 0) + 1);
      }
    }
  }
  const copied = copiedFromRequest(uniqueLines, request, normWord);
  if (copied) return `a frase do pedido ("${copied}") foi colada em vários versos, em vez de virar história`;
  if (onlyCopied) return null;
  for (const [w, n] of counts.entries()) {
    if (n >= 4) {
      return `a palavra "${w}" foi repetida ${n} vezes na letra`;
    }
  }
  return null;
}

module.exports = {
  getStyleProfile,
  resolveMusicModel,
  resolveSongDuration,
  lyricLengthHint,
  parseStyleAndTheme,
  inferStyle,
  randomStyle,
  parseMusicaAI,
  findLyricIssues,
  generateSongAudio,
  cleanOldMusicas,
  safeFileSlug,
};
