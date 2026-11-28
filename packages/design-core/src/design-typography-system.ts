import {
  documentTextStyle,
  documentTextStyles,
  withDocumentTextStyles,
  type DesignDocument,
  type DesignLayer,
  type DesignTextStyle,
  type DesignTextStyleRole,
  type TextLayer,
} from './design-document'

const STYLE_KEYS = [
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'fontFeatures',
  'fontSize',
  'lineHeight',
  'letterSpacing',
] as const

type StyleTypography = DesignTextStyle['typography']
type StyleTypographyPatch = Partial<StyleTypography>

export function fontFeatureSettings(features: StyleTypography['fontFeatures']): string {
  const entries = Object.entries(features ?? {}).sort(([left], [right]) => left.localeCompare(right))
  return entries.length ? entries.map(([tag, value]) => `"${tag}" ${value}`).join(', ') : 'normal'
}

/** Same run clipping/ordering for HTML editing, SVG path text and exported text. */
export function textRunSegments(layer: Pick<TextLayer, 'characters' | 'styleRuns'>) {
  const segments: Array<{ text: string; run?: NonNullable<TextLayer['styleRuns']>[number] }> = []
  const runs = (layer.styleRuns ?? []).map(run => ({ ...run,
    start: Math.max(0, Math.min(run.start, layer.characters.length)),
    end: Math.max(0, Math.min(run.end, layer.characters.length)),
  })).filter(run => run.end > run.start).sort((a, b) => a.start - b.start || a.end - b.end)
  let cursor = 0
  for (const run of runs) {
    if (run.end <= cursor) continue
    if (run.start > cursor) segments.push({ text: layer.characters.slice(cursor, run.start) })
    segments.push({ text: layer.characters.slice(Math.max(run.start, cursor), run.end), run })
    cursor = run.end
  }
  if (cursor < layer.characters.length) segments.push({ text: layer.characters.slice(cursor) })
  return segments
}

/** Split intersecting runs so formatting a selection cannot erase neighbouring emphasis. */
export function patchTextRunRange(layer: Pick<TextLayer, 'characters' | 'styleRuns'>, start: number, end: number,
  patch: Pick<NonNullable<TextLayer['styleRuns']>[number], 'style' | 'baselineShift' | 'fills'>): TextLayer['styleRuns'] {
  start = Math.max(0, Math.min(layer.characters.length, start))
  end = Math.max(start, Math.min(layer.characters.length, end))
  if (start === end) return layer.styleRuns
  const result: NonNullable<TextLayer['styleRuns']> = []
  let offset = 0
  for (const { text, run } of textRunSegments(layer)) {
    const segmentEnd = offset + text.length
    const boundaries = Array.from(new Set([offset, segmentEnd, Math.max(offset, Math.min(segmentEnd, start)),
      Math.max(offset, Math.min(segmentEnd, end))])).sort((a, b) => a - b)
    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i], b = boundaries[i + 1], selected = a >= start && b <= end
      if (!run && !selected) continue
      result.push({ ...run, start: a, end: b, ...(selected ? patch : {}),
        ...(selected && patch.style ? { style: { ...run?.style, ...patch.style } } : {}) })
    }
    offset = segmentEnd
  }
  return result
}

export function textStyleRoleForLayer(layer: TextLayer): DesignTextStyleRole | null {
  switch (layer.extensions?.crescreendo?.role) {
    case 'heroHeadline': return 'headline'
    case 'subheadline': return 'subheadline'
    case 'kicker': return 'kicker'
    case 'callout': return 'body'
    default: return null
  }
}

export function findDesignTextStyle(
  document: Pick<DesignDocument, 'tokens'>,
  styleId: string | undefined,
): DesignTextStyle | null {
  if (!styleId) return null
  return documentTextStyle(document, styleId) ?? null
}

export function resolveTextStyleTypography(
  style: DesignTextStyle,
  overrides?: StyleTypographyPatch,
): StyleTypography {
  // An omitted style fontStyle means the normal face. Text layers parsed from
  // DesignDocument commonly materialize that same value as `normal`, so the
  // shared style must resolve it explicitly before comparison or attachment.
  return { fontStyle: 'normal', fontFeatures: undefined, ...style.typography, ...overrides }
}

export function typographyMatchesStyle(
  layer: TextLayer,
  style: DesignTextStyle,
): boolean {
  const resolved = resolveTextStyleTypography(style, layer.styleOverrides)
  return STYLE_KEYS.every((key) => {
    if (key === 'fontFeatures') return fontFeatureSettings(layer.style.fontFeatures) === fontFeatureSettings(resolved.fontFeatures)
    const layerValue = key === 'fontStyle'
      ? layer.style.fontStyle ?? 'normal'
      : layer.style[key]
    return Object.is(layerValue, resolved[key])
  })
}

export function attachResolvedTextStyle(
  layer: TextLayer,
  style: DesignTextStyle,
  overrides?: StyleTypographyPatch,
): TextLayer {
  const nextOverrides = overrides && Object.keys(overrides).length > 0 ? overrides : undefined
  const nextLayer: TextLayer = {
    ...layer,
    textStyleId: style.id,
    style: {
      ...layer.style,
      ...resolveTextStyleTypography(style, nextOverrides),
    },
  }
  if (nextOverrides) nextLayer.styleOverrides = nextOverrides
  else delete nextLayer.styleOverrides
  return nextLayer
}

function mapTextLayers(
  layers: readonly DesignLayer[],
  update: (layer: TextLayer) => TextLayer,
): DesignLayer[] {
  return layers.map((layer) => {
    if (layer.type === 'TEXT') return update(layer)
    if (layer.type === 'GROUP') return { ...layer, children: mapTextLayers(layer.children, update) }
    return layer
  })
}

export function updateDesignTextStyle(
  document: DesignDocument,
  styleId: string,
  patch: StyleTypographyPatch,
): DesignDocument {
  const current = findDesignTextStyle(document, styleId)
  if (!current) return document
  const nextStyle: DesignTextStyle = {
    ...current,
    typography: { ...current.typography, ...patch },
  }
  return withDocumentTextStyles({
    ...document,
    frames: document.frames.map((slide) => ({
      ...slide,
      children: mapTextLayers(slide.children, (layer) => (
        layer.textStyleId === styleId ? attachResolvedTextStyle(layer, nextStyle, layer.styleOverrides) : layer
      )),
    })),
  }, documentTextStyles(document).map((style) => style.id === styleId ? nextStyle : style))
}

export function setTextLayerStyleOverride(
  document: DesignDocument,
  layerId: string,
  patch: StyleTypographyPatch,
): DesignDocument {
  const styles = new Map(documentTextStyles(document).map((style) => [style.id, style]))
  let changed = false
  const slides = document.frames.map((slide) => ({
    ...slide,
    children: mapTextLayers(slide.children, (layer) => {
      if (layer.id !== layerId || !layer.textStyleId) return layer
      const style = styles.get(layer.textStyleId)
      if (!style) return layer
      changed = true
      return attachResolvedTextStyle(layer, style, { ...layer.styleOverrides, ...patch })
    }),
  }))
  return changed ? { ...document, frames: slides } : document
}

export function resetTextLayerStyleOverrides(
  document: DesignDocument,
  layerId: string,
): DesignDocument {
  const styles = new Map(documentTextStyles(document).map((style) => [style.id, style]))
  let changed = false
  const slides = document.frames.map((slide) => ({
    ...slide,
    children: mapTextLayers(slide.children, (layer) => {
      if (layer.id !== layerId || !layer.textStyleId) return layer
      const style = styles.get(layer.textStyleId)
      if (!style) return layer
      changed = true
      return attachResolvedTextStyle(layer, style)
    }),
  }))
  return changed ? { ...document, frames: slides } : document
}

export function detachTextLayerStyle(document: DesignDocument, layerId: string): DesignDocument {
  let changed = false
  const slides = document.frames.map((slide) => ({
    ...slide,
    children: mapTextLayers(slide.children, (layer) => {
      if (layer.id !== layerId || !layer.textStyleId) return layer
      changed = true
      const { textStyleId: _styleId, styleOverrides: _overrides, ...rest } = layer
      return rest as TextLayer
    }),
  }))
  return changed ? { ...document, frames: slides } : document
}
