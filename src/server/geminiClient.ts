import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export interface InterpretedGroovyAction {
  action:
    | 'play_playlist'
    | 'play_query'
    | 'recommend_similar'
    | 'surprise_me'
    | 'pause'
    | 'resume'
    | 'next'
    | 'previous'
    | 'shuffle'
    | 'repeat'
    | 'hook_mode'
    | 'dj_mode'
    | 'mute'
    | 'volume_set'
    | 'volume_delta'
    | 'whats_playing'
    | 'queue_info'
    | 'favorite'
    | 'add_song'
    | 'navigate'
    | 'smalltalk'
    | 'dismiss'
    | 'unknown';
  playlistId?: string;
  query?: string;
  boolValue?: boolean;
  repeatMode?: 'off' | 'all' | 'one';
  volumePercent?: number;
  volumeDeltaPercent?: number;
  navTarget?: 'discover' | 'playlists' | 'search' | 'studio' | 'minimize';
  reply: string;
}

export async function interpretGroovyWithGemini(input: {
  transcript: string;
  playlists: Array<{ id: string; title: string; mood: string }>;
  currentTrack?: {
    title: string;
    artist: string;
    language?: string;
    genre?: string;
  } | null;
  playerState?: {
    isPlaying?: boolean;
    shuffle?: boolean;
    hookMode?: boolean;
    djMode?: boolean;
    volumePercent?: number;
    queueLength?: number;
  } | null;
  recentTurns?: Array<{ user: string; assistant: string }>;
}): Promise<InterpretedGroovyAction | null> {
  const ai = getGeminiClient();
  if (!ai) return null;

  const playlistList = input.playlists
    .map((p) => `- id: "${p.id}", title: "${p.title}", mood: "${p.mood}"`)
    .join('\n');

  const nowPlayingText = input.currentTrack
    ? `${input.currentTrack.title} by ${input.currentTrack.artist}${
        input.currentTrack.language ? ` (${input.currentTrack.language}` : ''
      }${input.currentTrack.genre ? `, ${input.currentTrack.genre})` : input.currentTrack.language ? ')' : ''}`
    : 'Nothing currently playing';

  const stateSummary = input.playerState
    ? `isPlaying=${Boolean(input.playerState.isPlaying)}, shuffle=${Boolean(input.playerState.shuffle)}, hookMode=${Boolean(input.playerState.hookMode)}, djMode=${Boolean(input.playerState.djMode)}, volume=${input.playerState.volumePercent ?? 80}%, queueCount=${input.playerState.queueLength ?? 0}`
    : 'Unknown';

  const historyText =
    input.recentTurns && input.recentTurns.length > 0
      ? input.recentTurns
          .slice(-3)
          .map((t) => `User: "${t.user}" -> Groovy: "${t.assistant}"`)
          .join('\n')
      : 'None';

  const systemInstruction = `You are Groovy, a sharp, warm female music assistant inside GullyGroove.
Interpret the user's command accurately—including Indian-English speech-to-text quirks, Hinglish phrases, mood descriptions, and follow-ups referencing recent turns or the current track—and return one structured JSON action.

Indian-English & Hinglish normalization:
- "arjit", "arijeet", "are jeet", "hare jeet", "arijit sing" -> "Arijit Singh"
- "shreya goshal" -> "Shreya Ghoshal"; "diljeet" -> "Diljit Dosanjh"; "aatif" -> "Atif Aslam"
- "bangla/bangali" -> "Bengali"; "shaadi/sadi" -> "Shadi"; "bhakthi" -> "Bhakti"; "do baje" -> "2 AM"
- Hinglish verbs: "chalao/bajao/sunao/lagao" = play; "ruko/band karo/rok do" = pause; "agla/next karo" = next; "pichla" = previous; "awaz badhao/kam" = volume up/down; "dobara" = replay/repeat.

Intent Precision Rules:
1. Specific singer/artist (e.g. "arijit ke gane", "play kishore kumar", "another song by him/her" referring to currentTrack.artist) -> ALWAYS action "play_query" with clean artist/song query.
2. Mood / vibe / occasion / activity (e.g. "feeling sad", "gym energy", "long drive", "late night", "wedding", "morning prayer", "study/chill") -> action "play_playlist" using the best matching playlistId from Available playlists.
3. "More like this", "similar songs", "same vibe", "recommend something like this" -> action "recommend_similar".
4. "Surprise me", "play anything good", "kuch bhi acha chalao" -> action "surprise_me".
5. "Add a song", "request a song", "add <song>" -> action "add_song" (with optional query).
6. "DJ mode on/off", "crossfade on/off" -> action "dj_mode" with boolValue.
7. "What's next?", "how many songs in queue?" -> action "queue_info".
8. Conversational questions, music trivia, or casual chat -> action "smalltalk" with a crisp, helpful spoken answer (never force random music search for questions like "who sang this?" or "how are you").
Keep "reply" concise, natural, and spoken-friendly (under 14 words, no emojis, no markdown).

Available playlists:
${playlistList}

Current track: ${nowPlayingText}
Player state: ${stateSummary}
Recent conversation:
${historyText}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `User said: "${input.transcript}"`,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            enum: [
              'play_playlist',
              'play_query',
              'recommend_similar',
              'surprise_me',
              'pause',
              'resume',
              'next',
              'previous',
              'shuffle',
              'repeat',
              'hook_mode',
              'dj_mode',
              'mute',
              'volume_set',
              'volume_delta',
              'whats_playing',
              'queue_info',
              'favorite',
              'add_song',
              'navigate',
              'smalltalk',
              'dismiss',
              'unknown',
            ],
          },
          playlistId: {
            type: Type.STRING,
            description: 'Exact id from the playlist list when action is play_playlist.',
          },
          query: {
            type: Type.STRING,
            description: 'Clean song or artist query when action is play_query or add_song.',
          },
          boolValue: {
            type: Type.BOOLEAN,
            description:
              'Boolean flag for shuffle, hook_mode, dj_mode, mute, or favorite (true=like, false=unlike).',
          },
          repeatMode: {
            type: Type.STRING,
            enum: ['off', 'all', 'one'],
          },
          volumePercent: {
            type: Type.INTEGER,
            description: '0-100 when action is volume_set.',
          },
          volumeDeltaPercent: {
            type: Type.INTEGER,
            description: 'Positive or negative step (e.g. 20 or -20) when action is volume_delta.',
          },
          navTarget: {
            type: Type.STRING,
            enum: ['discover', 'playlists', 'search', 'studio', 'minimize'],
          },
          reply: {
            type: Type.STRING,
            description: 'Short, warm spoken confirmation sentence.',
          },
        },
        required: ['action', 'reply'],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) return null;
  return JSON.parse(text) as InterpretedGroovyAction;
}

const ttsCache = new Map<string, Buffer>();
const MAX_TTS_CACHE_ITEMS = 60;

export async function synthesizeGroovySpeechWav(text: string): Promise<Buffer | null> {
  const ai = getGeminiClient();
  if (!ai) return null;

  const cleanText = text.trim().slice(0, 260);
  if (!cleanText) return null;

  const cacheKey = `in-normal-kore:${cleanText.toLowerCase()}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    ttsCache.delete(cacheKey);
    ttsCache.set(cacheKey, cached);
    return cached;
  }

  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style:
                'Clear, natural, cheerful young Indian female assistant voice, upbeat and friendly everyday conversational tone',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) return null;

  const wavBuffer = Buffer.from(base64Audio, 'base64');
  if (ttsCache.size >= MAX_TTS_CACHE_ITEMS) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(cacheKey, wavBuffer);
  return wavBuffer;
}
