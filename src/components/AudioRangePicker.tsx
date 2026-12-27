import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, PanResponder, Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Rect} from 'react-native-svg';
import {useFocusEffect} from '@react-navigation/native';

import {AudioPreviewBridge, MediaEditBridge, onPreviewPosition} from '@/native/FileBridge';
import {makeStyles, radius, space, type, useTheme} from '@/theme';

export type PickerState = 'loading' | 'ready' | 'failed';

type Props = {
  uri: string;
  /** `range`: a start handle and an end handle. `window`: one block of fixed length to slide. */
  mode: 'range' | 'window';
  /** The fixed length of the block in `window` mode. */
  windowMs?: number;
  /** Ringtone only: the part fades in and out, and the preview plays it that way. */
  fade?: boolean;
  /** True while the file is being converted, so the preview is quiet and the bar is still. */
  locked?: boolean;
  onState: (state: PickerState) => void;
  /** endMs is 0 when the cut runs to the very end of the sound. */
  onChange: (startMs: number, endMs: number) => void;
};

const MIN_MS = 500;
const NUDGE_MS = 1000;
const BARS = 200;
const BAR_H = 84;
const PAD = 14;
/** What is heard after letting go of a handle. */
const GLANCE_MS = 3000;

const pad = (n: number) => String(n).padStart(2, '0');

/** m:ss.s, which is also a time the converter accepts when it is typed. */
export const msToClock = (ms: number) => {
  const r = Math.max(0, Math.round(ms / 100) * 100);
  const h = Math.floor(r / 3600000);
  const m = Math.floor(r / 60000) % 60;
  const s = Math.floor(r / 1000) % 60;
  const t = Math.floor((r % 1000) / 100);
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}.${t}` : `${m}:${pad(s)}.${t}`;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Choose where a cut starts and ends by looking at the sound and listening to it.
 *
 * The bar is the whole sound drawn as a waveform. Touch it to move the nearest handle,
 * or nudge a handle a second at a time for a finer cut. When a handle is let go the
 * phone plays three seconds from it, and Play plays exactly the part that will be kept.
 * For a ringtone the whole kept part is one block to slide, played on repeat with the
 * same fades the file will have.
 *
 * The waveform, the touch handling and the player follow the trim screen of the
 * All-in-One File Converter app.
 *
 * It reports `failed` when the file's length cannot be read, and the screen then goes
 * back to typed times, so a file that cannot be previewed can still be cut.
 */
export const AudioRangePicker = ({uri, mode, windowMs = 20000, fade = false, locked = false, onState, onChange}: Props) => {
  const styles = useStyles();
  const {palette} = useTheme();

  const [duration, setDuration] = useState(0);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState<number | null>(null);
  const [playError, setPlayError] = useState(false);
  const [track, setTrack] = useState({x0: 0, w: 0});

  // The drag handlers are made once, so they read the live values from here.
  const live = useRef({start: 0, end: 0, duration: 0, windowMs, track, mode});
  live.current.windowMs = windowMs;
  live.current.track = track;
  live.current.mode = mode;
  const report = useRef(onChange);
  report.current = onChange;

  // ---- the preview player ----------------------------------------------------------

  const loaded = useRef(false);
  const effects = useRef<[number, number, number, boolean]>([1, 0, 0, false]);

  const ensureLoaded = useCallback(async () => {
    if (loaded.current) return true;
    try {
      await AudioPreviewBridge.load(uri);
      loaded.current = true;
      AudioPreviewBridge.setEffects(...effects.current);
      return true;
    } catch {
      return false;
    }
  }, [uri]);

  const play = useCallback(
    async (from: number, to: number) => {
      if (!(await ensureLoaded())) {
        setPlayError(true);
        return;
      }
      setPlayError(false);
      AudioPreviewBridge.play(from, to);
      setPlaying(true);
    },
    [ensureLoaded],
  );

  const pause = useCallback(() => {
    AudioPreviewBridge.pause();
    setPlaying(false);
  }, []);
  const pauseRef = useRef(pause);
  pauseRef.current = pause;
  const playRef = useRef(play);
  playRef.current = play;

  // A ringtone repeats and fades the way the saved file will; a trim plays straight.
  useEffect(() => {
    effects.current = mode === 'window' ? [1, fade ? 1500 : 0, fade ? 2000 : 0, true] : [1, 0, 0, false];
    if (loaded.current) AudioPreviewBridge.setEffects(...effects.current);
  }, [mode, fade]);

  useEffect(
    () =>
      onPreviewPosition(p => {
        if (p.positionMs < 0) {
          // The app went to the background and the player was let go.
          loaded.current = false;
          setPlaying(false);
          return;
        }
        setPos(p.positionMs);
        setPlaying(p.playing);
      }),
    [],
  );

  // Leaving the screen, or the screen going away, stops the sound.
  useFocusEffect(
    useCallback(
      () => () => {
        AudioPreviewBridge.release();
        loaded.current = false;
        setPlaying(false);
      },
      [],
    ),
  );
  useEffect(
    () => () => {
      AudioPreviewBridge.release();
    },
    [],
  );

  useEffect(() => {
    if (locked) pauseRef.current();
  }, [locked]);

  // ---- the sound itself ------------------------------------------------------------

  const apply = (s: number, e: number) => {
    live.current.start = s;
    live.current.end = e;
    setStart(s);
    setEnd(e);
    report.current(s, e >= live.current.duration - 50 ? 0 : e);
  };

  useEffect(() => {
    let alive = true;
    onState('loading');
    loaded.current = false;
    setPeaks(null);
    setDuration(0);
    setPos(null);
    (async () => {
      try {
        const info = await MediaEditBridge.probe(uri);
        if (!alive) return;
        if (!info.hasAudio || !info.durationMs || info.durationMs < MIN_MS * 2) {
          onState('failed');
          return;
        }
        const d = Math.round(info.durationMs);
        live.current.duration = d;
        setDuration(d);
        apply(0, live.current.mode === 'window' ? Math.min(live.current.windowMs, d) : d);
        onState('ready');
        // The picture of the sound follows; the bar is usable before it arrives.
        MediaEditBridge.waveform(uri, BARS)
          .then(p => alive && setPeaks(p))
          .catch(() => alive && setPeaks(Array(BARS).fill(0.05)));
      } catch {
        if (alive) onState('failed');
      }
    })();
    return () => {
      alive = false;
    };
    // Only a different file starts this over; the rest is read live.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri]);

  // A ringtone's length changed: keep the block inside the sound.
  useEffect(() => {
    const d = live.current.duration;
    if (mode !== 'window' || !d) return;
    const len = Math.min(windowMs, d);
    const s = clamp(live.current.start, 0, d - len);
    pauseRef.current();
    apply(s, s + len);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowMs, mode]);

  // ---- touch -----------------------------------------------------------------------

  const grab = useRef({which: 'start' as 'start' | 'end', offset: 0});

  const pan = useMemo(() => {
    const at = (pageX: number) => {
      const {track: tr, duration: d} = live.current;
      const f = tr.w > 0 ? clamp((pageX - tr.x0) / tr.w, 0, 1) : 0;
      return f * d;
    };
    const move = (v: number) => {
      const L = live.current;
      if (L.mode === 'window') {
        const len = L.end - L.start;
        const s = Math.round((v - grab.current.offset) / 100) * 100;
        const ns = clamp(s, 0, L.duration - len);
        apply(ns, ns + len);
      } else if (grab.current.which === 'start') {
        apply(clamp(Math.round(v / 100) * 100, 0, L.end - MIN_MS), L.end);
      } else {
        apply(L.start, clamp(Math.round(v / 100) * 100, L.start + MIN_MS, L.duration));
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // A scrolling screen must not take the drag away half way along the bar.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        pauseRef.current();
        const L = live.current;
        const v = at(e.nativeEvent.pageX);
        if (L.mode === 'window') {
          // A touch outside the block centres it there; inside, it drags from that point.
          const len = L.end - L.start;
          grab.current.offset = v >= L.start && v <= L.end ? v - L.start : len / 2;
        } else {
          grab.current.which = Math.abs(v - L.start) <= Math.abs(v - L.end) ? 'start' : 'end';
        }
        move(v);
      },
      onPanResponderMove: e => move(at(e.nativeEvent.pageX)),
      onPanResponderRelease: () => {
        const L = live.current;
        if (L.mode === 'window') {
          playRef.current(L.start, L.end);
        } else if (grab.current.which === 'start') {
          playRef.current(L.start, Math.min(L.start + GLANCE_MS, L.end));
        } else {
          playRef.current(Math.max(L.start, L.end - GLANCE_MS), L.end);
        }
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const area = useRef<View>(null);
  const measure = () =>
    area.current?.measureInWindow((x, _y, width) => setTrack({x0: x + PAD, w: Math.max(0, width - PAD * 2)}));

  const nudge = (which: 'start' | 'end', by: number) => {
    pause();
    if (which === 'start') {
      const len = end - start;
      const s = clamp(start + by, 0, mode === 'window' ? duration - len : end - MIN_MS);
      apply(s, mode === 'window' ? s + len : end);
    } else {
      apply(start, clamp(end + by, start + MIN_MS, duration));
    }
  };

  const toggle = () => {
    if (locked) return;
    if (playing) {
      pause();
      return;
    }
    play(start, end >= duration - 50 ? 0 : end);
  };

  if (duration === 0) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={palette.inkFaint} />
        <Text style={styles.loadingText}>Reading the sound…</Text>
      </View>
    );
  }

  const w = track.w;
  const fs = start / duration;
  const fe = end / duration;
  const loudest = peaks ? Math.max(0.05, ...peaks) : 1;
  const bw = peaks && w > 0 ? w / peaks.length : 0;
  const head = pos != null && playing ? clamp(pos / duration, 0, 1) * w : null;
  const into = pos == null ? 0 : clamp(pos, start, end) - start;

  return (
    <View style={styles.root}>
      <View style={styles.times}>
        <Time label="Start" value={msToClock(start)} />
        <Time label="Length" value={msToClock(end - start)} />
        <Time label="End" value={msToClock(end)} align="right" />
      </View>

      <View ref={area} onLayout={measure} {...pan.panHandlers} style={styles.area}>
        <View style={[styles.plot, {height: BAR_H}]} pointerEvents="none">
          {peaks && w > 0 ? (
            <Svg width={w} height={BAR_H}>
              {peaks.map((p, i) => {
                const f = (i + 0.5) / peaks.length;
                const bh = Math.max(2, (p / loudest) * (BAR_H - 12));
                const inside = f >= fs && f <= fe;
                return (
                  <Rect
                    key={i}
                    x={i * bw + bw * 0.18}
                    y={(BAR_H - bh) / 2}
                    width={Math.max(1, bw * 0.64)}
                    height={bh}
                    rx={Math.min(1.5, bw * 0.3)}
                    fill={palette.ink}
                    opacity={inside ? 0.8 : 0.22}
                  />
                );
              })}
              {head != null ? <Rect x={clamp(head - 1, 0, w - 2)} y={0} width={2} height={BAR_H} fill={palette.danger} /> : null}
            </Svg>
          ) : (
            <View style={styles.flat} />
          )}
        </View>

        {w > 0 ? (
          mode === 'window' ? (
            <View
              pointerEvents="none"
              accessibilityLabel="The part that is kept. Drag to slide it."
              style={[styles.window, {left: PAD + fs * w, width: Math.max(28, (fe - fs) * w)}]}
            />
          ) : (
            <>
              <View pointerEvents="none" style={[styles.edge, {left: PAD + fs * w - 2}]}>
                <View style={styles.knob} />
              </View>
              <View pointerEvents="none" style={[styles.edge, {left: PAD + fe * w - 2}]}>
                <View style={styles.knob} />
              </View>
            </>
          )
        ) : null}
      </View>

      <View style={styles.nudges}>
        <Nudges label="Start" onMinus={() => nudge('start', -NUDGE_MS)} onPlus={() => nudge('start', NUDGE_MS)} />
        {mode === 'range' ? (
          <Nudges label="End" onMinus={() => nudge('end', -NUDGE_MS)} onPlus={() => nudge('end', NUDGE_MS)} />
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Stop listening' : 'Listen to the part that is kept'}
        onPress={toggle}
        disabled={locked}
        style={[styles.play, playing && styles.playOn]}>
        <Text style={[styles.playText, playing && styles.playTextOn]}>
          {playing ? `Stop   ${msToClock(into)} / ${msToClock(end - start)}` : 'Play the part that is kept'}
        </Text>
      </Pressable>
      <Text style={styles.hint}>
        {mode === 'window'
          ? 'Slide the block to choose the part. It plays on repeat with the fades it will have.'
          : 'Touch the bar to move the nearest handle. Let go to hear three seconds from it.'}
      </Text>
      {playError ? <Text style={styles.warn}>This sound could not be played here, but it can still be cut.</Text> : null}
    </View>
  );
};

const Time = ({label, value, align}: {label: string; value: string; align?: 'right'}) => {
  const styles = useStyles();
  return (
    <View style={[styles.time, align === 'right' && styles.timeRight]}>
      <Text style={styles.timeLabel}>{label}</Text>
      <Text style={styles.timeValue}>{value}</Text>
    </View>
  );
};

const Nudges = ({label, onMinus, onPlus}: {label: string; onMinus: () => void; onPlus: () => void}) => {
  const styles = useStyles();
  return (
    <View style={styles.nudge}>
      <Text style={styles.nudgeLabel}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label} one second earlier`} onPress={onMinus} style={styles.step}>
        <Text style={styles.stepText}>−1 s</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label} one second later`} onPress={onPlus} style={styles.step}>
        <Text style={styles.stepText}>+1 s</Text>
      </Pressable>
    </View>
  );
};

const useStyles = makeStyles(palette => StyleSheet.create({
  loading: {flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.lg},
  loadingText: {...type.caption, color: palette.inkFaint},
  root: {
    backgroundColor: palette.surface,
    borderRadius: radius.card,
    padding: space.lg,
    marginTop: space.lg,
    gap: space.md,
  },
  times: {flexDirection: 'row', justifyContent: 'space-between'},
  time: {flex: 1},
  timeRight: {alignItems: 'flex-end'},
  timeLabel: {...type.caption, color: palette.inkFaint},
  timeValue: {...type.title, color: palette.ink},
  area: {height: BAR_H, justifyContent: 'center'},
  plot: {marginHorizontal: PAD, justifyContent: 'center'},
  flat: {height: 4, borderRadius: 2, backgroundColor: palette.hairline},
  edge: {position: 'absolute', top: 0, bottom: 0, width: 4, backgroundColor: palette.ink, alignItems: 'center', justifyContent: 'center'},
  knob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: palette.surface,
    borderWidth: 3,
    borderColor: palette.ink,
  },
  window: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    borderWidth: 2,
    borderRadius: radius.chip,
    borderColor: palette.ink,
    backgroundColor: palette.surfaceSunk,
    opacity: 0.35,
  },
  nudges: {flexDirection: 'row', justifyContent: 'space-between', gap: space.md},
  nudge: {flexDirection: 'row', alignItems: 'center', gap: space.sm},
  nudgeLabel: {...type.caption, color: palette.inkSoft},
  step: {
    paddingHorizontal: space.md,
    paddingVertical: 8,
    borderRadius: radius.chip,
    borderWidth: 1,
    borderColor: palette.hairline,
    backgroundColor: palette.canvas,
  },
  stepText: {...type.caption, color: palette.ink},
  play: {
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: palette.ink,
  },
  playOn: {backgroundColor: palette.ink},
  playText: {...type.section, color: palette.ink},
  playTextOn: {color: palette.canvas},
  hint: {...type.caption, color: palette.inkFaint},
  warn: {...type.caption, color: palette.inkSoft},
}));
