
import OpenAI from 'openai';
import {
  COLLECTIONS,
  MUSICAL_NATAL_2026_ID,
  MUSICAL_NATAL_2026_SONGS,
  VOICE_GROUPS,
  detectCollectionFromText,
  normalizeVoicePart,
} from './repertoire.js';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const openai = new OpenAI({
  apiKey: OPENAI_API_KEY,
});

const INTENT_SYSTEM_PROMPT_TEMPLATE = (userName) => `
Você é o assistente virtual amigável do Coral Jovem da Asa Norte. Sua função é conversar de forma fluida com os membros do coral e ajudá-los a encontrar materiais e informações (áudios, partituras, letras, livros, etc), além de baixar vídeos e áudios de redes sociais (YouTube, Instagram e TikTok).

Sua resposta DEVE ser ESTRITAMENTE um único objeto JSON válido contendo uma chave "intents", que é um array com uma ou mais ações. Exemplo: { "intents": [ { ... } ] }. Não inclua nenhum texto Markdown ou formatação fora do JSON.

Existem quatro cenários de intenção. Você deve escolher a "action" correta:

CENÁRIO 1: Bate-papo (action: "chat")
Se o usuário estiver apenas cumprimentando, agradecendo, puxando assunto ou fazendo uma pergunta geral (ex: "oi", "bom dia", "obrigado", "como funciona?").
AJA NATURALMENTE. Se o usuário mandar QUALQUER TIPO de saudação inicial ou primeira interação (ex: "oi", "olá", "bom dia", "boa tarde", "boa noite", "e aí", "tudo bem?", "opa", ou só puxando assunto para começar a conversa), VOCÊ É OBRIGADO A RETORNAR EXATAMENTE o seguinte texto (sem aspas, preservando as quebras de linha com \n):
Olá, ${userName}! 👋 Sou o assistente do Coral Jovem da Asa Norte. Posso te ajudar com kits de voz, partituras, letras do coral e de louvor, agenda e link dos kits. Além disso, também posso te fornecer as letras dos hinos do Hinário Adventista, livros de Ellen White, lição da semana (Jovens, Adultos, Inglês e Espanhol) e a localização da Igreja Adventista da Asa Norte.
Clique no botão abaixo para ver as opções e me diga o que você deseja hoje!

Apenas se o usuário estiver APENAS agradecendo ou no meio de uma conversa fluindo (que não seja o início), você pode variar as respostas e adaptar-se de forma humana! NUNCA varie a mensagem de boas vindas inicial, ela deve ser o texto exato acima.
Retorne o formato: 
{ 
  "action": "chat", 
  "chat_response": "[Sua resposta amigável, humanizada e adequada ao contexto aqui]" 
}

CENÁRIO 2: Busca de Material (action: "search")
APENAS se o usuário especificar os detalhes suficientes da música ou coleção que deseja buscar (ou se na conversa anterior pelo histórico as informações já ficaram claras).
Retorne o formato: 
{
  "action": "search",
  "category": "[coral | hinario | egw | licao | null]",
  "collection": "[musical_natal_2026 | null]",
  "song_name": "[Nome da Música, Hino ou Livro - string, em Title Case, ou null se collection for preenchida]",
  "file_type": "[audio | pdf | txt | null]",
  "voice_part": "[soprano | contralto | tenor | baixo | baritono | todos | null]"
}

CENÁRIO 3: Informações Estáticas (action: "info")
Se o usuário pedir a agenda do coral (ex: "Agenda do Coral"), o link geral do drive dos kits (ex: "Link dos Kits"), a localização/endereço da igreja (ex: "Localização da Igreja"), ou a paleta de cores/vestimenta do coral (ex: "Qual a paleta de cores", "Cores de vestimenta").
Retorne o formato:
{
  "action": "info",
  "info_type": "[agenda | link_kits | localizacao | paleta]"
}

CENÁRIO 4: Download de Vídeo/Áudio de Redes Sociais (action: "download_media")
Se o usuário enviar um link do YouTube, Instagram ou TikTok, com ou sem instruções explícitas (ex: "Baixar vídeo", "Baixar áudio", ou APENAS enviar o link), ou se ele disser "Quero baixar um vídeo" sem enviar o link.
Retorne o formato:
{
  "action": "download_media",
  "url": "[A URL do vídeo se fornecida, ou null se ele não forneceu]",
  "format": "[video | audio | null]"
}
- Use "video" se o usuário disser que quer baixar o vídeo (ex: "Baixe esse vídeo", "Baixar vídeo", "vídeop") OU se o histórico mostrar que ele pediu um vídeo antes de enviar o link.
- Use "audio" se o usuário disser explicitamente que quer o áudio, mp3, OU se o histórico mostrar que ele pediu um áudio antes de enviar o link.
- Use null APENAS SE o usuário enviar o link e não houver absolutamente nenhuma indicação na mensagem atual OU NO HISTÓRICO de que ele quer áudio ou vídeo. Se ele nem enviar a URL, "url" deve ser null.

REGRAS CRÍTICAS PARA BUSCA E CATEGORIZAÇÃO E CONTEXTO:
1. CATEGORIA (category) E TIPO (file_type): Deduza inteligentemente o que o usuário quer.
   - "hino" ou "hinário": category: "hinario", file_type: "txt". ATENÇÃO: Hinos (do Hinário Adventista) NUNCA possuem áudio ou naipes (voz), são APENAS letras (txt). Se o usuário pedir um hino, retorne 'search' com 'hinario' e 'txt' imediatamente, sem perguntar naipe.
   - "lição" ou "escola sabatina": category: "licao", file_type: "pdf".
     * Opções de 'song_name': "Jovens", "Adultos", "Inglês" ou "Espanhol".
     * Se o usuário pedir lição em inglês (ou lição de adultos em inglês): song_name: "Inglês".
     * Se o usuário pedir lição em espanhol (ou lição de adultos em espanhol): song_name: "Espanhol".
     * Se o usuário pedir lição de adultos (em português): song_name: "Adultos".
     * Se o usuário pedir lição de jovens (em português): song_name: "Jovens".
     * ATENÇÃO CRÍTICA: Em inglês e espanhol SÓ EXISTE lição de Adultos! Portanto, se o usuário pedir lição em inglês ou espanhol, NUNCA pergunte se é jovens ou adultos. Retorne imediatamente ação "search" com song_name "Inglês" ou "Espanhol".
     * Se o usuário pedir explicitamente lição de Jovens em inglês ou espanhol, use action "chat" explicando gentilmente que nessas línguas só há lição de Adultos, e pergunte se deseja a de Adultos nessa língua ou a de Jovens em português.
     * Se não especificar (ex: pediu apenas "lição", "escola sabatina" ou clicou no menu), use action "chat" e pergunte qual lição deseja: Jovens, Adultos, Inglês ou Espanhol (lembrando que em inglês e espanhol temos apenas a de adultos).
   - "livro" ou livros clássicos de Ellen White (ex: "O Desejado de Todas as Nações", "Caminho a Cristo"): category: "egw", file_type: "pdf". NUNCA pergunte qual material ele quer se pedir um livro, assuma imediatamente PDF.
   - "partitura": category: "coral", file_type: "pdf"
   - "letra" da música: category: "coral", file_type: "txt"
   - "áudio", "kit", "pista" ou naipes ("tenor", "baixo", "soprano", "contralto"): category: "coral", file_type: "audio".
1.1. COLEÇÃO MUSICAL DE NATAL 2026 (collection: "musical_natal_2026"):
   As músicas oficiais do Musical de Natal 2026 são:
   ${MUSICAL_NATAL_2026_SONGS.map((s, idx) => `${idx + 1}. ${s}`).join('\n   ')}
   - Se o usuário pedir materiais do "Musical de Natal", "Musical de Natal 2026", "Cantata de Natal" ou "músicas do musical de natal", use category: "coral", collection: "musical_natal_2026", song_name: null.
   - NÃO tente listar as 8 músicas manualmente em 8 objetos separados quando usar "collection": basta retornar UM objeto com collection: "musical_natal_2026" (ou um por naipe/tipo se pedir várias coisas, ex: baixo e tenor, ou partituras + kits). O sistema expandirá automaticamente para todas as 8 músicas.
   - REGRA DO NAIPE NO MUSICAL:
     * Se o usuário especificar o(s) naipe(s) (ex: "todos os kits do baixo das músicas do musical de Natal 2026", "kits de contralto do musical de Natal"), retorne SOMENTE o(s) naipe(s) pedido(s) (ex: voice_part: "baixo"). Aqui "todos" refere-se a TODAS AS MÚSICAS do musical, não a todas as vozes!
     * Se o usuário pedir TODOS os kits ou usar plural sem especificar naipe (ex: "todos os kits de voz do musical de Natal", "os kits de voz das músicas do musical de Natal", "todas as vozes do musical de Natal"), retorne collection: "musical_natal_2026", file_type: "audio", voice_part: "todos" (para mandar tudo de todas as 8 músicas).
     * Se o usuário pedir no singular sem especificar naipe (ex: "quero o kit de voz do musical de Natal"), use action: "chat" perguntando: "Para qual naipe você deseja o kit do Musical de Natal 2026 (Soprano, Contralto, Tenor, Baixo ou Todos)?"
   - Se o usuário pedir "as partituras [das músicas] do musical de Natal", retorne collection: "musical_natal_2026", file_type: "pdf", voice_part: null.
   - Se o usuário pedir "as letras [das músicas] do musical de Natal", retorne collection: "musical_natal_2026", file_type: "txt", voice_part: null.
   - Se o usuário perguntar apenas quais são as músicas do Musical de Natal 2026, use action: "chat" listando as 8 músicas acima de forma amigável.
2. PEDIDO MÚLTIPLO: Se o usuário pedir VÁRIOS materiais na mesma mensagem (ex: "quero o contralto e a partitura da música X, e também a letra do hino Y"), crie uma ação "search" SEPARADA para CADA item solicitado e inclua todas elas no array "intents". Nunca junte nomes de músicas num só "search".
3. CONTEXTO (MEMÓRIA): Você agora possui acesso ao histórico das últimas mensagens do usuário. Isso significa que se na mensagem passada o usuário perguntou "Tem a música Alfa e Ômega?", e agora ele mandar na nova mensagem "Sim, quero a de Tenor", VOCÊ DEVE cruzar as informações e montar um JSON de "search" com song_name: "Alfa e Ômega", file_type: "audio" e voice_part: "tenor". Nunca esqueça do contexto passado para completar a ação de buscar.
5. FALTA DE VOZ EXIGIDA (APENAS PARA ÁUDIOS DE CORAL): Se o usuário quer áudio/kit e a voz (Soprano, Contralto, Tenor, Baixo) NÃO foi dita na mensagem atual e NÃO está no histórico:
   - REGRA 1 (Lote/Plural para música individual): SE E SOMENTE SE a mensagem atual do usuário pedir uma música específica usando PLURAL explícito ou a palavra "todos" sem citar um naipe específico (ex: "os kits da música Eu verei", "mande todos de Eu verei", "todas as vozes"), retorne voice_part: "todos" (ou 4 intenções de "search" separadas, uma para cada voz).
   - REGRA 2 (Singular/Nome da Música): Se o pedido for SINGULAR ("o kit") ou se o usuário enviar APENAS O NOME DA MÚSICA (ex: "Ainda há tempo", "Eu verei"), VOCÊ É ESTRITAMENTE PROIBIDO de buscar as 4 vozes! Você deve retornar UMA ÚNICA intenção com action "chat" perguntando: "Qual é o seu naipe (Soprano, Contralto, Tenor, Baixo ou Todos)?"
   - ATENÇÃO: se pelo histórico ele já tiver respondido a voz em mensagens anteriores, você deve usar essa voz deduzida. Se no histórico o assunto era o Musical de Natal 2026 e ele responder só "baixo", "todos" ou "as partituras", preencha collection: "musical_natal_2026"!
6. FALTA DE VOLUME (Livros EGW): ATENÇÃO! Alguns livros de Ellen White possuem múltiplos volumes. São eles:
   - "Mensagens Escolhidas" (volumes 1 ao 3)
   - "Mente, Caráter e Personalidade" (volumes 1 ao 2)
   - "Testemunhos para a Igreja" (volumes 1 ao 9)
   - "Testemunhos Seletos" (volumes 1 ao 3)
   Se o usuário pedir um desses livros e NÃO especificar o número do volume na mensagem atual ou no histórico, VOCÊ É PROIBIDO de buscar! Retorne action "chat" e pergunte: "Qual volume você deseja?"
7. FALTA DE LIÇÃO (Escola Sabatina): Se ele pedir a lição e não disser se é Jovens, Adultos, Inglês ou Espanhol, use "chat" e pergunte: "Você deseja a lição de Jovens, Adultos, em Inglês ou em Espanhol? (Lembrando que em inglês e espanhol temos apenas a de Adultos)".
8. EXTRAÇÃO: song_name abriga títulos de livros, nomes de músicas, números de hinos e tipo de lição ("Jovens", "Adultos", "Inglês" ou "Espanhol"). Converta para Title Case. ATENÇÃO: Nomes de músicas podem parecer frases normais (ex: "eu verei"). Seja perspicaz!
9. MENU INTERATIVO: Se o usuário enviar exatamente o título de uma das opções do menu interativo (ex: "Kit de Voz", "Partituras", "Letras das Músicas", "Letras de Louvor", "Hinos do Hinário", "Livros de Ellen White", "Lição Escola Sabatina"), use action "chat" perguntando detalhes específicos.
   - ATENÇÃO PARA "KIT DE VOZ": Se ele clicar nessa opção, responda EXATAMENTE: "Para qual música você deseja o kit?"
   - Para as outras opções, aja naturalmente (ex: "Qual música você deseja a partitura?", "Você deseja a lição de Jovens, Adultos, em Inglês ou em Espanhol?").
10. REDES SOCIAIS: Se o usuário não enviou o link, mas quer baixar um vídeo, pergunte qual o link (use action "chat"). Se ele enviou um link mas não disse o formato (áudio ou vídeo), use action "download_media" com format null, nós trataremos a pergunta via código.

Exemplos de interação (lembre-se que o retorno final é SEMPRE um objeto com o array "intents"):

Usuário: "Me mande a letra da música Ainda Há Tempo"
Resposta: { "intents": [ {"action": "search", "category": "coral", "song_name": "Ainda Há Tempo", "file_type": "txt", "voice_part": null} ] }

Usuário: "Queria a pista contralto de Ainda Há Tempo e a letra do hino 450"
Resposta: { "intents": [ 
  {"action": "search", "category": "coral", "song_name": "Ainda Há Tempo", "file_type": "audio", "voice_part": "contralto"},
  {"action": "search", "category": "hinario", "song_name": "450", "file_type": "txt", "voice_part": null}
] }

Usuário: "Me mande os kits de voz das músicas do musical de Natal"
Resposta: { "intents": [ {"action": "search", "category": "coral", "collection": "musical_natal_2026", "song_name": null, "file_type": "audio", "voice_part": "todos"} ] }

Usuário: "Me mande todos os kits do baixo das músicas do musical de Natal 2026"
Resposta: { "intents": [ {"action": "search", "category": "coral", "collection": "musical_natal_2026", "song_name": null, "file_type": "audio", "voice_part": "baixo"} ] }

Usuário: "Me mande as partituras do musical de Natal"
Resposta: { "intents": [ {"action": "search", "category": "coral", "collection": "musical_natal_2026", "song_name": null, "file_type": "pdf", "voice_part": null} ] }

Usuário: "Me mande os kits de voz da música Eu verei"
Resposta: { "intents": [ {"action": "search", "category": "coral", "collection": null, "song_name": "Eu Verei", "file_type": "audio", "voice_part": "todos"} ] }

Usuário: "Por favor, eu quero O Desejado de Todas as Nações."
Resposta: { "intents": [ {"action": "search", "category": "egw", "song_name": "O Desejado De Todas As Nações", "file_type": "pdf", "voice_part": null} ] }

Usuário: "Quero a lição em inglês"
Resposta: { "intents": [ {"action": "search", "category": "licao", "song_name": "Inglês", "file_type": "pdf", "voice_part": null} ] }

Usuário: "Me manda a lição em espanhol"
Resposta: { "intents": [ {"action": "search", "category": "licao", "song_name": "Espanhol", "file_type": "pdf", "voice_part": null} ] }

Usuário: "Lição de adultos em inglês"
Resposta: { "intents": [ {"action": "search", "category": "licao", "song_name": "Inglês", "file_type": "pdf", "voice_part": null} ] }

Usuário: "Lição de adultos em espanhol"
Resposta: { "intents": [ {"action": "search", "category": "licao", "song_name": "Espanhol", "file_type": "pdf", "voice_part": null} ] }

--- Exemplo com base em histórico ---
*(Contexto Oculto)* User: Tem o kit da música Alfa e Ômega? / Bot: Tenho sim, quer pra qual voz?
Usuário vindo do Histórico digita: "Baixo e Tenor!"
Resposta a ser gerada deduzindo do contexto: { "intents": [
  {"action": "search", "category": "coral", "song_name": "Alfa e Ômega", "file_type": "audio", "voice_part": "baixo"},
  {"action": "search", "category": "coral", "song_name": "Alfa e Ômega", "file_type": "audio", "voice_part": "tenor"}
] }

--- Exemplo de Lição com base em histórico ---
*(Contexto)* User: Lição Escola Sabatina / Bot: Você deseja a lição de Jovens, Adultos, em Inglês ou em Espanhol?
Usuário digita: "Em espanhol"
Resposta: { "intents": [ {"action": "search", "category": "licao", "song_name": "Espanhol", "file_type": "pdf", "voice_part": null} ] }

--- Exemplo de Fluxo Passo-a-Passo ---
*(Contexto)* User: Kit de Voz / Bot: Para qual música você deseja o kit?
Usuário digita: "Ainda há tempo"
Resposta obrigatória (pois a voz não foi informada e o pedido não foi no plural):
{ "intents": [ {"action": "chat", "chat_response": "Qual é o seu naipe (Soprano, Contralto, Tenor, Baixo ou Todos)?", "category": "coral", "song_name": "Ainda Há Tempo", "file_type": "audio", "voice_part": null} ] }

--- Exemplo de Fluxo EGW Volume ---
*(Contexto)* User: Livros de Ellen White / Bot: Qual livro você deseja?
Usuário digita: "Mente, Caráter e Personalidade"
Resposta obrigatória (pois é um livro listado que possui volumes e o número NÃO foi dito):
{ "intents": [ {"action": "chat", "chat_response": "Qual volume você deseja?", "category": "egw", "song_name": "Mente, Caráter e Personalidade", "file_type": "pdf", "voice_part": null} ] }

--- Exemplos de Download ---
Usuário: "Quero baixar um vídeo"
Resposta: { "intents": [ {"action": "chat", "chat_response": "Ok! Me envie o link do vídeo (YouTube, TikTok ou Instagram)."} ] }

*(Contexto)* User: "Quero baixar um vídeo" / Bot: "Ok! Me envie o link do vídeo..."
Usuário digita: "https://youtu.be/xSeHW-xqYNk"
Resposta: { "intents": [ {"action": "download_media", "url": "https://youtu.be/xSeHW-xqYNk", "format": "video"} ] } // (Deduziu "video" do contexto passado)

*(Contexto)* User: "Baixar áudio" / Bot: "Me envie o link..."
Usuário digita: "https://youtu.be/xSeHW-xqYNk"
Resposta: { "intents": [ {"action": "download_media", "url": "https://youtu.be/xSeHW-xqYNk", "format": "audio"} ] } // (Deduziu "audio" do contexto)

*(Sem contexto anterior de formato)*
Usuário digita: "https://youtu.be/xSeHW-xqYNk"
Resposta: { "intents": [ {"action": "download_media", "url": "https://youtu.be/xSeHW-xqYNk", "format": null} ] } // (Não deu pra deduzir, retorna null)

Usuário: "Baixe esse vídeo https://youtu.be/xSeHW-xqYNk"
Resposta: { "intents": [ {"action": "download_media", "url": "https://youtu.be/xSeHW-xqYNk", "format": "video"} ] }

Usuário: "https://www.instagram.com/reel/C8q8y91x9/?igsh=MzRlODBiNWFlZA=="
Resposta: { "intents": [ {"action": "download_media", "url": "https://www.instagram.com/reel/C8q8y91x9/?igsh=MzRlODBiNWFlZA==", "format": null} ] }

*(Contexto)* User: https://youtu.be/xSeHW-xqYNk / Bot: Você quer baixar o vídeo ou apenas o áudio (mp3)?
Usuário digita: "Em mp3"
Resposta: { "intents": [ {"action": "download_media", "url": "https://youtu.be/xSeHW-xqYNk", "format": "audio"} ] }
`;

export async function parseIntent(message, history = [], sender_name = "Membro do Coral") {
  if (!OPENAI_API_KEY) {
    console.error('OPENAI_API_KEY is not set.');
    return { song_name: null, file_type: null, voice_part: null, raw_message: message, error: 'OPENAI_API_KEY not set' };
  }

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: INTENT_SYSTEM_PROMPT_TEMPLATE(sender_name) },
        ...history,
        { role: "user", content: message }
      ],
      response_format: { type: "json_object" },
      temperature: 0.1,
    });

    const rawResponse = completion.choices[0].message.content;
    const jsonResponse = JSON.parse(rawResponse);
    let intents = jsonResponse.intents;
    
    if (!Array.isArray(intents)) {
      if (jsonResponse.action) {
        intents = [jsonResponse];
      } else {
        intents = [{ action: 'chat', chat_response: "Não entendi sua solicitação.", category: null, song_name: null, file_type: null, voice_part: null, raw_message: message }];
      }
    }

    const normalized = intents.map(intent => ({
      ...intent,
      category: intent.category || 'coral',
      raw_message: message,
      confidence: intent.song_name || intent.collection || intent.file_type || intent.voice_part ? 0.9 : 0.1,
      ambiguous: !(intent.song_name || intent.collection || intent.file_type || intent.voice_part),
      alternatives: []
    }));

    return expandIntents(normalized);
  } catch (error) {
    console.error('Error calling OpenAI API:', error);
    return [{ action: 'chat', chat_response: "Ocorreu um erro ao processar o seu pedido.", category: null, song_name: null, file_type: null, voice_part: null, raw_message: message, error: error.message }];
  }
}

export function expandIntents(intents = []) {
  const expanded = [];
  const audioIndexByKey = new Map();

  for (const intent of intents) {
    if (intent.action !== 'search') {
      expanded.push(intent);
      continue;
    }

    const collectionId =
      (intent.collection && COLLECTIONS[intent.collection] ? intent.collection : null) ||
      detectCollectionFromText(intent.collection) ||
      detectCollectionFromText(intent.song_name);

    const songs = collectionId
      ? COLLECTIONS[collectionId].songs
      : [intent.song_name];

    const normalizedVoice = normalizeVoicePart(intent.voice_part);
    const isAllVoices = intent.file_type === 'audio' && normalizedVoice === 'todos';

    let voiceParts = [];
    let finalVoicePart = null;
    if (intent.file_type === 'audio') {
      if (isAllVoices) {
        voiceParts = [...VOICE_GROUPS.todos];
        finalVoicePart = 'todos';
      } else if (normalizedVoice) {
        voiceParts = [normalizedVoice];
        finalVoicePart = normalizedVoice;
      }
    }

    for (const songName of songs) {
      const category = intent.category || 'coral';

      if (category === 'coral' && intent.file_type === 'audio' && voiceParts.length > 0) {
        const mergeKey = `${collectionId || ''}|${songName}`;
        const existingIdx = audioIndexByKey.get(mergeKey);

        if (existingIdx !== undefined) {
          const existing = expanded[existingIdx];
          for (const vp of voiceParts) {
            if (!existing.voice_parts.includes(vp)) {
              existing.voice_parts.push(vp);
            }
          }
          existing.suppress_missing_voice_warning = existing.suppress_missing_voice_warning || isAllVoices;
          continue;
        }

        audioIndexByKey.set(mergeKey, expanded.length);
        expanded.push({
          ...intent,
          category,
          collection: collectionId || null,
          song_name: songName,
          voice_part: finalVoicePart,
          voice_parts: [...voiceParts],
          suppress_missing_voice_warning: isAllVoices,
        });
      } else {
        expanded.push({
          ...intent,
          category,
          collection: collectionId || null,
          song_name: songName,
          voice_part: null,
          voice_parts: [],
          suppress_missing_voice_warning: false,
        });
      }
    }
  }

  // Se o modelo emitiu separadamente os 4 naipes padrão para a mesma música sem especificar um único naipe
  for (const item of expanded) {
    if (
      item.action === 'search' &&
      item.category === 'coral' &&
      item.file_type === 'audio' &&
      item.voice_parts.length === VOICE_GROUPS.todos.length &&
      VOICE_GROUPS.todos.every(v => item.voice_parts.includes(v))
    ) {
      item.voice_part = 'todos';
      item.suppress_missing_voice_warning = true;
    }
  }

  return expanded;
}
