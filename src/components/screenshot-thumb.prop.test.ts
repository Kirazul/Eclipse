import * as fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { screenshotFiles, smallOf, thumbOf } from "@/lib/screenshots";
import { ScreenshotThumb } from "./screenshot-thumb";

vi.mock("server-only", () => ({}));

const file = fc.tuple(fc.uuid(), fc.uuid(), fc.constantFrom("avif", "webp")).map(([owner, id, type]) => `${owner}/${id}.${type}`);

describe("a picture's stored copies", () => {
  it("are three files beside each other, and removing the picture names all three", async () => {
    await fc.assert(fc.property(file, (path) => {
      const files = screenshotFiles(path);
      expect(new Set(files).size).toBe(3);
      expect(files).toEqual(expect.arrayContaining([path, thumbOf(path), smallOf(path)]));
      for (const f of files) expect(f.split("/")[0]).toBe(path.split("/")[0]);
      // The same from a picture's link as from its path.
      expect(smallOf(`https://files.test/${path}`)).toBe(`https://files.test/${smallOf(path)}`);
    }));
  });
});

describe("a picture on a card", () => {
  it("offers the small copy and the thumbnail by their widths, and never the full file", async () => {
    await fc.assert(fc.property(file, fc.boolean(), (path, eager) => {
      const src = `https://files.test/${path}`;
      const html = renderToStaticMarkup(createElement(ScreenshotThumb, { src, sizes: "50vw", eager }));
      const img = html.slice(html.indexOf("<img"));
      expect(/srcSet="([^"]*)"/i.exec(img)?.[1]).toBe(`${smallOf(src)} 480w, ${thumbOf(src)} 960w`);
      expect(/ src="([^"]*)"/.exec(img)?.[1]).toBe(thumbOf(src));
      expect(img).toContain('sizes="50vw"');
      expect(html).not.toContain(path);
    }));
  });
});
