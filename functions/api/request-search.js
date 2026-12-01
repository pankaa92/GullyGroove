const DEFAULT_COVER = 'src/assets/images/cover_international_chill_1794817360577.jpg';

function extractYoutubeVideoId(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  const m = trimmed.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/
  );
  return m && m[1] ? m[1] : null;
}

function parseDurationTextToSec(text) {
  if (!text) return 0;
  const parts = String(text)
    .trim()
    .split(':')
    .map((p) => Number(p.replace(/[^0-9]/g, '')));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function readYtText(field) {
  if (!field || typeof field !== 'object') return '';
  if (typeof field.simpleText === 'string') return field.simpleText.trim();
  if (Array.isArray(field.runs)) {
    return field.runs
      .map((r) => (r && typeof r.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function collectVideoRenderers(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 14 || out.length >= 25) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, depth + 1);
      if (out.length >= 25) break;
    }
    return;
  }
  if (node.videoRenderer && typeof node.videoRenderer === 'object') {
    out.push(node.videoRenderer);
    return;
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') {
      collectVideoRenderers(value, out, depth + 1);
      if (out.length >= 25) break;
    }
  }
}

async function resolveYoutubeOembed(videoId) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`
    );
    if (!res.ok) {
      return {
        id: `yt-${videoId}`,
        title: `YouTube Track (${videoId})`,
        artist: 'Official Channel',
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
    const json = await res.json();
    return {
      id: `yt-${videoId}`,
      title: String(json.title || `YouTube Track (${videoId})`).trim(),
      artist: String(json.author_name || 'Official Channel').trim(),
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
  }
}

async function searchYoutubeDataApi(query, apiKey, limit = 8) {
  if (!apiKey) return [];
  try {
    const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&regionCode=IN&maxResults=${Math.min(
      limit,
      10
    )}&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(apiUrl);
    if (!res.ok) return [];
    const json = await res.json();
    if (!Array.isArray(json.items)) return [];
    return json.items
      .filter((item) => item?.id?.videoId && item?.snippet?.title)
      .map((item) => {
        const videoId = item.id.videoId;
        const snippet = item.snippet;
        const year = snippet.publishedAt
          ? new Date(snippet.publishedAt).getFullYear()
          : 2026;
        return {
          id: `yt-${videoId}`,
          title: snippet.title || 'Untitled Track',
          artist: snippet.channelTitle || 'Official Channel',
          album: 'YouTube Music Discovery',
          genre: 'Music',
          language: 'Multi-Regional',
          durationSec: 0,
          bpm: 108,
          year: Number.isFinite(year) ? year : 2026,
          coverUrl:
            snippet.thumbnails?.high?.url ||
            snippet.thumbnails?.medium?.url ||
            `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          providerId: 'youtube-data',
          providerName: 'YouTube Data API v3',
          licenseType: 'Metadata & Official Embed',
          licenseSummary:
            'Playback occurs exclusively through the official YouTube embedded player.',
          playbackRights: 'embed-only',
          streamUrl: '',
          embedId: videoId,
          externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
          attribution: `Official YouTube Channel: ${snippet.channelTitle || 'Creator'}`,
          playlistIds: [],
          plays: 0,
        };
      });
  } catch {
    return [];
  }
}

async function searchYoutubePublic(query, limit = 8) {
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const marker = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
    if (!marker || !marker[1]) return [];
    const data = JSON.parse(marker[1]);
    const renderers = [];
    collectVideoRenderers(data, renderers);

    const tracks = [];
    const seen = new Set();
    for (const vr of renderers) {
      const videoId = typeof vr.videoId === 'string' ? vr.videoId.trim() : '';
      if (!videoId || seen.has(videoId)) continue;
      const title = readYtText(vr.title);
      if (!title) continue;
      const lengthText = readYtText(vr.lengthText);
      const durationSec = parseDurationTextToSec(lengthText);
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
  }
}

async function searchAudius(query, limit = 6) {
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(
        query
      )}&limit=${limit}&app_name=GullyGroove`
    );
    if (!res.ok) return [];
    const json = await res.json();
    return (json.data || [])
      .filter((item) => item?.id && item?.title && Math.round(item.duration || 0) > 30)
      .map((item) => ({
        id: `aud-${item.id}`,
        title: item.title || 'Untitled Track',
        artist: item.user?.name || 'Independent Artist',
        album: 'Audius Open Catalog',
        genre: item.genre || 'Independent',
        language: 'Hindi / Global',
        durationSec: Math.round(item.duration || 180),
        bpm: 108,
        year: 2025,
        coverUrl:
          item.artwork?.['480x480'] ||
          item.artwork?.['150x150'] ||
          DEFAULT_COVER,
        providerId: 'audius-open',
        providerName: 'Audius Open Streaming',
        licenseType: 'Creative Commons (CC-BY)',
        licenseSummary: 'Full-length independent stream via Audius Open API.',
        playbackRights: 'full-stream',
        streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(
          item.id
        )}/stream?app_name=GullyGroove`,
        externalUrl: item.permalink ? `https://audius.co${item.permalink}` : 'https://audius.co',
        attribution: `${item.user?.name || 'Artist'} via Audius`,
        playlistIds: [],
        plays: Number(item.play_count) || 12000,
      }));
  } catch {
    return [];
  }
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const songName = (url.searchParams.get('songName') || '').trim().slice(0, 160);
  const artistOrAlbum = (url.searchParams.get('artistOrAlbum') || '').trim().slice(0, 160);

  if (!songName) {
    return Response.json(
      { error: 'songName is required', tracks: [] },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const directVideoId = extractYoutubeVideoId(songName);
  if (directVideoId) {
    const resolved = await resolveYoutubeOembed(directVideoId);
    return Response.json(
      { tracks: resolved ? [resolved] : [], queried: songName },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const combinedQuery = artistOrAlbum ? `${songName} ${artistOrAlbum}` : songName;
  const ytApiKey = String(context.env?.YOUTUBE_API_KEY || '').trim();

  const [ytApiTracks, ytPublicTracks, audiusTracks] = await Promise.all([
    ytApiKey ? searchYoutubeDataApi(combinedQuery, ytApiKey, 8) : Promise.resolve([]),
    ytApiKey ? Promise.resolve([]) : searchYoutubePublic(`${combinedQuery} song`, 8),
    searchAudius(combinedQuery, 6),
  ]);

  const tracks = [...ytApiTracks, ...ytPublicTracks, ...audiusTracks];
  return Response.json(
    { tracks, queried: combinedQuery },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
