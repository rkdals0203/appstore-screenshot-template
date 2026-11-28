import { z } from 'zod/v4'
import type { DesignDocument, DesignLayer } from './design-document'

const rect = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().positive(), height: z.number().positive() }).strict()
const raster = z.object({ assetRef: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()

/** A registered three-layer scene. Coordinates are local to its containing group. */
export const deviceSceneSchema = z.object({
  schemaVersion: z.literal(1),
  kind: z.enum(['hand', 'scene']),
  width: z.number().positive(),
  height: z.number().positive(),
  back: raster,
  front: raster,
  device: z.object({
    frame: rect,
    rotation: z.number().finite(),
    rotationX: z.number().finite(),
    rotationY: z.number().finite(),
    type: z.string().min(1),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    cutout: z.enum(['island', 'notch', 'none']).optional(),
    verticalFovDegrees: z.number().min(1).max(60).optional(),
  }).strict(),
}).strict()
export type DeviceScene = z.infer<typeof deviceSceneSchema>
type Group = Extract<DesignLayer, { type: 'GROUP' }>

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  const keys = Object.keys(left).filter(key => left[key] !== undefined)
  return keys.length === Object.keys(right).filter(key => right[key] !== undefined).length
    && keys.every(key => equal(left[key], right[key]))
}

/** Throws before registration if pixels are not independently replaceable native layers. */
export function captureDeviceScene(document: DesignDocument, group: Group, kind: DeviceScene['kind']): DeviceScene {
  const [back, device, front] = group.children
  if (group.children.length !== 3 || back?.type !== 'IMAGE' || device?.type !== 'MOCKUP' || front?.type !== 'IMAGE'
    || device.device.frameStyle !== 'mockup') throw new Error('device_scene_requires_back_mockup_front')
  for (const image of [back, front]) {
    if (!equal(image.frame, { x: 0, y: 0, width: group.frame.width, height: group.frame.height })
      || image.rotation !== 0 || image.opacity !== 1 || !image.visible || image.scaleMode !== 'STRETCH'
      || image.presentation || image.tilt || image.effects.length || image.cornerRadius
      || (image.crop && !equal(image.crop, { x: 50, y: 50, scale: 1 }))
      || Object.values(image.filters).some(value => value !== 0)) throw new Error('device_scene_requires_unmodified_full_canvas_rasters')
  }
  if (!device.visible || device.opacity !== 1) throw new Error('device_scene_requires_visible_device')
  const asset = (image: typeof back) => {
    const id = image.assetRef.startsWith('asset:') ? image.assetRef.slice(6) : image.assetRef
    const registered = document.assets.find(item => item.id === id)
    if (!registered?.sha256) throw new Error('device_scene_requires_hashed_assets')
    return { assetRef: image.assetRef, sha256: registered.sha256 }
  }
  return deviceSceneSchema.parse({ schemaVersion: 1, kind, width: group.frame.width, height: group.frame.height,
    back: asset(back), front: asset(front), device: { frame: device.frame, rotation: device.rotation,
      rotationX: device.tilt.rotationX, rotationY: device.tilt.rotationY, type: device.device.type,
      ...(device.device.cutout ? { cutout: device.device.cutout } : {}),
      ...(device.device.orientation ? { orientation: device.device.orientation } : {}),
      ...(device.camera ? { verticalFovDegrees: device.camera.verticalFovDegrees } : {}) } })
}

function groups(document: DesignDocument | undefined): Group[] {
  const result: Group[] = []
  const visit = (layer: DesignLayer) => { if (layer.type === 'GROUP') { if (layer.deviceScene) result.push(layer); layer.children.forEach(visit) } }
  document?.frames.forEach(frame => frame.children.forEach(visit))
  return result
}

export function deviceSceneIssue(document: DesignDocument | undefined): string | null {
  if (!document) return null
  for (const group of groups(document)) {
    try { if (!equal(group.deviceScene, captureDeviceScene(document, group, group.deviceScene!.kind))) return group.id }
    catch { return group.id }
  }
  return null
}

export function hasDeviceScene(document: DesignDocument | undefined): boolean {
  return groups(document).length > 0
}

/** Prevent ordinary edits from silently discarding an existing attachment contract. */
export function deviceSceneEditIssue(before: DesignDocument | undefined, after: DesignDocument | undefined): string | null {
  const invalid = deviceSceneIssue(after)
  if (invalid || !before || !after) return invalid
  const layers = new Map<string, DesignLayer>()
  const visit = (layer: DesignLayer) => { layers.set(layer.id, layer); if (layer.type === 'GROUP') layer.children.forEach(visit) }
  after.frames.forEach(frame => frame.children.forEach(visit))
  for (const group of groups(before)) {
    const next = layers.get(group.id)
    if (next && (next.type !== 'GROUP' || !equal(group.deviceScene, next.deviceScene))) return group.id
    if (!next && group.children.some(child => layers.has(child.id))) return group.id
  }
  return null
}

export function findDeviceScene(document: DesignDocument | undefined, layerId: string): Group | undefined {
  return groups(document).find(group => group.id === layerId || group.children.some(child => child.id === layerId))
}
