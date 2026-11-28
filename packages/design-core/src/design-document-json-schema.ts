import { z } from 'zod/v4'
import {
  designBackgroundBlurEffectSchema,
  designDocumentSchema,
  designDropShadowEffectSchema,
  designEffectSchema,
  designLayerBlurEffectSchema,
  designLayerEffectSchema,
  designLayerExtensionsSchema,
  designNoiseEffectSchema,
  designLayerSchema,
  designPaintSchema,
  designTypographySchema,
} from './design-document'

export const DESIGN_DOCUMENT_JSON_SCHEMA_ID = 'https://crescreendo.com/schema/design-document.schema.json'

/**
 * Public JSON Schema of the DesignDocument, generated from the Zod schema the
 * runtime validates with. Describes the stored shape (defaults applied). Code-level
 * refinements such as unique node ids are not expressible here and stay in the
 * validator. Definition names come from a local registry so that generating this
 * schema never changes how the same Zod schemas appear in model tool schemas.
 */
export function designDocumentJsonSchema(): Record<string, unknown> {
  const definitions = z.registry<{ id: string }>()
  definitions.add(designLayerSchema, { id: 'DesignLayer' })
  definitions.add(designPaintSchema, { id: 'Paint' })
  definitions.add(designEffectSchema, { id: 'Effect' })
  definitions.add(designLayerEffectSchema, { id: 'LayerEffect' })
  definitions.add(designDropShadowEffectSchema, { id: 'DropShadowEffect' })
  definitions.add(designLayerBlurEffectSchema, { id: 'LayerBlurEffect' })
  definitions.add(designBackgroundBlurEffectSchema, { id: 'BackgroundBlurEffect' })
  definitions.add(designNoiseEffectSchema, { id: 'NoiseEffect' })
  definitions.add(designTypographySchema, { id: 'TypeStyle' })
  definitions.add(designLayerExtensionsSchema, { id: 'LayerExtensions' })
  const schema = {
    ...z.toJSONSchema(designDocumentSchema, {
      target: 'draft-2020-12', io: 'output', cycles: 'ref', unrepresentable: 'any', metadata: definitions,
    }),
    $id: DESIGN_DOCUMENT_JSON_SCHEMA_ID,
    title: 'Crescreendo DesignDocument',
  }
  // Registry ids name local $defs; they are not the obsolete JSON Schema `id`
  // keyword. Leaving them in the definitions prevents standard 2020-12 consumers
  // such as Ajv from compiling the schema. The root $id remains authoritative.
  for (const definition of Object.values(schema.$defs ?? {})) {
    if (definition && typeof definition === 'object') delete (definition as Record<string, unknown>).id
  }
  // This cross-field rule is representable in JSON Schema, but Zod refinements
  // are not emitted automatically. Keep JSON authoring and runtime validation aligned.
  function constrainImages(value: unknown): void {
    if (!value || typeof value !== 'object') return
    const node = value as Record<string, any>
    if (node.properties?.type?.const === 'IMAGE') {
      node.allOf = [{ if: { required: ['presentation'], properties: {
        presentation: { required: ['kind'], properties: { kind: { const: 'linkedMagnifier' } } },
      } }, then: { not: { required: ['tilt'] }, properties: { presentation: { not: { required: ['projection', 'perspectiveQuad'] } } } } }]
    }
    if (node.properties?.type?.const === 'MOCKUP') {
      node.allOf = [{ if: { required: ['camera'] }, then: { properties: {
        device: { properties: { frameStyle: { const: 'mockup' } } },
      } } }, { if: { properties: { device: { required: ['flatStyle'] } } }, then: { properties: {
        device: { properties: { frameStyle: { const: 'flat' } } },
      } } }, { if: { anyOf: [{ required: ['groundShadow'] }, { properties: { device: { required: ['orientation'] } } }] }, then: { properties: { device: { anyOf: [
        { properties: { frameStyle: { const: 'mockup' } } }, { required: ['flatStyle'] },
      ] } } } }, { if: { properties: { device: { anyOf: [{ required: ['appearance'] }, { required: ['bezelColor'] }] } } },
        then: { properties: { device: { anyOf: [
          { properties: { frameStyle: { const: 'mockup' } } }, { required: ['flatStyle'] },
        ] } } } }]
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(constrainImages)
      else constrainImages(child)
    }
    // Bezel paints are colours or gradients. Added after the walk, so the image
    // rule above does not read this exclusion as an image layer.
    const bezelFills = node.properties?.type?.const === 'MOCKUP' ? node.properties.frameStyle?.properties?.bezelFills : undefined
    if (bezelFills?.items) {
      bezelFills.items = { ...bezelFills.items, not: { required: ['type'], properties: { type: { const: 'IMAGE' } } } }
    }
  }
  constrainImages(schema)
  return schema
}
