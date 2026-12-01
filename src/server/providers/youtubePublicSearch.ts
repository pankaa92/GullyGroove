import type { Track } from '../../types/music';
import { YoutubeDataProvider } from './youtubeProvider';

const youtubeDataApi = new YoutubeDataProvider();

export function extractYoutubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

function parseDurationTextToSec(text?: string): number {
  if (!text) return 0;
  const parts = text
    .trim()
    .split(':')
    .map((p) => Number(p.replace(/[^0-9]/g, '')));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function readYtText(field: unknown): string {
  if (!field || typeof field !== 'object') return '';
  const obj = field as { simpleText?: unknown; runs?: Array<{ text?: unknown }> };
  if (typeof obj.simpleText === 'string') return obj.simpleText.trim();
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (typeof r?.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function collectVideoRenderers(node: unknown, out: Array<Record<string, unknown>>, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 14 || out.length >= 25) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, depth + 1);
      if (out.length >= 25) break;
    }
    return;
  }
  const rec = node as Record<string, unknown>;
  if (rec.videoRenderer && typeof rec.videoRenderer === 'object') {
    out.push(rec.videoRenderer as Record<string, unknown>);
    return;
  }
  for (const value of Object.values(rec)) {
    if (value && typeof value === 'object') {
      collectVideoRenderers(value, out, depth + 1);
      if (out.length >= 25) break;
    }
  }
}

export async function resolveYoutubeUrlTrack(videoId: string): Promise<Track | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    if (!res.ok) {
      return {
        id: `yt-${videoId}`,
        title: `YouTube Track (${videoId})`,
        artist: 'YouTube Official Channel',
        album: 'YouTube Discovery',
        genre: 'Music',
        language: 'Multi-Regional',
        durationSec: 0,
        bpm: 108,
        year: 2026,
        coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        providerId: 'youtube-data',
        providerName: 'YouTube Official Embed',
        licenseType: 'Metadata & Official Embed',
        licenseSummary:
          'Playback occurs exclusively through the official YouTube embedded player.',
        playbackRights: 'embed-only',
        streamUrl: '',
        embedId: videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        attribution: 'Official YouTube Embed',
        playlistIds: [],
        plays: 0,
      };
    }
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
      coverUrl:
        json.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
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
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchYoutubeForRequest(query: string, limit = 8): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const directId = extractYoutubeVideoId(trimmed);
  if (directId) {
    const resolved = await resolveYoutubeUrlTrack(directId);
    return resolved ? [resolved] : [];
  }

  // Prefer official YouTube Data API v3 when key is configured
  if (youtubeDataApi.getStatus().configured) {
    const apiTracks = await youtubeDataApi.search(trimmed, limit);
    if (apiTracks.length > 0) return apiTracks;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
      trimmed
    )}`;
    const res = await fetch(searchUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) return [];
    const html = await res.text();
    const marker = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
    if (!marker?.[1]) return [];

    const data = JSON.parse(marker[1]) as unknown;
    const renderers: Array<Record<string, unknown>> = [];
    collectVideoRenderers(data, renderers);

    const tracks: Track[] = [];
    const seen = new Set<string>();

    for (const vr of renderers) {
      const videoId = typeof vr.videoId === 'string' ? vr.videoId.trim() : '';
      if (!videoId || seen.has(videoId)) continue;

      const title = readYtText(vr.title);
      if (!title) continue;

      const lengthText = readYtText(vr.lengthText);
      const durationSec = parseDurationTextToSec(lengthText);
      // Skip live streams without lengthText or short clips <= 30s or mega > 25m compilations unless needed
      if (!lengthText || durationSec <= 30 || durationSec > 1800) continue;

      const channelTitle =
        readYtText(vr.ownerText) ||
        readYtText(vr.longBylineText) ||
        readYtText(vr.shortBylineText) ||
        'Official Channel';

      seen.add(videoId);
      tracks.push({
        id: `yt-${videoId}`,
        title,
        artist: channelTitle,
        album: 'YouTube Music Discovery',
        genre: 'Music',
        language: 'Multi-Regional',
        durationSec,
        bpm: 108,
        year: 2026,
        coverUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        providerId: 'youtube-data',
        providerName: 'YouTube Official Embed',
        licenseType: 'Metadata & Official Embed',
        licenseSummary:
          'Playback occurs exclusively through the official YouTube embedded player.',
        playbackRights: 'embed-only',
        streamUrl: '',
        embedId: videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        attribution: `Official YouTube Channel: ${channelTitle}`,
        playlistIds: [],
        plays: 0,
      });

      if (tracks.length >= limit) break;
    }

    return tracks;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
