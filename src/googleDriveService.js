import { google } from 'googleapis';
import Fuse from 'fuse.js';
import OpenAI from 'openai';
import { normalizeText } from './repertoire.js';

const GOOGLE_SERVICE_ACCOUNT_JSON = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
const GOOGLE_DRIVE_CORAL_FOLDER_ID = process.env.GOOGLE_DRIVE_CORAL_FOLDER_ID || process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
const GOOGLE_DRIVE_LOUVOR_FOLDER_ID = process.env.GOOGLE_DRIVE_LOUVOR;
const GOOGLE_DRIVE_HINARIO_FOLDER_ID = process.env.GOOGLE_DRIVE_HINARIO_FOLDER_ID;
const GOOGLE_DRIVE_EGW_FOLDER_ID = process.env.GOOGLE_DRIVE_EGW_FOLDER_ID;
const GOOGLE_DRIVE_LICAO_FOLDER_ID = process.env.GOOGLE_DRIVE_LICAO;
const GOOGLE_DRIVE_PALETA = process.env.GOOGLE_DRIVE_PALETA;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

let jwtClient;
let drive;
let openaiClient;

const DRIVE_CACHE_TTL_MS = 60 * 1000;
const driveListCache = new Map();

function normalizeMatchText(str) {
  return normalizeText(str)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesFileType(file, fileType) {
  const name = (file.name || '').toLowerCase();
  if (fileType === 'txt') return file.mimeType === 'text/plain' || name.endsWith('.txt');
  if (fileType === 'pdf') return file.mimeType === 'application/pdf' || name.endsWith('.pdf');
  if (fileType === 'audio') {
    return Boolean(file.mimeType?.startsWith('audio/') || name.match(/\.(mp3|wav|m4a|ogg|aac|flac|wma|opus)$/i));
  }
  return false;
}

function matchesVoicePart(fileName, voicePart) {
  if (!voicePart) return true;
  const normFile = normalizeMatchText(fileName);
  const normVoice = normalizeMatchText(voicePart);

  if (normVoice === 'soprano') {
    return normFile.includes('soprano') || /\bsop(\s*[12])?\b/.test(normFile);
  }
  if (normVoice === 'contralto') {
    return normFile.includes('contralto') || /\baltos?\b/.test(normFile);
  }
  if (normVoice === 'tenor') {
    return normFile.includes('tenor') || /\bten\b/.test(normFile);
  }
  if (normVoice === 'baixo') {
    return normFile.includes('baixo') || /\bbass\b/.test(normFile);
  }
  if (normVoice === 'baritono') {
    return normFile.includes('baritono');
  }
  return normFile.includes(normVoice);
}

async function listDriveFilesCached(query, fields = 'files(id, name, mimeType, webContentLink)', orderBy = undefined) {
  const cacheKey = `${query}|${fields}|${orderBy || ''}`;
  const cached = driveListCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < DRIVE_CACHE_TTL_MS) {
    return cached.files;
  }

  const params = {
    q: query,
    fields,
    pageSize: 1000,
  };
  if (orderBy) params.orderBy = orderBy;

  const res = await drive.files.list(params);
  const files = res.data.files || [];
  driveListCache.set(cacheKey, { files, timestamp: Date.now() });
  return files;
}

const STANDARD_VOICES = ['soprano', 'contralto', 'tenor', 'baixo', 'baritono'];

function filterVoiceFiles(files, fileType, voicePart) {
  if (fileType !== 'audio' || !voicePart) {
    return files;
  }
  return files.filter(file => matchesVoicePart(file.name, voicePart));
}

export function resolveRequestedVoicesFromAudioFiles(audioEntries, requestedVoices = []) {
  const byFileId = new Map();
  const missingVoices = [];

  for (const voice of requestedVoices) {
    const allMatches = audioEntries.filter(entry => matchesVoicePart(entry.contextName, voice));
    // Prefere arquivo exclusivo do naipe pedido antes de um arquivo combinado (ex: "Tenor e Baixo")
    const exclusiveMatch = allMatches.find(entry =>
      !STANDARD_VOICES.some(other => other !== voice && matchesVoicePart(entry.contextName, other))
    );
    const matched = exclusiveMatch || allMatches[0];

    if (!matched) {
      missingVoices.push(voice);
      continue;
    }

    const existing = byFileId.get(matched.file.id);
    if (existing) {
      if (!existing.matchedVoices.includes(voice)) {
        existing.matchedVoices.push(voice);
      }
    } else {
      byFileId.set(matched.file.id, {
        file: matched.file,
        matchedVoices: [voice],
      });
    }
  }

  return {
    items: Array.from(byFileId.values()),
    missingVoices,
  };
}

async function collectCoralCandidates(file_type) {
  const candidates = [];

  const addFileCandidate = (file, inCollectionFolder, contextPrefix = '') => {
    if (!matchesFileType(file, file_type)) return;
    const contextName = contextPrefix ? `${contextPrefix} ${file.name}` : file.name;
    const cleanName = file.name.replace(/\.[^/.]+$/, '');
    candidates.push({
      type: 'louvor_file',
      item: file,
      name: cleanName,
      normName: normalizeMatchText(cleanName),
      contextName,
      inCollectionFolder,
    });
  };

  if (GOOGLE_DRIVE_CORAL_FOLDER_ID) {
    const folders = await listDriveFilesCached(
      `'${GOOGLE_DRIVE_CORAL_FOLDER_ID}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      'files(id, name)'
    );
    folders.forEach(f => {
      candidates.push({
        type: 'coral_folder',
        id: f.id,
        name: f.name,
        normName: normalizeMatchText(f.name),
        inCollectionFolder: false,
      });
    });

    const collectionFolders = folders.filter(f => {
      const nf = normalizeMatchText(f.name);
      return nf.includes('natal') || nf.includes('musical') || nf.includes('cantata');
    });

    for (const cf of collectionFolders) {
      const children = await listDriveFilesCached(
        `'${cf.id}' in parents and trashed = false`,
        'files(id, name, mimeType, webContentLink)'
      );

      for (const child of children) {
        if (child.mimeType === 'application/vnd.google-apps.folder') {
          candidates.push({
            type: 'coral_folder',
            id: child.id,
            name: child.name,
            normName: normalizeMatchText(child.name),
            inCollectionFolder: true,
          });

          const normChild = normalizeMatchText(child.name);
          const isTypeOrVoiceSubfolder = /\b(partituras?|letras?|kits?|audios?|vozes|soprano|contralto|tenor|baixo|baritono)\b/.test(normChild);
          if (isTypeOrVoiceSubfolder) {
            const grandChildren = await listDriveFilesCached(
              `'${child.id}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
              'files(id, name, mimeType, webContentLink)'
            );
            grandChildren.forEach(gc => addFileCandidate(gc, true, child.name));
          }
        } else {
          addFileCandidate(child, true);
        }
      }
    }
  }

  if (GOOGLE_DRIVE_LOUVOR_FOLDER_ID) {
    const louvorFiles = await listDriveFilesCached(
      `'${GOOGLE_DRIVE_LOUVOR_FOLDER_ID}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
      'files(id, name, mimeType, webContentLink)'
    );
    louvorFiles.forEach(f => addFileCandidate(f, false));
  }

  return candidates;
}

function selectBestCandidate(candidates, song_name, preferCollection) {
  const normQuery = normalizeMatchText(song_name);
  const exactMatches = candidates.filter(c => c.normName === normQuery);

  if (exactMatches.length > 0) {
    const bestMatch = preferCollection
      ? (exactMatches.find(c => c.inCollectionFolder) || exactMatches[0])
      : exactMatches[0];
    return { bestMatch, matchScore: 1.0, candidateNames: [] };
  }

  const fuse = new Fuse(candidates, {
    keys: ['normName'],
    threshold: 0.40,
    ignoreLocation: true,
    ignoreFieldNorm: true,
    includeScore: true,
  });
  const fuzzyResults = fuse.search(normQuery);
  const candidateNames = fuzzyResults.map(r => r.item.name);

  if (fuzzyResults.length === 0 || fuzzyResults[0].score > 0.65) {
    return { bestMatch: null, matchScore: 0, candidateNames };
  }

  const topScore = fuzzyResults[0].score;
  const nearTop = fuzzyResults.filter(r => r.score <= topScore + 0.05);
  const bestMatch = preferCollection
    ? (nearTop.find(r => r.item.inCollectionFolder)?.item || fuzzyResults[0].item)
    : fuzzyResults[0].item;

  return { bestMatch, matchScore: 1 - topScore, candidateNames };
}

function initGoogleDrive() {
  if (!GOOGLE_SERVICE_ACCOUNT_JSON || (!GOOGLE_DRIVE_CORAL_FOLDER_ID && !GOOGLE_DRIVE_HINARIO_FOLDER_ID && !GOOGLE_DRIVE_EGW_FOLDER_ID && !GOOGLE_DRIVE_LICAO_FOLDER_ID && !GOOGLE_DRIVE_LOUVOR_FOLDER_ID)) {
    console.error('Google Drive environment variables not set.');
    return;
  }

  if (!openaiClient && OPENAI_API_KEY) {
    openaiClient = new OpenAI({ apiKey: OPENAI_API_KEY });
  }

  const credentials = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);

  jwtClient = new google.auth.JWT(
    credentials.client_email,
    null,
    credentials.private_key,
    ['https://www.googleapis.com/auth/drive.readonly'],
  );

  drive = google.drive({
    version: 'v3',
    auth: jwtClient,
  });
}

export async function searchDrive(song_name, file_type, voice_part, category = 'coral', options = {}) {
  if (!drive) {
    initGoogleDrive();
    if (!drive) {
      return { found: false, error_message: 'Google Drive service not initialized.' };
    }
  }

  try {
    if (category === 'licao') {
      if (!GOOGLE_DRIVE_LICAO_FOLDER_ID) {
        return { found: false, error_message: 'A pasta raiz da Lição da Escola Sabatina não foi configurada nas variáveis.' };
      }

      // Lista todas as pastas dentro da pasta raiz de Lição
      const foldersRes = await drive.files.list({
        q: `'${GOOGLE_DRIVE_LICAO_FOLDER_ID}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: 'files(id, name)',
        pageSize: 1000,
      });
      const folders = foldersRes.data.files || [];

      if (folders.length === 0) {
        return { found: false, error_message: 'Nenhuma pasta encontrada dentro da pasta de Lição.' };
      }

      const normalizeStr = (str) => (str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

      const target = normalizeStr(song_name);
      let bestFolder = null;

      // 1. Prioriza pasta de inglês ("ingles")
      if (target.includes('ingle') || target.includes('english')) {
        bestFolder = folders.find(f => {
          const fn = normalizeStr(f.name);
          return fn === 'ingles' || fn.includes('ingle') || fn.includes('english');
        });
      }
      // 2. Prioriza pasta de espanhol ("espanhol")
      else if (target.includes('espanho') || target.includes('espanol') || target.includes('spanish')) {
        bestFolder = folders.find(f => {
          const fn = normalizeStr(f.name);
          return fn === 'espanhol' || fn.includes('espanho') || fn.includes('espanol') || fn.includes('spanish');
        });
      }
      // 3. Pasta de adultos (português)
      else if (target.includes('adult')) {
        bestFolder = folders.find(f => {
          const fn = normalizeStr(f.name);
          return (fn === 'adultos' || fn === 'adulto' || fn.includes('adult')) && !fn.includes('ingle') && !fn.includes('espanh');
        });
      }
      // 4. Pasta de jovens (português)
      else if (target.includes('jove') || target.includes('youth')) {
        bestFolder = folders.find(f => {
          const fn = normalizeStr(f.name);
          return fn === 'jovens' || fn === 'jovem' || fn.includes('jove');
        });
      }

      // 5. Fallback com busca difusa (Fuse) caso o nome da pasta seja ligeiramente diferente
      if (!bestFolder) {
        const fuse = new Fuse(folders, { keys: ['name'], threshold: 0.40, ignoreLocation: true, includeScore: true });
        const fuzzyResults = fuse.search(song_name);
        if (fuzzyResults.length > 0 && fuzzyResults[0].score <= 0.65) {
          bestFolder = fuzzyResults[0].item;
        }
      }

      if (!bestFolder) {
        return {
          found: false,
          error_message: `Não encontrei a pasta da lição para '${song_name}' na Escola Sabatina.`,
          candidates: folders.map(f => f.name)
        };
      }

      const song_folder = bestFolder.name;

      // Lista arquivos dentro da pasta encontrada (ordenando pelos mais recentes)
      const filesRes = await drive.files.list({
        q: `'${bestFolder.id}' in parents and trashed = false`,
        fields: 'files(id, name, mimeType, webContentLink, modifiedTime)',
        orderBy: 'modifiedTime desc',
        pageSize: 1000,
      });
      let files = filesRes.data.files || [];

      // Filtra por PDF
      let matchedFiles = files.filter(file => {
        if (file_type === 'pdf' || !file_type) return file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (file_type === 'txt') return file.mimeType === 'text/plain' || file.name.toLowerCase().endsWith('.txt');
        if (file_type === 'audio') return file.mimeType?.startsWith('audio/') || file.name.match(/\.(mp3|wav|m4a|ogg|aac|flac|wma|opus)$/i);
        return true;
      });

      // Se não encontrou o PDF diretamente na raiz da pasta, verifica se há subpastas dentro dela com o arquivo
      if (matchedFiles.length === 0) {
        const subfoldersRes = await drive.files.list({
          q: `'${bestFolder.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
          fields: 'files(id, name)',
          pageSize: 20,
        });
        const subfolders = subfoldersRes.data.files || [];
        for (const sf of subfolders) {
          const sfFilesRes = await drive.files.list({
            q: `'${sf.id}' in parents and trashed = false`,
            fields: 'files(id, name, mimeType, webContentLink, modifiedTime)',
            orderBy: 'modifiedTime desc',
            pageSize: 100,
          });
          const sfMatched = (sfFilesRes.data.files || []).filter(file => {
            if (file_type === 'pdf' || !file_type) return file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
            return true;
          });
          if (sfMatched.length > 0) {
            matchedFiles = sfMatched;
            break;
          }
        }
      }

      if (matchedFiles.length === 0) {
        return {
          found: false,
          error_message: `Nenhum arquivo de lição em PDF encontrado na pasta '${song_folder}'.`,
          song_folder
        };
      }

      const bestFile = matchedFiles[0];
      return {
        found: true,
        file_id: bestFile.id,
        file_name: bestFile.name,
        mime_type: bestFile.mimeType || 'application/pdf',
        song_folder,
        score: 1.0
      };

    } else if (category === 'coral') {
      const preferCollection = Boolean(options.collection);
      let candidates = await collectCoralCandidates(file_type);

      if (file_type === 'audio' && voice_part) {
        candidates = candidates.filter(
          c => c.type === 'coral_folder' || matchesVoicePart(c.contextName || c.name, voice_part)
        );
      }

      if (candidates.length === 0) {
        return { found: false, error_message: 'Nenhuma pasta/arquivo de coral/louvor encontrado ou configurado.' };
      }

      const { bestMatch, matchScore, candidateNames } = selectBestCandidate(candidates, song_name, preferCollection);
      if (!bestMatch) {
        return {
          found: false,
          error_message: `Não encontrei referências para '${song_name}' no Coral/Louvor.`,
          candidates: candidateNames,
        };
      }

      if (bestMatch.type === 'louvor_file') {
        const bestFile = bestMatch.item;
        return {
          found: true,
          file_id: bestFile.id,
          file_name: bestFile.name,
          mime_type: bestFile.mimeType,
          song_folder: bestMatch.inCollectionFolder ? 'Musical de Natal (Arquivo Direto)' : 'Louvor (Arquivo Direto)',
          score: matchScore,
        };
      }

      const bestFolder = { id: bestMatch.id, name: bestMatch.name };
      const song_folder = bestFolder.name;

      let files = await listDriveFilesCached(
        `'${bestFolder.id}' in parents and trashed = false`,
        'files(id, name, mimeType, webContentLink)'
      );

      files = files.filter(file => matchesFileType(file, file_type));

      files = filterVoiceFiles(files, file_type, voice_part);
      if (file_type === 'audio' && voice_part && files.length === 0) {
        return { found: false, error_message: `Voz '${voice_part}' não encontrada para '${song_name}'.`, song_folder };
      }

      if (files.length === 0) {
        return { found: false, error_message: `Nenhum arquivo do tipo '${file_type}' encontrado na pasta de '${song_name}'.`, song_folder };
      }

      const bestFile = files[0];
      return {
        found: true,
        file_id: bestFile.id,
        file_name: bestFile.name,
        mime_type: bestFile.mimeType,
        song_folder,
        score: matchScore,
      };

    } else {
      let rootId = category === 'hinario' ? GOOGLE_DRIVE_HINARIO_FOLDER_ID : GOOGLE_DRIVE_EGW_FOLDER_ID;
      if (!rootId) {
        return { found: false, error_message: `A pasta raiz para a categoria '${category}' não foi configurada nas variáveis.` };
      }

      const fileListRes = await drive.files.list({
        q: `'${rootId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
        fields: 'files(id, name, mimeType, webContentLink)',
        pageSize: 1000,
      });
      let rawFiles = fileListRes.data.files || [];

      if (rawFiles.length === 0) {
        return { found: false, error_message: `A pasta do ${category} está vazia ou o e-mail do Bot ainda não recebeu permissão de Leitor nela.` };
      }

      let files = rawFiles.filter(file => {
        if (category === 'hinario' && (file.mimeType === 'text/plain' || file.name.endsWith('.txt'))) return true;
        if (category === 'egw' && (file.mimeType === 'application/pdf' || file.name.endsWith('.pdf'))) return true;
        
        if (file_type === 'txt') return file.mimeType === 'text/plain' || file.name.endsWith('.txt');
        if (file_type === 'pdf') return file.mimeType === 'application/pdf' || file.name.endsWith('.pdf');
        if (file_type === 'audio') return file.mimeType?.startsWith('audio/') || file.name.match(/\.(mp3|wav|m4a|ogg|aac|flac|wma|opus)$/i);
        return true; 
      });

      if (files.length === 0) {
        files = rawFiles;
      }

      if (category === 'hinario') {
         let numToFind = null;
         if (!isNaN(song_name.trim())) {
             numToFind = parseInt(song_name.trim(), 10);
         } else {
             const prefixMatch = song_name.trim().match(/^0*(\d+)/);
             if (prefixMatch) {
               numToFind = parseInt(prefixMatch[1], 10);
             }
         }

         if (numToFind !== null) {
            const exactMatch = files.find(f => {
              const match = f.name.match(/^0*(\d+)/); 
              return match && parseInt(match[1], 10) === numToFind;
            });

            if (exactMatch) {
              return {
                found: true,
                file_id: exactMatch.id,
                file_name: exactMatch.name,
                mime_type: exactMatch.mimeType,
                song_folder: category,
                score: 1.0 
              };
            }
         }

         const strictFuse = new Fuse(files, { keys: ['name'], threshold: 0.35, ignoreLocation: true, ignoreFieldNorm: true });
         const strictResults = strictFuse.search(song_name);
         if (strictResults.length > 0) {
            const bestFile = strictResults[0].item;
            return {
               found: true,
               file_id: bestFile.id,
               file_name: bestFile.name,
               mime_type: bestFile.mimeType,
               song_folder: category,
               score: 1.0 
            };
         }

         if (openaiClient) {
           try {
             const promptContext = files.map(f => `${f.id}|${f.name}`).join('\n');
             const prompt = `Você é um indexador mestre do Hinário.
O usuário quer o arquivo para o hino: "${song_name}".
Abaixo está a lista completa de arquivos no formato ID|NOME.
Analise semanticamente qual NOME melhor corresponde ao pedido do usuário. Interprete sinônimos, pontuação ou formatações diferentes.
Sua regra suprema: Retorne APENAS e EXCLUSIVAMENTE a string do ID do arquivo correspondente. Se não houver correspondência ou a similaridade for baixa, retorne a exata palavra "null" (em minúsculo e sem aspas). Nunca retorne algo além do ID.

Arquivos na nuvem:
${promptContext}
`;
             const completion = await openaiClient.chat.completions.create({
               model: "gpt-4o-mini",
               messages: [{ role: "user", content: prompt }],
               temperature: 0.0,
             });

             const targetId = completion.choices[0].message.content.trim();
             if (targetId && targetId !== "null" && targetId !== null) {
                const bestFile = files.find(f => f.id === targetId);
                if (bestFile) {
                   return {
                     found: true,
                     file_id: bestFile.id,
                     file_name: bestFile.name,
                     mime_type: bestFile.mimeType,
                     song_folder: category,
                     score: 1.0
                   };
                }
             }
           } catch (error) {
             console.error("OpenAI Semantic Search error:", error);
           }
         }
         return { found: false, error_message: `Não encontrei referências seguras de '${song_name}' no diretório do hinario.`, candidates: [] };
      }

      const fuse = new Fuse(files, { 
         keys: ['name'], 
         threshold: 0.65, 
         ignoreLocation: true, 
         includeScore: true,
         ignoreFieldNorm: true 
      });
      const fuzzyResults = fuse.search(song_name);

      if (fuzzyResults.length === 0 || fuzzyResults[0].score > 0.65) {
        return { found: false, error_message: `Não encontrei '${song_name}' no diretório do ${category}. Verifique se o nome está exato.`, candidates: fuzzyResults.map(r => `${r.item.name}`) };
      }

      const bestFile = fuzzyResults[0].item;
      return {
        found: true,
        file_id: bestFile.id,
        file_name: bestFile.name,
        mime_type: bestFile.mimeType,
        song_folder: category,
        score: (1 - fuzzyResults[0].score)
      };
    }

  } catch (error) {
    console.error('Google Drive API/Busca error:', error);
    return { found: false, error_message: 'Erro ao buscar arquivos nas nuvens.' };
  }
}

export async function searchSongVoices(song_name, requestedVoices = [], options = {}) {
  if (!drive) {
    initGoogleDrive();
    if (!drive) {
      return {
        found: false,
        song_found: false,
        items: [],
        missingVoices: [...requestedVoices],
        error_message: 'Google Drive service not initialized.',
      };
    }
  }

  try {
    const preferCollection = Boolean(options.collection);
    const candidates = await collectCoralCandidates('audio');
    if (candidates.length === 0) {
      return {
        found: false,
        song_found: false,
        items: [],
        missingVoices: [...requestedVoices],
        error_message: 'Nenhuma pasta/arquivo de coral/louvor encontrado ou configurado.',
      };
    }

    const folderCandidates = candidates.filter(c => c.type === 'coral_folder');
    const folderMatch = folderCandidates.length > 0
      ? selectBestCandidate(folderCandidates, song_name, preferCollection)
      : { bestMatch: null };

    if (folderMatch.bestMatch) {
      const folder = folderMatch.bestMatch;
      const files = await listDriveFilesCached(
        `'${folder.id}' in parents and trashed = false`,
        'files(id, name, mimeType, webContentLink)'
      );
      const audioEntries = files
        .filter(file => matchesFileType(file, 'audio'))
        .map(file => ({ file, contextName: file.name }));

      const { items, missingVoices } = resolveRequestedVoicesFromAudioFiles(audioEntries, requestedVoices);
      return {
        found: items.length > 0,
        song_found: true,
        song_folder: folder.name,
        items,
        missingVoices,
      };
    }

    // Fallback para arquivos soltos (ex: dentro de pasta do musical ou de Louvor)
    const stripVoiceWords = (name) =>
      normalizeMatchText(name)
        .replace(/\b(sopranos?|contraltos?|tenores?|baixos?|baritonos?|sop|altos?|ten|bass)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const flatCandidates = candidates
      .filter(c => c.type === 'louvor_file')
      .map(c => ({ ...c, normName: stripVoiceWords(c.name) || c.normName }));

    const flatMatch = flatCandidates.length > 0
      ? selectBestCandidate(flatCandidates, song_name, preferCollection)
      : { bestMatch: null };

    if (!flatMatch.bestMatch) {
      return {
        found: false,
        song_found: false,
        items: [],
        missingVoices: [...requestedVoices],
        error_message: `Não encontrei referências para '${song_name}' no Coral/Louvor.`,
      };
    }

    const targetNorm = flatMatch.bestMatch.normName;
    const songAudioEntries = flatCandidates
      .filter(c => c.normName === targetNorm)
      .map(c => ({ file: c.item, contextName: c.contextName || c.item.name }));

    const { items, missingVoices } = resolveRequestedVoicesFromAudioFiles(songAudioEntries, requestedVoices);
    return {
      found: items.length > 0,
      song_found: true,
      song_folder: flatMatch.bestMatch.inCollectionFolder ? 'Musical de Natal (Arquivo Direto)' : 'Louvor (Arquivo Direto)',
      items,
      missingVoices,
    };
  } catch (error) {
    console.error('Google Drive API/Busca (searchSongVoices) error:', error);
    return {
      found: false,
      song_found: false,
      items: [],
      missingVoices: [...requestedVoices],
      error_message: 'Erro ao buscar arquivos nas nuvens.',
    };
  }
}

export async function downloadFileBuffer(fileId) {
  if (!drive) {
    initGoogleDrive();
    if (!drive) {
      throw new Error('Google Drive service not initialized.');
    }
  }

  const response = await drive.files.get(
    { fileId: fileId, alt: 'media' },
    { responseType: 'arraybuffer' }
  );

  return response.data;
}

export async function getPaletteImagesFromDrive() {
  if (!drive) {
    initGoogleDrive();
    if (!drive) {
      throw new Error('Google Drive service not initialized.');
    }
  }

  if (!GOOGLE_DRIVE_PALETA) {
    console.error('GOOGLE_DRIVE_PALETA not set.');
    return [];
  }

  try {
    const response = await drive.files.list({
      q: `'${GOOGLE_DRIVE_PALETA}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
      fields: 'files(id, name, mimeType)',
      pageSize: 10,
    });
    return response.data.files || [];
  } catch (error) {
    console.error('Erro ao buscar imagens da paleta no Google Drive:', error);
    return [];
  }
}
