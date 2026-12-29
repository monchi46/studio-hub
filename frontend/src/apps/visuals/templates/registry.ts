import { RIBBON_TEMPLATES } from "./ribbon";
import { UNTITLED_TEMPLATES } from "./untitled";
import { VVAULT_TEMPLATES } from "./vvault";
import type { TemplateId, VisualTemplateDef } from "./types";

/**
 * Fuente única de verdad (18 plantillas):
 * 1–10: vvault (paleta OKLCH desde portada)
 * 11–15: untitled New Snippet (sin marca ni paywall)
 * 16–18: Onda Vertical (Claro, Oscuro y Portada)
 */
export const ORDERED_TEMPLATES: VisualTemplateDef[] = [
  ...VVAULT_TEMPLATES,
  ...UNTITLED_TEMPLATES,
  ...RIBBON_TEMPLATES,
];

const TEMPLATE_BY_ID = new Map<TemplateId, VisualTemplateDef>(
  ORDERED_TEMPLATES.map((t) => [t.id, t])
);

export const DEFAULT_TEMPLATE_ID: TemplateId = "vvault-01";

export function getTemplateDef(id: TemplateId): VisualTemplateDef {
  return TEMPLATE_BY_ID.get(id) ?? ORDERED_TEMPLATES[0];
}
