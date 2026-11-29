"use client";

import { useTranslations } from "next-intl";
import { ITEM_COLOURS, type ItemColour } from "@/lib/item-colour";

/** Plain chips for the site's own filter, each about the shade the icons it finds show. */
const SWATCH: Record<ItemColour, string> = {
  red: "#c8322d",
  orange: "#e07a26",
  yellow: "#e2bc3a",
  green: "#3fa046",
  teal: "#2bb3a8",
  blue: "#3a6fd8",
  purple: "#8a46d0",
  pink: "#d046b0",
  brown: "#7a5232",
  grey: "#a8a8ad",
  black: "#26262a",
};

/** Narrows the piece search to icons of one colour. Choosing the chosen one again lets it go. */
export function ColourSwatches({ value, onChange }: { value: ItemColour | null; onChange: (colour: ItemColour | null) => void }) {
  const t = useTranslations("dressing");
  return (
    <div role="group" aria-label={t("colour")} className="flex flex-wrap items-center gap-2">
      <button type="button" className="pill" aria-pressed={value === null} onClick={() => onChange(null)}>
        {t("anyColour")}
      </button>
      {ITEM_COLOURS.map((colour) => (
        <button
          key={colour}
          type="button"
          aria-pressed={value === colour}
          aria-label={t(`colours.${colour}`)}
          title={t(`colours.${colour}`)}
          onClick={() => onChange(value === colour ? null : colour)}
          className="size-8 rounded-full border border-line transition-shadow hover:border-line-strong aria-pressed:ring-2 aria-pressed:ring-ink aria-pressed:ring-offset-2 aria-pressed:ring-offset-surface"
          style={{ backgroundColor: SWATCH[colour] }}
        />
      ))}
    </div>
  );
}
