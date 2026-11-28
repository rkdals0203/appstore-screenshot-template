export type FontWeightMatchStrategy = 'exact' | 'css-fallback'

export interface FontWeightResolution {
  requestedWeight: number
  renderedWeight: number
  matchStrategy: FontWeightMatchStrategy
}

/** CSS @font-face may expose either one static weight or a continuous interval. */
export type AvailableFontWeight = number | { min: number; max: number }

function normalizedWeights(requested: number, availableWeights: readonly AvailableFontWeight[]): number[] {
  return Array.from(new Set(availableWeights
    .map((weight) => {
      if (typeof weight === 'number') return Math.round(weight)
      if (!Number.isFinite(weight.min) || !Number.isFinite(weight.max)
        || weight.min < 1 || weight.max > 1_000 || weight.min > weight.max) return NaN
      // A containing interval is exact. Otherwise its nearest edge participates
      // in the same CSS search order as a static face.
      return Math.min(Math.round(weight.max), Math.max(Math.round(weight.min), requested))
    })
    .filter((weight) => Number.isFinite(weight) && weight >= 1 && weight <= 1_000)))
    .toSorted((left, right) => left - right)
}

/**
 * Resolve static faces and variable weight intervals with the CSS Fonts Level 4 search order.
 * This is intentionally shared by server-side contracts and browser readiness
 * so a generated document records the same face that the renderer will select.
 */
export function resolveAvailableFontWeight(
  requestedWeight: number,
  availableWeights: readonly AvailableFontWeight[],
): FontWeightResolution | null {
  const requested = Math.min(1_000, Math.max(1, Math.round(requestedWeight)))
  const available = normalizedWeights(requested, availableWeights)
  if (available.length === 0) return null
  if (available.includes(requested)) {
    return { requestedWeight: requested, renderedWeight: requested, matchStrategy: 'exact' }
  }

  let candidates: number[]
  if (requested >= 400 && requested <= 500) {
    candidates = [
      ...available.filter((weight) => weight >= requested && weight <= 500),
      ...available.filter((weight) => weight < requested).toSorted((left, right) => right - left),
      ...available.filter((weight) => weight > 500),
    ]
  } else if (requested < 400) {
    candidates = [
      ...available.filter((weight) => weight <= requested).toSorted((left, right) => right - left),
      ...available.filter((weight) => weight > requested),
    ]
  } else {
    candidates = [
      ...available.filter((weight) => weight >= requested),
      ...available.filter((weight) => weight < requested).toSorted((left, right) => right - left),
    ]
  }

  const renderedWeight = candidates[0]
  return renderedWeight == null
    ? null
    : { requestedWeight: requested, renderedWeight, matchStrategy: 'css-fallback' }
}
