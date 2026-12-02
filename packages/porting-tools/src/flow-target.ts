/**
 * Describing what was tapped, and finding it again on a replay. Pure functions over the runner's
 * element list, so the decisions are testable without a Simulator. The rule throughout: when the
 * evidence does not single out one element, refuse rather than guess (agent-device, serve-sim and
 * AXe made the same choice).
 */
import type { FlowTarget } from './app-flow.js'

/** One element as the runner lists it; frames are [x, y, width, height] in points. */
export type ScreenElement = {
  type: string
  frame: [number, number, number, number]
  parent?: number
  id?: string
  label?: string
  title?: string
  value?: string
  placeholder?: string
  enabled?: false
  selected?: true
}
export type AppFrame = { width: number, height: number }
type Rect = [number, number, number, number]

const CONTAINERS = new Set(['application', 'window'])
/**
 * A kept picture counts as found only when its best place is clearly better than any other place.
 * 12-01 on Reverse Mic (edge matching): right places scored 0.995–1.0 with the next place at least
 * 0.43 lower; repeated icons and absent buttons left 0.06 or less between first and second. These
 * values sit between the two groups and are to be measured again as more apps are tried.
 */
export const PICTURE_MIN_SCORE = 0.9
export const PICTURE_MIN_MARGIN = 0.25

const round = (value: number) => Math.round(value * 10000) / 10000
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const contains = ([x, y, w, h]: Rect, [px, py]: [number, number]) => px >= x && px <= x + w && py >= y && py <= y + h
const area = ([, , w, h]: Rect) => w * h
/** Gap between two rectangles (0 when they touch or overlap). */
function gap([ax, ay, aw, ah]: Rect, [bx, by, bw, bh]: Rect) {
  const dx = Math.max(0, bx - (ax + aw), ax - (bx + bw)), dy = Math.max(0, by - (ay + ah), ay - (by + bh))
  return Math.hypot(dx, dy)
}

export const toShares = (rect: Rect, app: AppFrame): Rect => [round(clamp(rect[0] / app.width)), round(clamp(rect[1] / app.height)),
  round(clamp(rect[2] / app.width)), round(clamp(rect[3] / app.height))]
export const toPoints = (rect: Rect, app: AppFrame): Rect => [rect[0] * app.width, rect[1] * app.height, rect[2] * app.width, rect[3] * app.height]

/** Elements whose frame is not the same as their parent's: what a reader of the screen would call a thing. */
export function visibleElements(elements: ScreenElement[]) {
  return elements.map((element, index) => ({ element, index })).filter(({ element }) => {
    if (CONTAINERS.has(element.type)) return false
    const parent = element.parent === undefined ? undefined : elements[element.parent]
    const wrapper = parent && parent.frame.every((value, i) => value === element.frame[i])
    return !wrapper || Boolean(element.id || element.label || element.value)
  })
}

function ancestors(elements: ScreenElement[], index: number) {
  const chain: number[] = []
  for (let at = elements[index]?.parent; at !== undefined; at = elements[at]?.parent) chain.push(at)
  return chain
}

/** Role and position among same-role siblings, for each element from the app down to this one. */
function pathOf(elements: ScreenElement[], index: number) {
  return [...ancestors(elements, index).reverse(), index].map(at => {
    const element = elements[at]!
    const siblings = elements.map((item, i) => ({ item, i })).filter(({ item }) => item.parent === element.parent && item.type === element.type)
    return `${element.type}:${siblings.findIndex(({ i }) => i === at)}`
  })
}

/** Labels of the two texts closest to the element (not inside it), nearest first. */
function nearTexts(elements: ScreenElement[], index: number) {
  const element = elements[index]!
  const inside = new Set<number>()
  for (let i = 0; i < elements.length; i++) if (ancestors(elements, i).includes(index)) inside.add(i)
  return elements.map((item, i) => ({ item, i }))
    .filter(({ item, i }) => i !== index && !inside.has(i) && item.type === 'text' && item.label)
    .map(({ item }) => ({ label: item.label!.slice(0, 200), gap: gap(element.frame, item.frame) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 2)
    .map(({ label }) => label)
}

/** The most specific element under a point: the smallest one that contains it, the deepest on a tie. */
export function elementAt(elements: ScreenElement[], point: [number, number]) {
  let best = -1
  elements.forEach((element, index) => {
    if (CONTAINERS.has(element.type) || !contains(element.frame, point)) return
    if (best < 0 || area(element.frame) <= area(elements[best]!.frame)) best = index
  })
  return best < 0 ? null : best
}

/** What a step records about the element under `point` (in points). */
export function describeTarget(elements: ScreenElement[], app: AppFrame, point: [number, number]): { target: FlowTarget, index: number | null } {
  const shares: [number, number] = [round(clamp(point[0] / app.width)), round(clamp(point[1] / app.height))]
  // No tree (the app refused it): nothing is known but the point and, later, the kept picture.
  if (!elements.length) return { index: null, target: { type: 'unknown', frame: [0, 0, 1, 1], point: shares } }
  const index = elementAt(elements, point)
  if (index === null) return { index, target: { type: 'screen', frame: [0, 0, 1, 1], point: shares } }
  const element = elements[index]!
  const near = nearTexts(elements, index)
  return {
    index,
    target: {
      ...(element.id ? { id: element.id.slice(0, 300) } : {}),
      ...(element.label ? { label: element.label.slice(0, 500) } : {}),
      type: element.type.slice(0, 40),
      frame: toShares(element.frame, app),
      point: shares,
      ...(near.length ? { near } : {}),
      path: pathOf(elements, index).slice(-80),
    },
  }
}

/** The part of `within` (points) inside a square of `side` around `point`: what a tap is about. */
export function rectAround(point: [number, number], within: Rect, app: AppFrame, side = 120): Rect {
  const [x, y, w, h] = within, [px, py] = point
  const left = Math.max(x, px - side / 2, 0), top = Math.max(y, py - side / 2, 0)
  const right = Math.min(x + w, px + side / 2, app.width), bottom = Math.min(y + h, py + side / 2, app.height)
  return [Math.round(left), Math.round(top), Math.max(1, Math.round(right - left)), Math.max(1, Math.round(bottom - top))]
}

/** The rectangle to keep a picture of, and to watch for the tap's effect: the element around the tap point. */
export function pictureRect(target: FlowTarget, app: AppFrame): Rect {
  return rectAround([target.point[0] * app.width, target.point[1] * app.height], toPoints(target.frame, app), app)
}

export type Found = { status: 'found', by: 'id' | 'label' | 'near', index: number, point: [number, number], frame: Rect }
export type NotFound = { status: 'ambiguous' | 'missing', by: 'id' | 'label' | 'near' | null, candidates: number[] }

/** Same place inside the found element as inside the recorded one, in points. */
function pointIn(target: FlowTarget, frame: Rect): [number, number] {
  const [tx, ty, tw, th] = target.frame
  const fx = tw > 0 ? (target.point[0] - tx) / tw : 0.5, fy = th > 0 ? (target.point[1] - ty) / th : 0.5
  return [frame[0] + clamp(fx) * frame[2], frame[1] + clamp(fy) * frame[3]]
}

/**
 * Finds the recorded target on the current screen by what the app says about its elements:
 * identifier, then name, then, for elements with neither, the texts beside it. `translate` gives the
 * strings a recorded text may read as now (itself, and its translation when replaying in another
 * language). Narrowing uses only exact facts (role, name, nearby texts, tree position), never
 * "closest to where it was".
 */
export function findTarget(target: FlowTarget, elements: ScreenElement[], translate: (text: string) => string[] = text => [text]): Found | NotFound {
  const pool = elements.map((element, index) => ({ element, index })).filter(({ element }) => !CONTAINERS.has(element.type))
  const labels = target.label ? translate(target.label) : []
  const parts = target.contains ? translate(target.contains) : []
  // By the part the step's maker chose when there is one, else by the whole label.
  const named = (element: ScreenElement) => target.contains ? parts.some(part => (element.label ?? '').includes(part)) : labels.includes(element.label ?? '')
  const wantedNear = new Set((target.near ?? []).flatMap(translate))
  const path = target.path?.join('/')
  const nearCount = (index: number) => nearTexts(elements, index).filter(label => wantedNear.has(label)).length
  // Each filter applies only if it keeps someone; the outcome is one element or a refusal.
  const narrow = (items: typeof pool) => {
    const filters: Array<(item: (typeof pool)[number]) => boolean> = [
      ({ element }) => element.type === target.type,
      ({ element }) => !(target.label || target.contains) || named(element),
    ]
    let left = items
    for (const keep of filters) {
      const kept = left.filter(keep)
      if (kept.length) left = kept
    }
    if (left.length > 1 && wantedNear.size) {
      const best = Math.max(...left.map(({ index }) => nearCount(index)))
      if (best > 0) left = left.filter(({ index }) => nearCount(index) === best)
    }
    // Place in the tree tells apart only twins: elements the app names identically (two players' Ready
    // buttons). Different elements that both match a chosen part of a name stay a refusal, since their
    // order can change (a list sorted by date).
    const twins = left.every(({ element }) => element.label === left[0]!.element.label && element.id === left[0]!.element.id)
    if (left.length > 1 && path && twins) {
      const same = left.filter(({ index }) => pathOf(elements, index).join('/') === path)
      if (same.length) left = same
    }
    return left
  }
  const decide = (by: Found['by'], items: typeof pool): Found | NotFound | null => {
    if (!items.length) return null
    const left = narrow(items)
    if (left.length === 1) {
      const { element, index } = left[0]!
      return { status: 'found', by, index, point: pointIn(target, element.frame), frame: element.frame }
    }
    return { status: 'ambiguous', by, candidates: left.map(({ index }) => index) }
  }
  if (target.id) {
    const result = decide('id', pool.filter(({ element }) => element.id === target.id))
    if (result) return result
  }
  if (target.label || target.contains) {
    const result = decide('label', pool.filter(({ element }) => named(element)))
    if (result) return result
  }
  if (!target.id && !target.label && wantedNear.size) {
    const unnamed = pool.filter(({ element, index }) => element.type === target.type && !element.id && !element.label && nearCount(index) > 0)
    const result = decide('near', unnamed)
    if (result) return result
  }
  return { status: 'missing', by: null, candidates: [] }
}

export type PictureMatch = { point: [number, number], score: number }

/** Whether the best place of a kept picture is clear enough to tap (see PICTURE_MIN_*). */
export function judgePicture(matches: PictureMatch[]) {
  const [first, second] = matches
  if (!first || first.score < PICTURE_MIN_SCORE) return { status: 'missing' as const, score: first?.score ?? null, margin: null }
  const margin = round(first.score - (second?.score ?? 0))
  if (margin < PICTURE_MIN_MARGIN) return { status: 'ambiguous' as const, score: first.score, margin }
  return { status: 'found' as const, point: first.point, score: first.score, margin }
}
