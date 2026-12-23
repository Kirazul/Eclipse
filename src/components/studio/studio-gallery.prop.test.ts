import * as fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { find, parseHtml } from "@/test/html";
import { picture } from "@/test/looks";
import { arrowStep, StudioGallery } from "./studio-gallery";

/** An element that holds others, as far as arrowStep can tell. */
interface Box {
  contains(node: unknown): boolean;
}
const box = (inside: unknown[] = []): Box => {
  const self: Box = { contains: (node) => node === self || inside.includes(node) };
  return self;
};

describe("one press of a key", () => {
  it("moves one screenshot at most, and only for the element it was pressed in", async () => {
    const key = fc.oneof(fc.constantFrom("ArrowLeft", "ArrowRight", "ArrowUp", "Enter", "+", "-", "Tab"), fc.string());
    await fc.assert(fc.property(key, fc.constantFrom("gallery", "its button", "viewer", "viewer's button", "page"), (pressed, place) => {
      const button = box();
      const gallery = box([button]);
      const viewerButton = box();
      const viewer = box([viewerButton]);
      const target = { gallery, "its button": button, viewer, "viewer's button": viewerButton, page: box() }[place];
      // React bubbles a press in the viewer up to the gallery, though the page keeps them apart.
      const step = arrowStep({ key: pressed, target, currentTarget: gallery } as never);
      const mine = place === "gallery" || place === "its button";
      expect(step).toBe(!mine ? 0 : pressed === "ArrowRight" ? 1 : pressed === "ArrowLeft" ? -1 : 0);
    }), { numRuns: 500 });
  });
});

describe("a look's screenshots", () => {
  it("open on the first, with a way to each other one", async () => {
    await fc.assert(fc.property(fc.uniqueArray(picture, { minLength: 1, maxLength: 8 }), (images) => {
      const root = parseHtml(renderToStaticMarkup(createElement(StudioGallery, { images, title: "Frost" })));
      const whole = find(root, (n) => n.tag === "img" && Boolean(n.attrs.alt));
      expect(whole.map((n) => n.attrs.src)).toEqual([images[0]]);
      // Both the picture and the blurred copy behind it are the page's largest paint: neither waits to be scrolled to.
      const frame = find(root, (n) => n.tag === "img" && n.attrs.src === images[0]);
      expect(frame).toHaveLength(2);
      expect(frame.filter((n) => n.attrs.loading === "lazy")).toEqual([]);
      const thumbs = find(root, (n) => (n.attrs.class ?? "").split(" ").includes("gallery__thumb"));
      expect(thumbs.length).toBe(images.length > 1 ? images.length : 0);
      expect(thumbs.map((n) => n.attrs["aria-current"])).toEqual(images.length > 1 ? images.map((_, i) => String(i === 0)) : []);
    }), { numRuns: 50 });
  });
});
