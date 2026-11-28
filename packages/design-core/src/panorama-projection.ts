/**
 * Canonical cross-slide projection math shared by the live editor, export renderer, and
 * deterministic seam harness.
 *
 * A layer is stored exactly once on its HOME slide. Every other occurrence is a derived window
 * projection; callers must never persist the filtered slide copies returned here.
 */

import type { DesignFrame, DesignLayer, DesignSlide } from './design-document'
import { hasPlaneTilt, resolveImagePlane } from './image-plane'
import { IDENTITY_DESIGN_TRANSFORM, designLayerLocalToParent, multiplyDesignTransforms, mapDesignFrameBounds, translateDesignTransform, type DesignTransform2D } from './design-transform'

/** Renderer supplies the posed model and ground silhouette in the parent's coordinates.
 * null means geometry is not ready: keep the projection instead of guessing a smaller box.
 * Server-only callers conservatively keep posed devices until actual geometry is available. */
export type PanoramaBoundsResolver = (layer: DesignLayer) => DesignFrame | null | undefined

function mapBounds(bounds: DesignFrame, transform: DesignTransform2D): DesignFrame {
  return mapDesignFrameBounds(multiplyDesignTransforms(transform, translateDesignTransform(bounds.x, bounds.y)), bounds)
}
function union(a: DesignFrame, b: DesignFrame): DesignFrame {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}
function padded(bounds: DesignFrame, pad: number, dx = 0, dy = 0): DesignFrame {
  return { x: bounds.x - pad + dx, y: bounds.y - pad + dy, width: bounds.width + pad * 2, height: bounds.height + pad * 2 }
}
function horizontalReach(layer: DesignLayer, parent: DesignTransform2D, resolve?: PanoramaBoundsResolver): { min: number; max: number } {
  const local = hasPlaneTilt(layer) ? resolveImagePlane(layer).transform : designLayerLocalToParent(layer)
  const projected = resolve?.(layer)
  const unknownModel = projected === null || projected === undefined && layer.type === 'MOCKUP'
    && layer.device.frameStyle === 'mockup' && !!(layer.tilt.rotationX || layer.tilt.rotationY || layer.camera || layer.groundShadow)
  if (unknownModel) return { min: -Infinity, max: Infinity }
  let bounds: DesignFrame = { x: 0, y: 0, width: layer.frame.width, height: layer.frame.height }
  // Renderer model bounds already include the layer rotation. Project effects in that same space.
  const rotation = projected ? (layer.rotation * Math.PI / 180) : 0
  const shadow = (box: DesignFrame, radius: number, dx: number, dy: number) => padded(box,
    radius * (Math.abs(Math.cos(rotation)) + Math.abs(Math.sin(rotation))),
    dx * Math.cos(rotation) - dy * Math.sin(rotation), dx * Math.sin(rotation) + dy * Math.cos(rotation))
  if (projected) bounds = projected
  if ('strokeWeight' in layer && layer.strokeWeight) bounds = padded(bounds, layer.strokeWeight / 2)
  if (layer.type === 'MOCKUP' && layer.device.frameStyle === 'flat' && !layer.device.flatStyle && layer.shadow.enabled) {
    // CSS box shadow uses half-radius sigma; continuous curves use drop-shadow's full sigma.
    const sigma = (layer.shadow.blur ?? 24) * (layer.frameStyle.cornerCurve === 'continuous' ? 1 : .5)
    bounds = union(bounds, shadow(bounds, sigma * 4 + 1, 0, layer.shadow.offsetY ?? 10))
  }
  if ('effects' in layer) {
    const source = bounds
    // CSS ink filters stack; box shadows are parallel projections of the source box.
    for (const effect of layer.effects) if (effect.type === 'DROP_SHADOW') {
      const ink = effect.render === 'ink'
      const reach = ink ? Math.max(0, effect.radius + effect.spread) * 4 + 1
        : Math.max(0, effect.radius * 2 + effect.spread) + 1
      bounds = union(bounds, shadow(ink ? bounds : source, reach, effect.offset.x, effect.offset.y))
    }
    for (const effect of layer.effects) if (effect.type === 'LAYER_BLUR') bounds = padded(bounds, effect.radius * 4 + 1)
  }
  const output = mapBounds(bounds, projected ? parent : multiplyDesignTransforms(parent, local))
  return { min: output.x, max: output.x + output.width }
}

/**
 * Horizontal translation that places a HOME slide layer inside `windowIndex`'s window, in the
 * window's coordinates. Every consumer that draws something at a layer's projected position
 * (renderer, selection chrome) must use this so they cannot drift apart.
 */
export function panoramaWindowOffsetX(
  homeIndex: number,
  windowIndex: number,
  slideWidth: number,
  gutter = 0,
): number {
  return (homeIndex - windowIndex) * (slideWidth + gutter)
}

/**
 * `projectionScope` belongs to the top-level canonical root. A HOME-only layer may paint outside its
 * own slide and be clipped there, but must never acquire a derived clone in another slide window.
 * Omitted keeps legacy documents geometry-driven.
 */
export function isHomeScopedPanoramaLayer(root: DesignLayer): boolean {
  return root.extensions?.crescreendo?.projectionScope === 'home'
}

/** Groups may have children outside their nominal frame, so projection reach includes descendants. */
export function designLayerReachesPanoramaWindow(
  layer: DesignLayer,
  shift: number,
  slideWidth: number,
  parent: DesignTransform2D = IDENTITY_DESIGN_TRANSFORM,
  resolveBounds?: PanoramaBoundsResolver,
): boolean {
  if (!layer.visible) return false
  // Callers pass the top-level canonical root here; nested layers never carry the scope.
  if (shift !== 0 && isHomeScopedPanoramaLayer(layer)) return false
  const { min, max } = horizontalReach(layer, parent, resolveBounds)
  if (max + shift > 0 && min + shift < slideWidth) return true
  if (layer.type === 'GROUP') {
    return layer.children.some((child) => (
      designLayerReachesPanoramaWindow(child, shift, slideWidth, multiplyDesignTransforms(parent, designLayerLocalToParent(layer)), resolveBounds)
    ))
  }
  return false
}

export interface PanoramaSlideRender {
  /** HOME slide, or a derived shallow copy containing only top-level layers reaching the window. */
  slide: DesignSlide
  /** Translation from HOME slide coordinates into the target window, in design pixels. */
  offsetX: number
}

/**
 * Returns the canonical HOME slide plus every neighbouring HOME layer projection visible through
 * `windowIndex`. Output order follows deck order so live/export stacking is identical.
 */
export function panoramaSlidesForWindow(
  slides: readonly DesignSlide[],
  windowIndex: number,
  slideWidth: number,
  gutter = 0,
  resolveBounds?: PanoramaBoundsResolver,
): PanoramaSlideRender[] {
  const out: PanoramaSlideRender[] = []
  for (const slide of slides) {
    if (!slide) continue
    if (slide.index === windowIndex) {
      out.push({ slide, offsetX: 0 })
      continue
    }
    const offsetX = panoramaWindowOffsetX(slide.index, windowIndex, slideWidth, gutter)
    const layers = slide.children.filter((layer) => (
      designLayerReachesPanoramaWindow(layer, offsetX, slideWidth, IDENTITY_DESIGN_TRANSFORM, resolveBounds)
    ))
    if (layers.length === 0) continue
    out.push({ slide: { ...slide, children: layers }, offsetX })
  }
  return out.sort((left, right) => left.slide.index - right.slide.index)
}

export interface PanoramaPaintSlice extends PanoramaSlideRender {
  key: string
  zBase: number
}

/**
 * Paint compiler-owned relation bands across the entire window, not only inside each HOME slide.
 * A later HOME background must not cover an earlier HOME object's projection. Unmarked documents
 * retain deck/layer order. These shallow slices are render-only; canonical ownership never changes.
 */
export function panoramaPaintSlicesForWindow(
  slides: readonly DesignSlide[],
  windowIndex: number,
  slideWidth: number,
  gutter = 0,
  resolveBounds?: PanoramaBoundsResolver,
): PanoramaPaintSlice[] {
  const visible = panoramaSlidesForWindow(slides, windowIndex, slideWidth, gutter, resolveBounds)
  // Explicit order is opt-in. Old documents retain their band/HOME semantics.
  // Keep single-layer slices so a later HOME slide cannot override deck order.
  if (visible.some(({ slide }) => slide.children.some(layer => layer.extensions?.crescreendo?.panoramaPaintIndex != null))) {
    return visible.flatMap(({ slide, offsetX }) => slide.children.map(layer => ({
      slide: { ...slide, children: [layer] }, offsetX,
      key: `${slide.id}:ordered:${layer.id}`, zBase: 0,
    }))).sort((a, b) => {
      const left = a.slide.children[0]!, right = b.slide.children[0]!
      return (left.extensions?.crescreendo?.panoramaPaintIndex ?? Number.MAX_SAFE_INTEGER)
        - (right.extensions?.crescreendo?.panoramaPaintIndex ?? Number.MAX_SAFE_INTEGER)
    }).map((slice, index) => ({ ...slice, zBase: index }))
  }
  const slices: PanoramaPaintSlice[] = []
  let zBase = 0
  for (const band of ['background', 'content', 'foreground'] as const) {
    for (const { slide, offsetX } of visible) {
      const layers = slide.children.filter((layer) => (
        (layer.extensions?.crescreendo?.panoramaPaintOrder ?? 'content') === band
      ))
      if (layers.length === 0) continue
      slices.push({
        slide: layers.length === slide.children.length ? slide : { ...slide, children: layers },
        offsetX,
        key: `${slide.id}:${band}`,
        zBase,
      })
      zBase += layers.length
    }
  }
  return slices
}
