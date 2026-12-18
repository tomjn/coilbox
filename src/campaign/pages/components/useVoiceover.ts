import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { MediaPlayback } from "../../model";
import { CUE_DEFAULTS, resolvePlayback } from "./MediaPlayer";

/** What {@link useCueMedia} gives a player, its captions and the page. */
export interface CueMedia<T extends HTMLMediaElement = HTMLMediaElement> {
  /** For the one element these drive. */
  ref: RefObject<T | null>;
  playing: boolean;
  muted: boolean;
  /** Seconds into the media. Read on every animation frame while it plays. */
  time: number;
  /** Seconds, or 0 until the element knows. */
  duration: number;
  /** Plays when paused and pauses when playing. */
  toggle: () => void;
  restart: () => void;
  seek: (seconds: number) => void;
  setMuted: (muted: boolean) => void;
  pause: () => void;
  /** The webview refused to start the sound without a click. */
  blocked: boolean;
}

/** The voiceover's, for the one `<audio>` element {@link VoiceoverAudio} renders. */
export type Voiceover = CueMedia<HTMLAudioElement>;

/** A play() that was cut short by a pause() is not a refusal. */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Drives one `<audio>` or `<video>` cue. Everything else reads what it returns,
 * so the player, the captions and any later layout share one clock.
 *
 * With `autoplay` on it asks the element to play on arrival. When the webview
 * refuses, `blocked` turns true and the player shows a Play button. It never
 * starts the sound muted in its place.
 */
export function useCueMedia<T extends HTMLMediaElement>(
  src: string | undefined,
  playback: MediaPlayback | undefined,
): CueMedia<T> {
  const ref = useRef<T>(null);
  const {
    autoplay,
    loop,
    muted: startMuted,
  } = resolvePlayback(playback, CUE_DEFAULTS);
  const [playing, setPlaying] = useState(false);
  const [muted, setMutedState] = useState(startMuted);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [blocked, setBlocked] = useState(false);

  // Set imperatively, as `useMediaControls` does, because React's `muted`
  // attribute is unreliable on first mount.
  useEffect(() => {
    const el = ref.current;
    if (!el || !src) return;
    el.muted = startMuted;
    el.loop = loop;
    setMutedState(el.muted);
  }, [src, startMuted, loop]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !src) return;
    let cancelled = false;
    const readDuration = () =>
      setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    const readTime = () => setTime(el.currentTime);
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      readTime();
    };
    const onVolume = () => setMutedState(el.muted);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onPause);
    el.addEventListener("volumechange", onVolume);
    el.addEventListener("loadedmetadata", readDuration);
    el.addEventListener("durationchange", readDuration);
    el.addEventListener("seeked", readTime);
    el.addEventListener("timeupdate", readTime);
    setPlaying(!el.paused);
    readDuration();
    readTime();

    if (autoplay) {
      // Any other refusal gets the same answer, a Play button.
      Promise.resolve(el.play()).catch((error) => {
        if (!cancelled && !isAbort(error)) setBlocked(true);
      });
    }

    return () => {
      cancelled = true;
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onPause);
      el.removeEventListener("volumechange", onVolume);
      el.removeEventListener("loadedmetadata", readDuration);
      el.removeEventListener("durationchange", readDuration);
      el.removeEventListener("seeked", readTime);
      el.removeEventListener("timeupdate", readTime);
      el.pause();
    };
  }, [src, autoplay]);

  // The element's own time events are too coarse for a caption, so read the
  // clock on every frame while it plays.
  useEffect(() => {
    const el = ref.current;
    if (!playing || !el) return;
    let frame = 0;
    const tick = () => {
      setTime(el.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const play = useCallback((el: T) => {
    Promise.resolve(el.play()).then(
      () => setBlocked(false),
      (error) => {
        if (!isAbort(error)) setBlocked(true);
      },
    );
  }, []);

  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) play(el);
    else el.pause();
  }, [play]);

  const restart = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = 0;
    setTime(0);
    play(el);
  }, [play]);

  const seek = useCallback(
    (seconds: number) => {
      const el = ref.current;
      if (!el) return;
      const top = duration > 0 ? duration : seconds;
      const next = Math.min(Math.max(seconds, 0), top);
      el.currentTime = next;
      setTime(next);
    },
    [duration],
  );

  const setMuted = useCallback((next: boolean) => {
    const el = ref.current;
    if (!el) return;
    el.muted = next;
    setMutedState(next);
  }, []);

  const pause = useCallback(() => ref.current?.pause(), []);

  return {
    ref,
    playing,
    muted,
    time,
    duration,
    toggle,
    restart,
    seek,
    setMuted,
    pause,
    blocked,
  };
}

/**
 * The briefing's voiceover. It owns the one audio element on the page.
 */
export function useVoiceover(
  src: string | undefined,
  playback: MediaPlayback | undefined,
): Voiceover {
  return useCueMedia<HTMLAudioElement>(src, playback);
}
