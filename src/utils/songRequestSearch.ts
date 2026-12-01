import { COVER_ASSETS } from '../data/catalog';
import { searchCatalog } from '../services/clientCatalog';
import type { Track } from '../types/music';

export const DEFAULT_REQUEST_PLAYLIST_ID = 'sab-chalega';

export function extractYoutubeVideoIdClient(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/
  );
  return match?.[1] || null;
}

const NOISE_PARENS_REGEX =
  /\((?:official\s*(?:music\s*)?(?:video|audio|lyric(?:al)?|visualizer)|full\s*(?:video|audio|song)|lyric(?:al)?\s*video|hd|4k|audio\s*only)[^)]*\)|\[(?:official|full|lyrical|hd|4k)[^\]]*\]/gi;

const UNWANTED_DERIVATIVES = [
  '8d',
  'slowed',
  'reverb',
  'nightcore',
  'karaoke',
  'instrumental',
  'ringtone',
  'reaction',
  'tutorial',
  'teaser',
  'trailer',
  'status',
  'whatsapp',
  'shorts',
  'guitar cover',
  'piano cover',
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(NOISE_PARENS_REGEX, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(' ')
    .filter((token) => token.length >= 2);
}

function isPlayableCandidate(track: Track): boolean {
  if (track.playbackRights === 'preview-30s' || track.providerId === 'itunes-preview') {
    return false;
  }
  if (track.durationSec > 0 && track.durationSec <= 30) {
    return false;
  }
  return Boolean(track.streamUrl) || (track.playbackRights === 'embed-only' && Boolean(track.embedId));
}

export function scoreSongCandidate(
  track: Track,
  criteria: { songName: string; artistOrAlbum?: string; note?: string },
  localTrackIds: Set<string>
): number {
  const rawSong = criteria.songName.trim();
  const rawArtist = (criteria.artistOrAlbum || '').trim();
  const rawNote = (criteria.note || '').trim();
  const userIntentText = normalizeText(`${rawSong} ${rawArtist} ${rawNote}`);

  const directId = extractYoutubeVideoIdClient(rawSong);
  if (directId && track.embedId === directId) {
    return 1000;
  }

  const normSong = normalizeText(rawSong);
  const normArtist = normalizeText(rawArtist);
  const songTokens = tokenize(rawSong);
  const artistTokens = tokenize(rawArtist);

  const normTitle = normalizeText(track.title);
  const normTrackArtist = normalizeText(track.artist);
  const normAlbum = normalizeText(track.album || '');
  const fullMeta = `${normTitle} ${normTrackArtist} ${normAlbum}`;

  let score = 0;

  if (normSong) {
    if (normTitle === normSong) {
      score += 150;
    } else if (normTitle.startsWith(normSong)) {
      score += 110;
    } else if (normTitle.includes(normSong)) {
      score += 85;
    } else if (fullMeta.includes(normSong)) {
      score += 55;
    }

    if (songTokens.length > 0) {
      const matchedTitleTokens = songTokens.filter((tok) => normTitle.includes(tok)).length;
      const matchedAnyTokens = songTokens.filter((tok) => fullMeta.includes(tok)).length;
      score += (matchedTitleTokens / songTokens.length) * 65;
      score += (matchedAnyTokens / songTokens.length) * 25;
      if (matchedAnyTokens === 0) {
        score -= 40;
      }
    }
  }

  if (normArtist) {
    if (
      normTrackArtist.includes(normArtist) ||
      normAlbum.includes(normArtist) ||
      normTitle.includes(normArtist)
    ) {
      score += 85;
    } else if (artistTokens.length > 0) {
      const matchedArtistTokens = artistTokens.filter((tok) => fullMeta.includes(tok)).length;
      if (matchedArtistTokens > 0) {
        score += (matchedArtistTokens / artistTokens.length) * 50;
      } else {
        score -= 18;
      }
    }
  }

  const rawTitleLower = track.title.toLowerCase();
  if (
    rawTitleLower.includes('official audio') ||
    rawTitleLower.includes('official video') ||
    rawTitleLower.includes('lyrical') ||
    rawTitleLower.includes('full song')
  ) {
    score += 14;
  }

  for (const unwanted of UNWANTED_DERIVATIVES) {
    if (fullMeta.includes(unwanted) && !userIntentText.includes(unwanted)) {
      score -= 35;
    }
  }

  if (track.playbackRights === 'full-stream' && track.streamUrl) {
    score += 10;
  }
  if (localTrackIds.has(track.id)) {
    score += 12;
  }

  return score;
}

export function rankSongCandidates(
  candidates: Track[],
  criteria: { songName: string; artistOrAlbum?: string; note?: string },
  localTracks: Track[]
): Track[] {
  const localIds = new Set(localTracks.map((t) => t.id));
  const deduped = new Map<string, Track>();

  const getDedupeKey = (track: Track) =>
    track.embedId ? `embed:${track.embedId}` : `id:${track.id}`;

  for (const track of candidates) {
    if (!isPlayableCandidate(track)) continue;
    const key = getDedupeKey(track);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, track);
    } else if (localIds.has(track.id) && !localIds.has(existing.id)) {
      deduped.set(key, track);
    }
  }

  const ranked = Array.from(deduped.values())
    .map((track) => ({
      track,
      score: scoreSongCandidate(track, criteria, localIds),
    }))
    .filter((entry) => entry.score > 10)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.track);

  return ranked;
}

async function resolveDirectYoutubeUrlFallback(videoId: string): Promise<Track | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`
    );
    if (res.ok) {
      const json = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return {
        id: `yt-${videoId}`,
        title: (json.title || `YouTube Track (${videoId})`).trim(),
        artist: (json.author_name || 'Official Channel').trim(),
        album: 'YouTube Discovery',
        genre: 'Music',
        language: 'Multi-Regional',
        durationSec: 0,
        bpm: 108,
        year: 2026,
        coverUrl: json.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        providerId: 'youtube-data',
        providerName: 'YouTube Official Embed',
        licenseType: 'Metadata & Official Embed',
        licenseSummary:
          'Playback occurs exclusively through the official YouTube embedded player.',
        playbackRights: 'embed-only',
        streamUrl: '',
        embedId: videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        attribution: `Official YouTube Channel: ${json.author_name || 'Creator'}`,
        playlistIds: [],
        plays: 0,
      };
    }
  } catch {
    // Fall back to minimal playable YouTube embed track metadata
  }
  return {
    id: `yt-${videoId}`,
    title: `YouTube Song (${videoId})`,
    artist: 'Official Channel',
    album: 'YouTube Discovery',
    genre: 'Music',
    language: 'Multi-Regional',
    durationSec: 0,
    bpm: 108,
    year: 2026,
    coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` || COVER_ASSETS.heroStage,
    providerId: 'youtube-data',
    providerName: 'YouTube Official Embed',
    licenseType: 'Metadata & Official Embed',
    licenseSummary: 'Playback occurs exclusively through the official YouTube embedded player.',
    playbackRights: 'embed-only',
    streamUrl: '',
    embedId: videoId,
    externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    attribution: 'Official YouTube Embed',
    playlistIds: [],
    plays: 0,
  };
}

export async function searchSongCandidatesForRequest(input: {
  songName: string;
  artistOrAlbum?: string;
  note?: string;
  allTracks: Track[];
  signal?: AbortSignal;
}): Promise<Track[]> {
  const songName = input.songName.trim();
  const artistOrAlbum = (input.artistOrAlbum || '').trim();
  const note = (input.note || '').trim();

  if (!songName) return [];

  const directVideoId = extractYoutubeVideoIdClient(songName);
  if (directVideoId) {
    const existingLocal = input.allTracks.find(
      (t) => t.embedId === directVideoId || t.id === `yt-${directVideoId}`
    );
    if (existingLocal) return [existingLocal];
    const resolved = await resolveDirectYoutubeUrlFallback(directVideoId);
    return resolved ? [resolved] : [];
  }

  // 1. Gather local/cloud catalog candidates matching song tokens
  const songTokens = tokenize(songName);
  const localMatches = input.allTracks.filter((track) => {
    if (!isPlayableCandidate(track)) return false;
    const hay = normalizeText(`${track.title} ${track.artist} ${track.album}`);
    if (hay.includes(normalizeText(songName))) return true;
    return (
      songTokens.length > 0 &&
      songTokens.every((tok) => hay.includes(tok))
    );
  });

  // 2. Query /api/request-search (active on both Node Express & Cloudflare Pages Function)
  const fetchRequestApi = async (): Promise<Track[]> => {
    try {
      const params = new URLSearchParams({
        songName,
        ...(artistOrAlbum ? { artistOrAlbum } : {}),
      });
      const res = await fetch(`/api/request-search?${params.toString()}`, {
        signal: input.signal,
        cache: 'no-store',
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = (await res.json()) as { tracks?: Track[] };
        return Array.isArray(json.tracks) ? json.tracks : [];
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
    return [];
  };

  // 3. Also query standard searchCatalog as a resilient fallback (local + Audius / Jamendo / YouTube)
  const combinedQuery = artistOrAlbum ? `${songName} ${artistOrAlbum}` : songName;
  const [requestApiTracks, catalogRes] = await Promise.all([
    fetchRequestApi(),
    searchCatalog(
      {
        query: combinedQuery,
        artist: 'all',
        album: 'all',
        genre: 'all',
        language: 'all',
        providerId: 'all',
      },
      true,
      input.signal
    ).catch(() => ({ localTracks: [], externalTracks: [] })),
  ]);

  let combinedCandidates = [
    ...localMatches,
    ...(catalogRes.localTracks || []),
    ...requestApiTracks,
    ...(catalogRes.externalTracks || []),
  ];

  // If combined query was too strict on external APIs, retry with songName only
  if (combinedCandidates.length === 0 && artistOrAlbum) {
    const songOnlyRes = await searchCatalog(
      {
        query: songName,
        artist: 'all',
        album: 'all',
        genre: 'all',
        language: 'all',
        providerId: 'all',
      },
      true,
      input.signal
    ).catch(() => ({ localTracks: [], externalTracks: [] }));
    combinedCandidates = [
      ...(songOnlyRes.localTracks || []),
      ...(songOnlyRes.externalTracks || []),
    ];
  }

  return rankSongCandidates(
    combinedCandidates,
    { songName, artistOrAlbum, note },
    input.allTracks
  ).slice(0, 8);
}
