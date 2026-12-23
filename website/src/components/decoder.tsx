"use client";

import { useTranslations } from "next-intl";
import { ClipboardPaste, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { inspectCode, loadoutFor, saveLoadout, saveLoadoutPictured, type InspectResult, type SavedLoadout } from "@/app/actions";
import { CopyButton } from "@/components/copy-button";
import { ItemRing } from "@/components/item-icon";
import { VisibilityChoice } from "@/components/loadout-visibility";
import { LoadoutFacts, SlotList } from "@/components/outfit-breakdown";
import { ScreenshotThumb } from "@/components/screenshot-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { encodeOutfit } from "@/lib/codec/outfit";
import { splitCode, type CodePicture } from "@/lib/codec/picture";
import { WORLD_MODES, WORLD_ROWS } from "@/lib/codec/world";
import { toCss, VISIBLE_SLOTS } from "@/lib/domain";
import type { LoadoutState } from "@/lib/loadouts";
import { reach } from "@/lib/reach";

type OutfitResult = Extract<InspectResult, { kind: "outfit" }>;
type WorldResult = Extract<InspectResult, { kind: "world" }>;

/** The published look a code came from, by way of the Dressing room. */
export interface RemixOf {
  id: string;
  title: string;
  author: string | null;
}

/** Drawn straight from the code's bytes, so it shows before the server has said anything. */
function CarriedPicture({ picture, alt }: { picture: CodePicture; alt: string }) {
  const draw = useCallback((img: HTMLImageElement) => {
    const url = URL.createObjectURL(new Blob([picture.bytes as BlobPart], { type: picture.type }));
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [picture]);
  // eslint-disable-next-line @next/next/no-img-element -- the bytes the code carried, drawn from memory
  return <img ref={draw} alt={alt} className="absolute inset-0 size-full object-cover object-top" />;
}

/**
 * Keeping a pasted look: its one picture, a name, private or public, and one button.
 * `state` is null until the account's own copy of the look has been looked up, and
 * `signedIn` false when there is no account to look in.
 */
function KeepForm({ code, reading, state, carried, signedIn, remixOf, onSaved }: {
  /** Null until a valid loadout code is pasted and read. */
  code: string | null;
  /** True while the pasted text is still being read. */
  reading: boolean;
  state: LoadoutState | null;
  /** The picture the pasted code carried, shown at once and kept with the loadout. */
  carried: CodePicture | null;
  signedIn: boolean;
  remixOf: RemixOf | null;
  onSaved: () => void;
}) {
  const t = useTranslations("decoder");
  const unreachable = useTranslations("layout")("unreachable");
  const [credit, setCredit] = useState(remixOf !== null);
  // The name and the choice follow the account's copy until someone changes them.
  const [nameChoice, setName] = useState<string | undefined>(undefined);
  const [publicChoice, setPublic] = useState<boolean | undefined>(undefined);
  const name = nameChoice ?? state?.name ?? "";
  // Public needs a picture: the loadout's own, or the one its code carried.
  const canBePublic = (state?.canBePublic ?? false) || carried !== null;
  const isPublic = (publicChoice ?? state?.isPublic ?? false) && canBePublic;
  // What the last press did, for the code it did it to.
  const [saved, setSaved] = useState<({ code: string } & SavedLoadout) | null>(null);
  const [error, setError] = useState<{ text: string; existing?: string } | null>(null);
  const [pending, start] = useTransition();
  const ready = code !== null && state !== null;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!code || !state) return;
    setError(null);
    start(async () => {
      const remixedFrom = credit && remixOf ? remixOf.id : undefined;
      // The code's picture goes with the save only when the loadout has none of its own.
      const send = carried && !state.canBePublic ? carried : null;
      const r = await reach(() => {
        if (!send) return saveLoadout({ setId: state.setId ?? undefined, code, name, isPublic, remixedFrom });
        const form = new FormData();
        if (state.setId) form.set("setId", state.setId);
        form.set("code", code);
        form.set("name", name);
        form.set("isPublic", String(isPublic));
        if (remixedFrom) form.set("remixedFrom", remixedFrom);
        form.set("picture", new Blob([send.bytes as BlobPart], { type: send.type }));
        return saveLoadoutPictured(form);
      }, unreachable);
      if (!r.ok) {
        setError({ text: r.error, existing: "existing" in r ? r.existing : undefined });
        return;
      }
      setSaved({ code, ...r.value });
      setPublic(undefined);
      onSaved();
    });
  }

  return (
    <form id="publish" onSubmit={submit} className="flex scroll-mt-24 flex-col gap-3">
      {(carried || state?.picture) && (
        // The Gallery's own 4:5 frame, from the top: the picture the game took, whole, as it will be shown.
        // The code's own picture first, then the account's, then the Gallery's of the same look.
        <div className="relative mx-auto aspect-[4/5] w-full max-w-sm overflow-hidden rounded-md border border-line">
          {carried ? (
            <CarriedPicture picture={carried} alt={t("pictureAlt", { name: name || t("thisLoadout") })} />
          ) : state?.picture && (
            <ScreenshotThumb
              src={state.picture}
              alt={t("pictureAlt", { name: name || t("thisLoadout") })}
              sizes="(min-width: 1024px) 24rem, 90vw"
              className="object-cover object-top"
            />
          )}
        </div>
      )}
      {remixOf && (
        <label className="flex items-center gap-2 text-sm text-ink-dim">
          <input type="checkbox" checked={credit} onChange={(e) => setCredit(e.target.checked)} />
          <span>
            {t.rich("basedOn", {
              title: remixOf.title,
              look: (c) => <Link href={`/community-gallery/${remixOf.id}`} className="text-amber underline underline-offset-2 transition-[color,text-underline-offset] hover:text-ink hover:underline-offset-4">{c}</Link>,
            })}
            {remixOf.author && t("basedOnBy", { author: remixOf.author })}
          </span>
        </label>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor="loadout-name" className="text-xs text-ink-dim">{t("name")}</label>
        <Input id="loadout-name" value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} className="bg-surface" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <VisibilityChoice name={name || t("thisLoadout")} isPublic={isPublic} canBePublic={ready && canBePublic} busy={pending} onChange={setPublic} />
        {ready && !canBePublic && <p className="text-xs text-ink-faint">{t("noPicture")}</p>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error.text}
          {error.existing && (
            <>
              {" "}<Link href={`/community-gallery/${error.existing}`} className="text-amber underline underline-offset-2 transition-[color,text-underline-offset] hover:text-ink hover:underline-offset-4">{t("openIt")}</Link>
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || !ready}>
          {pending && <Loader2 className="size-4 animate-spin" />}
          {state?.setId ? t("save") : t("add")}
        </Button>
        {!signedIn ? (
          <p className="text-xs text-ink-faint">{t("signInFirst")}</p>
        ) : !code ? (
          !reading && <p className="text-xs text-ink-faint">{t("pasteFirst")}</p>
        ) : saved && saved.code === code && !pending && (
          <p role="status" className="text-xs text-good">
            {saved.isPublic && saved.lookId
              ? t.rich("keptPublic", {
                  open: (c) => <Link href={`/community-gallery/${saved.lookId}`} className="text-amber underline underline-offset-2 transition-[color,text-underline-offset] hover:text-ink hover:underline-offset-4">{c}</Link>,
                })
              : t("keptPrivate", { added: String(saved.added) })}
          </p>
        )}
      </div>
    </form>
  );
}

function OutfitPanel({ result, code, removed, onRemove, carried, stored }: {
  result: OutfitResult;
  code: string;
  removed: number[];
  onRemove: (slot: number) => void;
  /** The picture the pasted code carried, and the stored one the look is shown with: a copy carries one of them on. */
  carried: CodePicture | null;
  stored: string | null;
}) {
  const shown = result.resolved.slots.filter((s) => !removed.includes(s.slot));
  const t = useTranslations("decoder");
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4" aria-label={t("holds")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base">{t("pieceCount", { count: shown.length })}</h2>
        <CopyButton code={code} label={removed.length ? t("copyEdited") : undefined} pictureBytes={carried?.bytes} picture={stored ?? undefined} />
      </div>
      <SlotList slots={shown} onRemove={onRemove} />
      <LoadoutFacts resolved={result.resolved} />
      {result.warnings.map((w) => <p key={w} className="text-xs text-info">{w}</p>)}
    </section>
  );
}

/** Where a code's pieces appear, before one is pasted: the slots a code fills, and where to find one. */
function EmptyPanel() {
  const t = useTranslations("decoder");
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4" aria-label={t("holds")}>
      <h2 className="text-base">{t("noPieces")}</h2>
      <p className="text-sm text-ink-dim">{t("noPiecesLead")}</p>
      <ul aria-hidden className="grid w-fit grid-cols-7 gap-1">
        {VISIBLE_SLOTS.map((slot) => (
          <li key={slot}><ItemRing icon={null} slot={slot} size={34} empty /></li>
        ))}
      </ul>
      <Link href="/community-gallery" className="pill mt-auto self-start">{t("findOne")}</Link>
    </section>
  );
}

function WorldResultView({ result, code }: { result: WorldResult; code: string }) {
  const t = useTranslations("decoder");
  return (
    <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4" aria-label={t("holds")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base">{t("placeCount", { count: result.places.length })}</h2>
        <CopyButton code={code} toastHint={t("worldHint")} />
      </div>
      <ul className="divide-y divide-line">
        {result.places.map((p) => (
          <li key={p.tag} className="py-2">
            <p className="text-sm">{p.info?.name ?? t("unknownPlace", { tag: p.tag })}</p>
            <p className="text-xs text-ink-faint">
              {p.info ? p.info.path || p.info.group : t("notInCatalogue")}
            </p>
            <ul className="mt-1.5 flex flex-wrap gap-3">
              {WORLD_ROWS.map((row) => {
                const r = p.rows[row];
                if (!r) return null;
                return (
                  <li key={row} className="flex items-center gap-1.5 text-xs text-ink-dim capitalize">
                    <span aria-hidden className="size-3 rounded-full border border-line" style={{ background: r.colour ? toCss(r.colour) : undefined }} />
                    {row}
                    {r.mode !== null && <span className="text-ink-faint normal-case">{WORLD_MODES[r.mode]}</span>}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Decoder({ initial = "", canPublish = false, signedIn = false, remixOf = null, saved = null }: {
  initial?: string;
  /** False where nothing can be kept: the built-in looks, with no database behind them. */
  canPublish?: boolean;
  signedIn?: boolean;
  remixOf?: RemixOf | null;
  /** Where `initial` stands in the account, when the page already knows: shown until the code changes. */
  saved?: LoadoutState | null;
}) {
  const t = useTranslations("decoder");
  const router = useRouter();
  // The box holds the look alone. A picture the pasted text carried is taken out of it
  // here, in the browser, and kept beside it: the server is only ever sent the look.
  const [text, setText] = useState(() => (initial.includes("~") ? splitCode(initial).look : initial));
  const [held, setHeld] = useState<{ look: string; picture: CodePicture } | null>(() => {
    const first = splitCode(initial);
    return first.picture ? { look: first.look, picture: first.picture } : null;
  });
  // The last answer, with the text it is about: it stays on screen while a newer text is read.
  const [read, setRead] = useState<{ text: string; result: InspectResult } | null>(null);
  const result = read?.result ?? null;
  const current = read?.text === text;
  // Slots handed back to the wearer's gear, as the game's own slot clear does. A new code starts with none.
  const [removed, setRemoved] = useState<number[]>([]);
  // The account's copy of the look, with the code it was looked up for.
  const [found, setFound] = useState<{ code: string; state: LoadoutState | null } | null>(null);
  const [pending, start] = useTransition();
  const unreachable = useTranslations("layout")("unreachable");

  function change(next: string) {
    // Only a text with sections is rewritten: anything else is left as it was typed.
    const split = splitCode(next);
    const look = next.includes("~") ? split.look : next;
    setText(look);
    if (!look.trim()) setRead(null);
    // A picture is of the look it came with: it goes when the look in the box changes.
    setHeld((was) => (split.picture ? { look, picture: split.picture } : was && was.look === look.trim() ? was : null));
    setRemoved([]);
  }

  const outfit = result?.kind === "outfit" ? result : null;
  const shownCode = useMemo(() => {
    if (!outfit) return null;
    const slots = Object.fromEntries(
      Object.entries(outfit.outfit.slots).filter(([s]) => !removed.includes(Number(s))),
    );
    return encodeOutfit({ ...outfit.outfit, slots });
  }, [outfit, removed]);
  // The code in the box, once read: until then the look on screen is the one before it, which
  // must not be saved, looked up or paired with the new code's picture.
  const code = current ? shownCode : null;
  const untouched = text === initial && removed.length === 0;
  // The code's own picture, while the look is still the one it was pasted with.
  const carried = held && held.look === text.trim() && removed.length === 0 ? held.picture : null;
  // The code as it was pasted, while no piece has been taken off it: the Gallery knows a
  // look by the code it was published with, not by how this page writes it out.
  const pasted = removed.length === 0 ? text.trim() : undefined;
  const state = found && found.code === code ? found.state : untouched ? saved : null;

  const lookUp = useCallback((of: string, pasted?: string) => {
    loadoutFor(of, pasted).then(
      (next) => setFound({ code: of, state: next }),
      () => { /* The form keeps what it had: a press will say what is wrong. */ },
    );
  }, []);

  useEffect(() => {
    if (!text.trim()) return;
    // An answer that lands after the box changed is about a code that is no longer in it.
    let wanted = true;
    const handle = setTimeout(() => start(async () => {
      let next: InspectResult;
      try {
        next = await inspectCode(text);
      } catch {
        next = { kind: "error", error: unreachable };
      }
      if (wanted) setRead({ text, result: next });
    }), 150);
    return () => {
      wanted = false;
      clearTimeout(handle);
    };
  }, [text, unreachable]);

  // The account's copy is looked up when the code changes, and again whenever the player
  // comes back to this window: the picture arrives while they are in the game.
  useEffect(() => {
    if (!canPublish || !signedIn || !code) return;
    lookUp(code, pasted);
    const back = () => lookUp(code, pasted);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [canPublish, signedIn, code, pasted, lookUp]);

  async function paste() {
    try {
      change(await navigator.clipboard.readText());
    } catch {
      toast.error(t("clipboardRefused"));
    }
  }

  function remove(slot: number) {
    // A slot of the look before the one in the box is not the new look's to lose.
    if (current) setRemoved((r) => [...r, slot]);
  }

  function kept() {
    if (code) lookUp(code, pasted);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="corona-rim rounded-md">
        <Textarea
          id="code"
          value={text}
          spellCheck={false}
          aria-label={t("codeLabel")}
          aria-invalid={result?.kind === "error"}
          placeholder={t("placeholder")}
          onChange={(e) => change(e.target.value)}
          className="min-h-28 bg-surface font-mono text-xs leading-[18px] break-all"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={paste} className="gap-1.5">
          <ClipboardPaste className="size-4" strokeWidth={1.5} />
          {t("paste")}
        </Button>
        {pending && <Loader2 className="size-4 animate-spin text-ink-faint" aria-label={t("reading")} />}
        {result?.kind === "error" && <p role="alert" className="text-sm text-bad">{result.error}</p>}
        {result && result.kind !== "error" && <p className="text-sm text-good">{t("valid", { kind: result.kind })}</p>}
      </div>
      {read && result?.kind === "world" ? (
        <WorldResultView result={result} code={read.text.trim()} />
      ) : canPublish ? (
        // The form shows before a code is pasted and stays mounted across pastes, so what was typed is kept.
        <div className="grid gap-4 lg:grid-cols-2">
          {outfit && shownCode ? (
            <OutfitPanel
              result={outfit}
              code={shownCode}
              removed={removed}
              onRemove={remove}
              carried={current ? carried : null}
              stored={current && removed.length === 0 ? (state?.picture ?? null) : null}
            />
          ) : (
            <EmptyPanel />
          )}
          <section className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4" aria-label={t("keepLabel")}>
            <h2 className="text-base">{t("keepIt")}</h2>
            <KeepForm
              key={untouched && saved ? "saved" : "code"}
              code={untouched && saved && !code ? initial : code}
              reading={!current && text.trim() !== ""}
              state={state}
              carried={carried}
              signedIn={signedIn}
              remixOf={remixOf}
              onSaved={kept}
            />
          </section>
        </div>
      ) : (
        outfit && shownCode && (
          <OutfitPanel result={outfit} code={shownCode} removed={removed} onRemove={remove} carried={current ? carried : null} stored={null} />
        )
      )}
    </div>
  );
}
