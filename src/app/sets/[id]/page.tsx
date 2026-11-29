import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Decoder } from "@/components/decoder";
import { RemoveGameSet } from "@/components/game-sync";
import { HubTitle } from "@/components/hub";
import { SignInOptions } from "@/components/sign-in-dialog";
import { repository } from "@/lib/data";
import { looksByKey, OWN_LOOKS, stateOfSet, unpicturedCodes } from "@/lib/loadouts";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("hub");
  return { title: t("yourSet"), robots: { index: false, follow: false } };
}

// RLS answers: a set that is not the visitor's is a set that does not exist. The
// Decoder brings the breakdown and the one form a loadout has: its picture, the name it
// is shown under, and private or public. Public writes a look; the set stays as it was.
export default async function SetPage({ params }: Props) {
  const t = await getTranslations("hub");
  const ts = await getTranslations("set");
  // Signed out, the database refuses the read outright: ask for the sign-in instead.
  const account = await repository.getAccount();
  if (!account) {
    return (
      <main id="main" className="wrap flex flex-col gap-6 py-10">
        <HubTitle title={t("yourSet")} blurb={t("signInForSets")} />
        {repository.live && (
          <div className="max-w-sm">
            <SignInOptions />
          </div>
        )}
      </main>
    );
  }
  const set = await repository.getGameSet((await params).id);
  if (!set) notFound();
  const mine = await repository.listOutfits({ sort: "newest", authorId: account.id, pageSize: OWN_LOOKS, includePrivate: true });
  const looks = looksByKey(mine.posts);
  // With no picture of its own, the Gallery's picture of the same look, when it has one.
  const shown = await repository.publicPictures(unpicturedCodes([set], looks));
  return (
    <main id="main" className="wrap flex flex-col gap-6 py-10">
      <Link href="/loadouts" className="flex items-center gap-1.5 self-start text-sm text-ink-dim hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" />
        {ts("back")}
      </Link>
      <div className="flex items-start justify-between gap-3">
        <HubTitle title={set.name} blurb={t("privateSet")} />
        <RemoveGameSet id={set.id} name={set.name} after="/loadouts" />
      </div>
      <Decoder initial={set.code} canPublish={repository.live} signedIn saved={stateOfSet(set, looks, shown[set.code] ?? null)} />
    </main>
  );
}
