import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ItemRing, Tries } from "@/components/item-icon";
import type { ResolvedMount, ResolvedOutfit, ResolvedSlot } from "@/lib/catalog";
import { term } from "@/i18n/terms";
import { SHEATHE_NAMES } from "@/lib/domain";
import { concept, iconSources, qualityColour, raceArt } from "@/lib/wow-assets";

export function SlotList({
  slots,
  onRemove,
}: {
  slots: ResolvedSlot[];
  /** With this, each row can hand its slot back to the wearer's own gear. */
  onRemove?: (slot: number) => void;
}) {
  const t = useTranslations("pieces");
  const tw = useTranslations();
  if (!slots.length) {
    return <p className="py-2 text-sm text-ink-faint">{t("noSlots")}</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {slots.map((s) => (
        <li key={s.slot} className="flex items-center gap-3 py-1.5">
          <ItemRing icon={s.icon} slot={s.slot} quality={s.quality} size={44} hidden={s.item === 0} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" style={{ color: s.item === 0 ? "#1eff00" : qualityColour(s.quality) }}>
              {s.item === 0 ? t("hidden") : (s.name ?? t("item", { id: s.item }))}
            </p>
            <p className="text-xs text-ink-faint">{term(tw, "slot", s.label)}</p>
          </div>
          <span className="nums font-mono text-xs text-ink-faint">{s.item || ""}</span>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(s.slot)}
              aria-label={t("remove", { slot: term(tw, "slot", s.label) })}
              className="rounded-sm p-1 text-ink-faint transition-colors hover:bg-surface-high hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Fact({
  art,
  label,
  colour,
  children,
}: {
  /** One picture, or every source worth trying for it. */
  art: string | string[];
  label: string;
  colour?: string | null;
  children: React.ReactNode;
}) {
  return (
    // A <dl> takes only dt/dd pairs, alone or in a <div>, so the art sits inside the <dt>
    // and is placed against the row.
    <div className="relative flex min-h-12 min-w-0 flex-col justify-center rounded-md border border-line bg-surface py-2 pr-2.5 pl-[3.25rem]">
      <dt className="text-[0.7rem] text-ink-faint">
        <Tries sources={[art].flat()} size={32} className="absolute top-1/2 left-2.5 -translate-y-1/2 rounded-sm" />
        {label}
      </dt>
      <dd className="nums flex min-w-0 items-center gap-1.5 truncate text-sm">
        {colour && (
          <span aria-hidden className="size-3 shrink-0 rounded-full border border-black/60" style={{ background: colour }} />
        )}
        <span className="truncate">{children}</span>
      </dd>
    </div>
  );
}

/** As a piece's icon, but the last resort is the concept's art: a dozen mounts name an icon no file has. */
const mountArt = (m: ResolvedMount) => [...iconSources(m.icon, 0).slice(0, -1), concept("mount")];

/** Whether a code holds anything besides its pieces: a body, a mount, a glow and the like. */
export const hasLoadoutFacts = (r: ResolvedOutfit) =>
  Boolean(r.race || r.morph || r.mount || r.mountFly || r.mountHidden || r.scale
    || r.glows.length || r.sheathe.length || r.colours.length || r.tints || r.cosmetics);

export function LoadoutFacts({ resolved: r }: { resolved: ResolvedOutfit }) {
  const t = useTranslations("pieces");
  const tw = useTranslations();
  if (!hasLoadoutFacts(r)) return <p className="py-2 text-sm text-ink-faint">{t("onlyPieces")}</p>;
  const mountName = (m: ResolvedMount) => m.name ?? t("display", { id: m.id });
  const race = r.raceKey ? term(tw, "race", r.raceKey, r.race ?? r.raceKey) : r.race;
  const hand = (h: string) => term(tw, "slot", h);
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,100%),1fr))] gap-2">
      {r.race && (
        <Fact art={r.raceKey ? raceArt(r.raceKey, r.sex) : concept("unknown")} label={t("raceMorph")}>
          {r.sex ? `${race}, ${term(tw, "sex", r.sex)}` : race}
        </Fact>
      )}
      {r.morph && <Fact art={concept("morph")} label={t("creatureMorph")}>{r.morphName ?? t("display", { id: r.morph })}</Fact>}
      {r.mount && <Fact art={mountArt(r.mount)} label={r.mountFly ? t("groundMount") : t("mount")}>{mountName(r.mount)}</Fact>}
      {r.mountFly && <Fact art={mountArt(r.mountFly)} label={t("flyingMount")}>{mountName(r.mountFly)}</Fact>}
      {r.mountHidden && <Fact art={concept("mount")} label={t("mount")}>{t("hidden")}</Fact>}
      {r.glows.map((g) => (
        <Fact key={g.hand} art={concept("enchant")} label={t("enchant", { hand: hand(g.hand) })} colour={g.colour}>
          {g.name ?? t("enchantId", { id: g.id })}
        </Fact>
      ))}
      {r.sheathe.map((s) => (
        <Fact key={s.hand} art={concept("unknown")} label={t("sheathed", { hand: hand(s.hand) })}>
          {tw(`sheathe.${SHEATHE_NAMES[s.position]}`)}
        </Fact>
      ))}
      {r.scale && <Fact art={concept("morph")} label={t("scale")}>{r.scale.toFixed(2)}</Fact>}
      {r.colours.map((c) => (
        <Fact key={c.axis} art={concept("visual")} label={t("colour", { axis: tw.has(`colourAxis.${c.axis}` as never) ? tw(`colourAxis.${c.axis}` as never) : c.axis })} colour={c.hex}>{c.hex}</Fact>
      ))}
      {r.tints > 0 && <Fact art={concept("visual")} label={t("tints")}>{r.tints}</Fact>}
      {r.cosmetics > 0 && <Fact art={concept("effect")} label={t("cosmetics")}>{r.cosmetics}</Fact>}
    </dl>
  );
}
