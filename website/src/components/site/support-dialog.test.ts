import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// The DLL buttons wait on GitHub; the section is read here with their fallback.
vi.mock("@/lib/releases", () => ({ dllReleases: async () => [] }));

const { Download } = await import("./landing");

// The support dialog no longer greets a first visit: it opens once, right after a
// visitor's first download, which it finds by the data-download mark on the links.
describe("the Download section's links", () => {
  const html = renderToStaticMarkup(createElement(Download));
  const marked = [...html.matchAll(/<a [^>]*data-download[^>]*>/g)].map(([a]) => a);

  it("marks the zip and the DLL as downloads, so thanks can follow them", () => {
    expect(marked.some((a) => a.includes('target="_blank"'))).toBe(true);
    expect(marked.some((a) => a.includes("dinput8.dll"))).toBe(true);
  });

  it("marks nothing that only scrolls to the section", () => {
    expect(marked.filter((a) => a.includes('href="#'))).toEqual([]);
  });
});
