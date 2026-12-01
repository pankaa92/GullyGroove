import {
  CheckCircle2,
  Disc3,
  ExternalLink,
  ListMusic,
  Loader2,
  Lock,
  LogIn,
  Mail,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  isPrivatePlaylistId,
  submitSongRequest,
  type SongRequestResult,
} from '../services/clientCatalog';
import type { PlaylistWithStats, Track } from '../types/music';
import {
  DEFAULT_REQUEST_PLAYLIST_ID,
  searchSongCandidatesForRequest,
} from '../utils/songRequestSearch';
import { ArtworkImage } from './ArtworkImage';
import type { AppTheme } from './SettingsModal';

interface RequestSongModalProps {
  open: boolean;
  theme?: AppTheme;
  playlists?: PlaylistWithStats[];
  allTracks?: Track[];
  sharedPlaylistMetaById?: Record<
    string,
    { ownerId: string; allowContributions: boolean }
  >;
  onAddTrackToPlaylist?: (
    trackId: string,
    playlistId: string,
    track?: Track
  ) => Promise<void> | void;
  onPlayTrack?: (track: Track) => void;
  onOpenPlaylist?: (playlistId: string) => void;
  onClose: () => void;
}

interface AutoAddSummary {
  targetPlaylistId: string;
  targetPlaylistTitle: string;
  addedTrack: Track;
  alreadyPresent: boolean;
  alternates: Track[];
  extraAddedIds: string[];
}

export function RequestSongModal({
  open,
  theme = 'dark',
  playlists = [],
  allTracks = [],
  sharedPlaylistMetaById = {},
  onAddTrackToPlaylist,
  onPlayTrack,
  onOpenPlaylist,
  onClose,
}: RequestSongModalProps) {
  const {
    user,
    profile,
    authLoading,
    authActionLoading,
    authError,
    signInWithGoogle,
    clearAuthError,
  } = useFirebase();

  const [songName, setSongName] = useState('');
  const [artistOrAlbum, setArtistOrAlbum] = useState('');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState('');
  const [feedback, setFeedback] = useState('');

  const [searching, setSearching] = useState(false);
  const [addingAlternateId, setAddingAlternateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoResult, setAutoResult] = useState<AutoAddSummary | null>(null);
  const [noMatchFound, setNoMatchFound] = useState(false);
  const [manualFallbackSubmitting, setManualFallbackSubmitting] = useState(false);
  const [manualResult, setManualResult] = useState<SongRequestResult | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open && searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
  }, [open]);

  const selectablePlaylists = useMemo(() => {
    return playlists.filter((pl) => {
      if (isPrivatePlaylistId(pl.id)) return false;
      if (pl.id === DEFAULT_REQUEST_PLAYLIST_ID) return false;
      const meta = sharedPlaylistMetaById[pl.id];
      if (meta && !meta.allowContributions && (!user || meta.ownerId !== user.uid)) {
        return false;
      }
      return true;
    });
  }, [playlists, sharedPlaylistMetaById, user]);

  const defaultPlaylistTitle = useMemo(() => {
    return (
      playlists.find((p) => p.id === DEFAULT_REQUEST_PLAYLIST_ID)?.title ||
      'All in One'
    );
  }, [playlists]);

  if (!open || typeof document === 'undefined') return null;

  const isLight = theme === 'light';
  const displayName =
    profile?.displayName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'GullyGroove Listener';
  const photoURL = profile?.photoURL || user?.photoURL || '';

  const resetResultsOnly = () => {
    setError(null);
    setAutoResult(null);
    setNoMatchFound(false);
    setManualResult(null);
    setAddingAlternateId(null);
  };

  const handleReset = () => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setSongName('');
    setArtistOrAlbum('');
    setSelectedPlaylistId('');
    setFeedback('');
    setSearching(false);
    setManualFallbackSubmitting(false);
    resetResultsOnly();
  };

  const handleClose = () => {
    handleReset();
    onClose();
  };

  const isTrackInPlaylist = (track: Track, playlistId: string): boolean => {
    if (track.playlistIds?.includes(playlistId)) return true;
    const matchInCatalog = allTracks.find(
      (t) =>
        t.id === track.id ||
        (track.embedId && t.embedId === track.embedId)
    );
    return Boolean(matchInCatalog?.playlistIds?.includes(playlistId));
  };

  const handleSearchAndAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      setError('Please sign in with Google to use Request Song.');
      return;
    }

    const trimmedSong = songName.trim();
    const trimmedArtistAlbum = artistOrAlbum.trim();
    const trimmedNote = feedback.trim();

    if (!trimmedSong) {
      setError('Please enter a song name (or paste a YouTube link) to search and add.');
      return;
    }

    resetResultsOnly();
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    const targetPlaylistId = selectedPlaylistId || DEFAULT_REQUEST_PLAYLIST_ID;
    const targetPlaylistTitle =
      playlists.find((p) => p.id === targetPlaylistId)?.title || defaultPlaylistTitle;

    setSearching(true);
    try {
      const candidates = await searchSongCandidatesForRequest({
        songName: trimmedSong,
        artistOrAlbum: trimmedArtistAlbum,
        note: trimmedNote,
        allTracks,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (candidates.length === 0) {
        setNoMatchFound(true);
        return;
      }

      const bestMatch = candidates[0];
      const alreadyPresent = isTrackInPlaylist(bestMatch, targetPlaylistId);

      if (!alreadyPresent && onAddTrackToPlaylist) {
        await onAddTrackToPlaylist(bestMatch.id, targetPlaylistId, bestMatch);
      }

      setAutoResult({
        targetPlaylistId,
        targetPlaylistTitle,
        addedTrack: bestMatch,
        alreadyPresent,
        alternates: candidates.slice(1, 5),
        extraAddedIds: alreadyPresent ? [bestMatch.id] : [bestMatch.id],
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to search and add the song right now. Please try again.'
        );
      }
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
      setSearching(false);
    }
  };

  const handleAddAlternate = async (altTrack: Track) => {
    if (!user || !autoResult || !onAddTrackToPlaylist) return;
    setAddingAlternateId(altTrack.id);
    setError(null);
    try {
      const alreadyThere = isTrackInPlaylist(altTrack, autoResult.targetPlaylistId);
      if (!alreadyThere) {
        await onAddTrackToPlaylist(altTrack.id, autoResult.targetPlaylistId, altTrack);
      }
      setAutoResult((prev) =>
        prev
          ? {
              ...prev,
              addedTrack: altTrack,
              alreadyPresent: alreadyThere,
              extraAddedIds: Array.from(new Set([...prev.extraAddedIds, altTrack.id])),
            }
          : null
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not add this alternate track.'
      );
    } finally {
      setAddingAlternateId(null);
    }
  };

  const handleSendManualFallback = async () => {
    if (!user) return;
    const trimmedSong = songName.trim();
    const trimmedArtistAlbum = artistOrAlbum.trim();
    const targetTitle =
      playlists.find((p) => p.id === (selectedPlaylistId || DEFAULT_REQUEST_PLAYLIST_ID))
        ?.title || defaultPlaylistTitle;

    const combinedDetails = [
      trimmedArtistAlbum ? `Artist / Album: ${trimmedArtistAlbum}` : '',
      `Target Playlist: ${targetTitle}`,
      feedback.trim() ? `Note: ${feedback.trim()}` : '',
      `Requested by: ${displayName}${user.email ? ` (${user.email})` : ''}`,
    ]
      .filter(Boolean)
      .join('\n');

    setManualFallbackSubmitting(true);
    setError(null);
    try {
      const response = await submitSongRequest({
        songName: trimmedSong,
        feedback: combinedDetails,
      });
      setNoMatchFound(false);
      setManualResult(response);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not send your tune request.'
      );
    } finally {
      setManualFallbackSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="request-song-modal-title"
      onClick={handleClose}
    >
      <div
        className={`w-full max-w-lg max-h-[90dvh] rounded-2xl border shadow-2xl overflow-hidden flex flex-col ${
          isLight
            ? 'bg-gradient-to-b from-white via-[#FAF9FF] to-[#F5F7FF] border-violet-200 text-slate-900 shadow-[0_28px_70px_-18px_rgba(76,29,149,0.25)]'
            : 'bg-[#12121B] border-violet-500/25 text-slate-100 shadow-violet-950/50'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between px-5 py-4 border-b shrink-0 ${
            isLight ? 'border-violet-200/70 bg-white/90' : 'border-white/[0.08]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-violet-600 to-blue-500 flex items-center justify-center text-white shrink-0 shadow-md shadow-violet-950/30">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="request-song-modal-title"
                className={`font-display text-base sm:text-lg font-bold truncate ${
                  isLight ? 'text-slate-900' : 'text-white'
                }`}
              >
                Request &amp; Auto-Add Song
              </h2>
              <p className={`text-xs truncate ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                {user
                  ? 'Search by song & artist/album — automatically added to your playlist'
                  : 'Sign in required for automated song requests'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close request song dialog"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors shrink-0 ${
              isLight
                ? 'text-slate-500 hover:bg-violet-50 hover:text-violet-700'
                : 'text-slate-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          {authLoading ? (
            <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
              <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                Checking your account session...
              </p>
            </div>
          ) : !user ? (
            /* Guest Login Gate */
            <div className="p-5 sm:p-6 space-y-4">
              {authError ? (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300 flex items-center justify-between gap-2">
                  <span>{authError}</span>
                  <button
                    type="button"
                    onClick={clearAuthError}
                    className="font-semibold shrink-0 hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}

              <div
                className={`rounded-2xl border p-5 text-center space-y-3.5 ${
                  isLight
                    ? 'bg-white border-violet-200/80 shadow-sm'
                    : 'bg-white/[0.03] border-white/[0.08]'
                }`}
              >
                <div className="h-14 w-14 mx-auto rounded-full bg-gradient-to-br from-violet-600/25 to-blue-500/25 border border-violet-400/35 flex items-center justify-center text-violet-300">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h3
                    className={`font-display text-base font-bold ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    Sign in required to Request Songs
                  </h3>
                  <p
                    className={`text-xs leading-relaxed max-w-sm mx-auto ${
                      isLight ? 'text-slate-600' : 'text-slate-400'
                    }`}
                  >
                    Only signed-in listeners can use the automated song search and add requested tracks to playlists. Sign in with Google to unlock instant song additions.
                  </p>
                </div>

                <div className="pt-1 flex flex-col sm:flex-row gap-3 sm:gap-2.5">
                  <button
                    type="button"
                    disabled={authActionLoading}
                    onClick={() => void signInWithGoogle()}
                    className="w-full sm:w-auto sm:flex-1 inline-flex h-12 sm:h-11 px-4 items-center justify-center gap-2.5 sm:gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 text-sm sm:text-xs font-semibold text-white shadow-lg shadow-violet-950/40 hover:opacity-95 disabled:opacity-60 shrink-0"
                  >
                    {authActionLoading ? (
                      <Loader2 className="w-[18px] h-[18px] sm:w-4 sm:h-4 animate-spin shrink-0" />
                    ) : (
                      <LogIn className="w-[18px] h-[18px] sm:w-4 sm:h-4 shrink-0" />
                    )}
                    <span>
                      {authActionLoading ? 'Connecting to Google...' : 'Continue with Google'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    className={`w-full sm:w-auto inline-flex h-11 items-center justify-center px-4 rounded-xl border text-sm sm:text-xs font-medium transition-colors shrink-0 ${
                      isLight
                        ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                        : 'border-white/10 text-slate-300 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : autoResult ? (
            /* Automated Match & Added Confirmation */
            <div className="p-5 space-y-4">
              {error ? (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-200">
                  {error}
                </div>
              ) : null}

              <div className="flex items-start gap-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 text-xs">
                  <p className={`font-semibold ${isLight ? 'text-emerald-900' : 'text-white'}`}>
                    {autoResult.alreadyPresent
                      ? `Already in ${autoResult.targetPlaylistTitle}`
                      : `Song Found & Added to ${autoResult.targetPlaylistTitle}`}
                  </p>
                  <p className={isLight ? 'text-emerald-800' : 'text-slate-300'}>
                    {autoResult.alreadyPresent
                      ? 'This track is already available in your selected playlist and ready to stream.'
                      : `Synced live to ${autoResult.targetPlaylistTitle} for all GullyGroove listeners.`}
                  </p>
                </div>
              </div>

              {/* Matched Track Preview Card */}
              <div
                className={`rounded-2xl border p-3.5 flex items-center gap-3.5 ${
                  isLight
                    ? 'bg-white border-violet-200 shadow-sm'
                    : 'bg-[#09090D] border-white/[0.09]'
                }`}
              >
                <div className="h-16 w-16 rounded-xl overflow-hidden bg-[#181826] shrink-0">
                  <ArtworkImage
                    src={autoResult.addedTrack.coverUrl}
                    alt={autoResult.addedTrack.title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p
                    className={`text-sm font-bold truncate ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    {autoResult.addedTrack.title}
                  </p>
                  <p
                    className={`text-xs truncate ${
                      isLight ? 'text-slate-600' : 'text-slate-300'
                    }`}
                  >
                    {autoResult.addedTrack.artist}
                    {autoResult.addedTrack.album
                      ? ` · ${autoResult.addedTrack.album}`
                      : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 border border-violet-500/30 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                      <ListMusic className="w-3 h-3" />
                      {autoResult.targetPlaylistTitle}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium border ${
                        isLight
                          ? 'bg-slate-100 border-slate-200 text-slate-600'
                          : 'bg-white/[0.05] border-white/10 text-slate-400'
                      }`}
                    >
                      <Music2 className="w-2.5 h-2.5" />
                      {autoResult.addedTrack.providerName}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onPlayTrack ? (
                  <button
                    type="button"
                    onClick={() => {
                      const trackToPlay = autoResult.addedTrack;
                      handleClose();
                      onPlayTrack(trackToPlay);
                    }}
                    className="flex-1 inline-flex h-10 items-center justify-center gap-2 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 text-xs font-semibold text-white hover:opacity-95"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Play Now
                  </button>
                ) : null}
                {onOpenPlaylist ? (
                  <button
                    type="button"
                    onClick={() => {
                      const pid = autoResult.targetPlaylistId;
                      handleClose();
                      onOpenPlaylist(pid);
                    }}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 px-4 rounded-xl border text-xs font-medium transition-colors ${
                      isLight
                        ? 'bg-white border-violet-200 text-violet-700 hover:bg-violet-50'
                        : 'bg-white/[0.06] border-white/10 text-white hover:bg-white/[0.12]'
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Playlist
                  </button>
                ) : null}
              </div>

              {/* Alternate Matches to Swap if Desired */}
              {autoResult.alternates.length > 0 ? (
                <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                  <p
                    className={`text-[11px] font-semibold uppercase tracking-wider ${
                      isLight ? 'text-slate-500' : 'text-slate-400'
                    }`}
                  >
                    Different version? Add another match
                  </p>
                  <div className="space-y-1.5">
                    {autoResult.alternates.map((alt) => {
                      const alreadyAdded = autoResult.extraAddedIds.includes(alt.id);
                      const isAdding = addingAlternateId === alt.id;
                      return (
                        <div
                          key={alt.id}
                          className={`flex items-center gap-2.5 rounded-xl border p-2 ${
                            isLight
                              ? 'bg-white border-slate-200'
                              : 'bg-[#09090D]/80 border-white/[0.07]'
                          }`}
                        >
                          <div className="h-10 w-10 rounded-lg overflow-hidden bg-[#181826] shrink-0">
                            <ArtworkImage
                              src={alt.coverUrl}
                              alt={alt.title}
                              className="h-full w-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-xs font-semibold truncate ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}
                            >
                              {alt.title}
                            </p>
                            <p
                              className={`text-[11px] truncate ${
                                isLight ? 'text-slate-500' : 'text-slate-400'
                              }`}
                            >
                              {alt.artist} · {alt.providerName}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isAdding}
                            onClick={() => void handleAddAlternate(alt)}
                            className={`inline-flex h-8 items-center gap-1 px-2.5 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                              alreadyAdded
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : isLight
                                  ? 'bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100'
                                  : 'bg-white/[0.08] text-white border border-white/10 hover:bg-violet-500/25'
                            }`}
                          >
                            {isAdding ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : alreadyAdded ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            {alreadyAdded ? 'Selected' : 'Add'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={handleReset}
                  className={`inline-flex h-10 items-center justify-center gap-1.5 px-4 rounded-xl border text-xs font-medium ${
                    isLight
                      ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10 text-slate-200'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Request Another
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="inline-flex h-10 items-center justify-center px-5 rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 text-xs font-semibold text-white hover:opacity-95"
                >
                  Done
                </button>
              </div>
            </div>
          ) : manualResult ? (
            /* Manual Tune Request Fallback Result */
            <div className="p-5 space-y-4">
              <div className="flex items-start gap-3 rounded-xl bg-violet-500/10 border border-violet-500/25 p-3.5">
                <CheckCircle2 className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <p className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {manualResult.status === 'sent'
                      ? 'Manual Tune Request Sent'
                      : 'Tune Request Submitted'}
                  </p>
                  <p className={isLight ? 'text-slate-600' : 'text-slate-300'}>
                    {manualResult.message}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
                <a
                  href={manualResult.mailtoUrl}
                  className="inline-flex h-10 items-center justify-center gap-2 px-4 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-white transition-colors"
                >
                  <Mail className="w-3.5 h-3.5 text-blue-400" />
                  Open in Email App
                </a>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex h-10 items-center justify-center px-4 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-slate-200"
                >
                  Request Another
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="inline-flex h-10 items-center justify-center px-5 rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 text-xs font-semibold text-white hover:opacity-95"
                >
                  Done
                </button>
              </div>
            </div>
          ) : noMatchFound ? (
            /* No Automated Match Found -> Refine or Send Manual Request */
            <div className="p-5 space-y-4">
              {error ? (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-200">
                  {error}
                </div>
              ) : null}

              <div
                className={`rounded-2xl border p-4 space-y-2 ${
                  isLight
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
                }`}
              >
                <p className="text-xs font-semibold">
                  No automatic match found for “{songName.trim()}”
                </p>
                <p className={`text-xs leading-relaxed ${isLight ? 'text-amber-800' : 'text-amber-200/80'}`}>
                  Try adding the exact Artist/Album name, pasting a direct YouTube song link, or send a manual request so our team can add it for you.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setNoMatchFound(false)}
                  className={`inline-flex h-10 items-center justify-center gap-2 px-4 rounded-xl border text-xs font-medium ${
                    isLight
                      ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.12]'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  Refine Song / Paste YouTube Link
                </button>
                <button
                  type="button"
                  disabled={manualFallbackSubmitting}
                  onClick={() => void handleSendManualFallback()}
                  className="inline-flex h-10 items-center justify-center gap-2 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {manualFallbackSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {manualFallbackSubmitting ? 'Sending...' : 'Send Manual Request'}
                </button>
              </div>
            </div>
          ) : (
            /* Signed-in Automated Song Request Form */
            <form onSubmit={handleSearchAndAdd} className="p-5 space-y-4">
              {/* Signed-in Listener Strip */}
              <div
                className={`rounded-xl border px-3 py-2 flex items-center gap-2.5 text-xs ${
                  isLight
                    ? 'bg-violet-50/70 border-violet-200/70 text-slate-700'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-300'
                }`}
              >
                {photoURL ? (
                  <img
                    src={photoURL}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="h-6 w-6 rounded-full object-cover border border-violet-400/50 shrink-0"
                  />
                ) : (
                  <div className="h-6 w-6 rounded-full bg-gradient-to-br from-violet-600 to-blue-500 flex items-center justify-center text-[10px] font-bold text-white shrink-0">
                    {displayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <span className="truncate">
                  Signed in as <strong className={isLight ? 'text-slate-900' : 'text-white'}>{displayName}</strong>
                </span>
              </div>

              {error ? (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-200">
                  {error}
                </div>
              ) : null}

              {/* Song Name */}
              <div>
                <label
                  htmlFor="request-song-name"
                  className={`block text-xs font-medium mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  Song Name <span className="text-violet-400">*</span>
                </label>
                <div className="relative">
                  <Music2 className="w-4 h-4 text-violet-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="request-song-name"
                    type="text"
                    required
                    value={songName}
                    onChange={(e) => setSongName(e.target.value)}
                    placeholder="e.g. Kesariya, Tum Hi Ho, or paste YouTube link"
                    className={`w-full h-11 rounded-xl border pl-10 pr-3.5 text-sm focus:outline-none focus:border-violet-500 ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400'
                        : 'bg-[#09090D] border-white/10 text-white placeholder:text-slate-500'
                    }`}
                  />
                </div>
              </div>

              {/* Artist or Album Name */}
              <div>
                <label
                  htmlFor="request-artist-album"
                  className={`block text-xs font-medium mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  Artist or Album Name <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <div className="relative">
                  <Disc3 className="w-4 h-4 text-blue-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="request-artist-album"
                    type="text"
                    value={artistOrAlbum}
                    onChange={(e) => setArtistOrAlbum(e.target.value)}
                    placeholder="e.g. Arijit Singh, Aashiqui 2"
                    className={`w-full h-11 rounded-xl border pl-10 pr-3.5 text-sm focus:outline-none focus:border-violet-500 ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400'
                        : 'bg-[#09090D] border-white/10 text-white placeholder:text-slate-500'
                    }`}
                  />
                </div>
              </div>

              {/* Target Playlist Selector (Defaults to All in One) */}
              <div>
                <label
                  htmlFor="request-target-playlist"
                  className={`block text-xs font-medium mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  Target Playlist <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <div className="relative">
                  <ListMusic className="w-4 h-4 text-violet-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="request-target-playlist"
                    value={selectedPlaylistId}
                    onChange={(e) => setSelectedPlaylistId(e.target.value)}
                    className={`w-full h-11 rounded-xl border pl-10 pr-3.5 text-sm focus:outline-none focus:border-violet-500 ${
                      isLight
                        ? 'bg-white border-slate-200 text-slate-900'
                        : 'bg-[#09090D] border-white/10 text-white'
                    }`}
                  >
                    <option value="">
                      {defaultPlaylistTitle} (Default if not selected)
                    </option>
                    {selectablePlaylists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.title}
                      </option>
                    ))}
                  </select>
                </div>
                <p className={`text-[11px] mt-1 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  If no playlist is selected, the song is automatically added to{' '}
                  <strong className={isLight ? 'text-slate-700' : 'text-slate-200'}>
                    {defaultPlaylistTitle}
                  </strong>
                  .
                </p>
              </div>

              {/* Optional Version Note / Feedback */}
              <div>
                <label
                  htmlFor="request-feedback-comment"
                  className={`block text-xs font-medium mb-1.5 ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  Version Note / Comment <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <input
                  id="request-feedback-comment"
                  type="text"
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="e.g. Original studio version, acoustic, lofi..."
                  className={`w-full h-10 rounded-xl border px-3.5 text-xs focus:outline-none focus:border-violet-500 ${
                    isLight
                      ? 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400'
                      : 'bg-[#09090D] border-white/10 text-white placeholder:text-slate-500'
                  }`}
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={handleClose}
                  className={`h-10 px-4 text-xs font-medium rounded-xl border transition-colors ${
                    isLight
                      ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'text-slate-300 hover:text-white border-white/10 hover:bg-white/5'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-10 items-center justify-center gap-2 px-5 text-xs font-semibold text-white rounded-xl bg-gradient-to-r from-violet-600 to-blue-500 hover:opacity-95 disabled:opacity-50 shadow-lg shadow-violet-950/40"
                >
                  {searching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  {searching ? 'Searching & Adding...' : 'Search & Add Song'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
