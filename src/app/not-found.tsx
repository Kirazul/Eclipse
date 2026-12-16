import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notFound");
  return { title: t("title") };
}

export default function NotFound() {
  const t = useTranslations("notFound");
  return (
    <main id="main" className="lost">
      {/* The moon alone, with no sun behind it (DESIGN.md). */}
      <div className="moon" aria-hidden="true" />
      <h1>{t("title")}</h1>
      <p>{t("body")}</p>
      <div className="cta">
        <Link className="btn btn--primary" href="/">{t("home")}</Link>
        <Link className="btn btn--ghost" href="/community-gallery">{t("gallery")}</Link>
      </div>
    </main>
  );
}
