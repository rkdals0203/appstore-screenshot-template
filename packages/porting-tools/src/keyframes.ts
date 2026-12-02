/**
 * Picks keyframe candidates from a screen recording, the way an editor scrubs a take for the
 * moments worth a still. It only proposes: the user's AI looks at the candidates and recommends.
 *
 * Frames are compared as small grey thumbnails. A Simulator recording stores a frame only when the
 * screen changes, so a screen the app rested on is one frame followed by a gap; a game or animation
 * changes every frame and never rests, so its moments are chosen by how different they look.
 */

/** One decoded frame: its presentation time and a grey thumbnail (row-major, one byte per pixel). */
export interface ScannedFrame {
  t: number
  pixels: Uint8Array
}

export interface KeyframeScan {
  /** Recording size in pixels, before any rotation. */
  width: number
  height: number
  duration: number
  thumbWidth: number
  thumbHeight: number
  frames: ScannedFrame[]
}

export interface KeyframeCandidate {
  frameIndex: number
  t: number
  /**
   * settled: the frame the screen rested on; from `t` the screen stayed visibly the same for `rest`
   * seconds (a small animation such as a pulsing button does not end the rest).
   * moment: picked from continuous motion because it looks unlike the others.
   */
  kind: 'settled' | 'moment'
  rest: number
}

/**
 * A visible change: mean absolute grey difference on the thumbnail, from 0 to 1.
 * Measured on a Simulator recording (11-30): the same screen seen again differs by under 0.001,
 * a re-sorted list or an open menu by 0.004 and more, another screen by 0.03 and more.
 */
export const VISIBLE_CHANGE = 0.002
/** A screen shown for at least this long rested; transitions and launch animations last less. */
export const SETTLED_SECONDS = 1
/** In continuous motion, one moment is proposed for every this many seconds of it. */
export const MOMENT_SPACING_SECONDS = 3
export const DEFAULT_KEYFRAME_LIMIT = 24
/** Thumbnails keep the recording's shape with this shorter side, so portrait and landscape weigh alike. */
const THUMB_SHORT_SIDE = 64

export function thumbnailSize(width: number, height: number) {
  const scale = THUMB_SHORT_SIDE / Math.min(width, height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export function frameDistance(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length || !a.length) throw new Error('keyframe-thumbnail-size-mismatch')
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!)
  return sum / (a.length * 255)
}

interface Segment {
  first: number
  last: number
  start: number
  end: number
}

/** Runs of frames that stay within a visible change of the run's first frame. */
function segments(scan: KeyframeScan): Segment[] {
  const { frames } = scan
  const runs: Segment[] = []
  let first = 0
  for (let i = 1; i <= frames.length; i++) {
    if (i < frames.length && frameDistance(frames[first]!.pixels, frames[i]!.pixels) <= VISIBLE_CHANGE) continue
    const end = i < frames.length ? frames[i]!.t : Math.max(scan.duration, frames[i - 1]!.t)
    runs.push({ first, last: i - 1, start: frames[first]!.t, end })
    first = i
  }
  return runs
}

/** Frames compared per stretch of motion: a long game take keeps every few frames, which still differ. */
const MOTION_POOL_LIMIT = 1500

/** Greedy farthest-point picks: each next frame is the one least like everything chosen so far. */
function distinctFrames(scan: KeyframeScan, stretch: number[], count: number, chosen: number[]) {
  const stride = Math.ceil(stretch.length / MOTION_POOL_LIMIT)
  const pool = stretch.filter((_, i) => i % stride === 0)
  const distance = (a: number, b: number) => frameDistance(scan.frames[a]!.pixels, scan.frames[b]!.pixels)
  const nearest = new Map(pool.map(index => [index, Infinity]))
  const picks: number[] = []
  const take = (pick: number) => {
    picks.push(pick)
    nearest.delete(pick)
    for (const [index, best] of nearest) nearest.set(index, Math.min(best, distance(index, pick)))
  }
  for (const other of chosen) {
    for (const [index, best] of nearest) nearest.set(index, Math.min(best, distance(index, other)))
  }
  while (picks.length < count && nearest.size) {
    let pick = -1, far = -1
    for (const [index, best] of nearest) if (best > far) { far = best; pick = index }
    // Nothing chosen yet: start in the middle of the motion.
    if (far === Infinity) pick = pool[Math.floor(pool.length / 2)]!
    else if (far <= VISIBLE_CHANGE) break
    take(pick)
  }
  return picks
}

/**
 * Settled screens first (longest rest wins when the same screen came back), then moments from
 * stretches of continuous motion. Returned in recording order; at most `limit`.
 */
export function selectKeyframes(scan: KeyframeScan, options: { limit?: number } = {}): KeyframeCandidate[] {
  const limit = options.limit ?? DEFAULT_KEYFRAME_LIMIT
  if (!Number.isInteger(limit) || limit < 1) throw new Error('keyframe-limit-invalid')
  if (!scan.frames.length) return []
  const runs = segments(scan)
  const settled = runs.filter(run => run.end - run.start >= SETTLED_SECONDS)
    .sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)
  const chosen: KeyframeCandidate[] = []
  for (const run of settled) {
    if (chosen.length >= limit) break
    // How long a frame of the run stayed on screen: until the next stored frame, or the run's end.
    const held = (index: number) => (index < run.last ? scan.frames[index + 1]!.t : run.end) - scan.frames[index]!.t
    // The frame the screen rested on is the one shown longest. Before it may come the tail of the
    // animation that brought the screen in; after it, the first frame of the next change (a menu
    // beginning to open), shown for an instant and too small a change to end the run. A tie goes to
    // the later frame.
    let rested = run.first
    for (let index = run.first + 1; index <= run.last; index++) if (held(index) >= held(rested)) rested = index
    const frame = scan.frames[rested]!
    if (chosen.some(c => frameDistance(scan.frames[c.frameIndex]!.pixels, frame.pixels) <= VISIBLE_CHANGE)) continue
    chosen.push({ frameIndex: rested, t: frame.t, kind: 'settled', rest: round(run.end - frame.t) })
  }
  // Stretches with no resting screen: launch animations, games, scrolling.
  const stretches: { frames: number[]; span: number }[] = []
  let current: number[] = [], stretchStart = 0, stretchEnd = 0
  const flush = () => {
    if (current.length && stretchEnd - stretchStart >= MOMENT_SPACING_SECONDS) stretches.push({ frames: current, span: stretchEnd - stretchStart })
    current = []
  }
  for (const run of runs) {
    if (run.end - run.start >= SETTLED_SECONDS) { flush(); continue }
    if (!current.length) stretchStart = run.start
    stretchEnd = run.end
    for (let i = run.first; i <= run.last; i++) current.push(i)
  }
  flush()
  for (const stretch of stretches) {
    if (chosen.length >= limit) break
    const wanted = Math.min(limit - chosen.length, Math.floor(stretch.span / MOMENT_SPACING_SECONDS))
    for (const index of distinctFrames(scan, stretch.frames, wanted, chosen.map(c => c.frameIndex))) {
      chosen.push({ frameIndex: index, t: scan.frames[index]!.t, kind: 'moment', rest: 0 })
    }
  }
  return chosen.sort((a, b) => a.t - b.t)
}

const round = (value: number) => Math.round(value * 100) / 100
