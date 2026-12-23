/**
 * The dressing room's geography: which part of the figure a slot looks at, and
 * which component slot it feeds in the geoset rules. Rule from Eclipse's wardrobe:
 * hovering a helmet looks at the head, the face as a barber would; a whole set
 * steps back. The head's lift is DressRoom.cpp's kHeadLift: a head dead centre in
 * a tall stage reads as sitting low, so it is raised a fraction of what is seen.
 */
import type { SlotId } from "@eclipse/format";
import { COMP } from "./retailGeo";

/** Component slot in the geoset rules, or -1 for a slot they do not read. */
export function componentSlot(slot: SlotId): number {
  switch (slot) {
    case "shirt":
      return COMP.shirt;
    case "chest":
      return COMP.chest;
    case "waist":
      return COMP.belt;
    case "legs":
      return COMP.legs;
    case "feet":
      return COMP.feet;
    case "wrist":
      return COMP.wrist;
    case "hands":
      return COMP.hands;
    case "tabard":
      return COMP.tabard;
    case "back":
      return COMP.cape;
    default:
      return -1;
  }
}

/** Later paints cover earlier. Eclipse: tools/races/races_outfit.py PAINT_ORDER. */
export const PAINT_ORDER: readonly SlotId[] = ["shirt", "legs", "feet", "chest", "wrist", "hands", "waist", "tabard"];

/**
 * Component sections as fractions of the composite, the layout retail's
 * CharComponentTextureSections uses on a 2:1 body. A manifest may override them.
 */
export const DEFAULT_SECTIONS: Record<number, { x: number; y: number; w: number; h: number }> = {
  0: { x: 0, y: 0, w: 0.25, h: 0.25 },
  1: { x: 0, y: 0.25, w: 0.25, h: 0.25 },
  2: { x: 0, y: 0.5, w: 0.25, h: 0.125 },
  3: { x: 0.5, y: 0, w: 0.25, h: 0.25 },
  4: { x: 0.5, y: 0.25, w: 0.25, h: 0.125 },
  5: { x: 0.5, y: 0.375, w: 0.25, h: 0.25 },
  6: { x: 0.5, y: 0.625, w: 0.25, h: 0.25 },
  7: { x: 0.5, y: 0.875, w: 0.25, h: 0.125 },
};
