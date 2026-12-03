/** File identity is separate from the document's base device type. No Node/DOM imports. */
export type CameraCutout = 'island' | 'notch' | 'none'
export type MockupModelDevice = { type: string; cutout?: CameraCutout }

export const IPHONE_MODEL_IDS = ['iphone', 'iphone-island', 'iphone-notch'] as const

/** Read existing documents, packaged resources and URLs without renaming saved data. */
export const LEGACY_IPHONE_MODEL_ALIASES = {
  'iphone-17': 'iphone-island',
  'iphone-17-notch': 'iphone-notch',
  'iphone-17-no-island': 'iphone',
  'iphone-no-island': 'iphone',
} as const

/** Omitted values retain legacy appearance; explicit values survive style changes. */
export function resolveCameraCutout(device: MockupModelDevice & { frameStyle?: string }): CameraCutout {
  return device.cutout ?? (device.frameStyle === 'flat' ? 'none' : 'island')
}

export function resolveMockupModelId(device: MockupModelDevice | string): string {
  const type = typeof device === 'string' ? device : device.type
  // Document defaults retain Dynamic Island. A string is a file ID, so the
  // unadorned `iphone` file means no cutout rather than the document default.
  if (typeof device !== 'string' && (type === 'iphone' || type === 'iphone-17')) {
    if (device.cutout === 'notch') return 'iphone-notch'
    if (device.cutout === 'none') return 'iphone'
    return 'iphone-island'
  }
  return Object.hasOwn(LEGACY_IPHONE_MODEL_ALIASES, type)
    ? LEGACY_IPHONE_MODEL_ALIASES[type as keyof typeof LEGACY_IPHONE_MODEL_ALIASES] : type
}

export function resolveMockupModelPath(device: MockupModelDevice): string {
  return `/devices/${resolveMockupModelId(device)}.glb`
}
