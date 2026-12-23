import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { slotIdOf } from "@/lib/viewer/figure";
import { LookModel } from "./look-model";

const drawn = Array.from({ length: 19 }, (_, slot) => slot).filter(slotIdOf);

describe("a look's 3D preview", () => {
  it("is offered at 70% of the pieces and not below, for every number a look can have", () => {
    for (let total = 0; total <= drawn.length; total++) {
      for (let baked = 0; baked <= total; baked++) {
        for (const wearer of [null, { race: 1, gender: 1 }]) {
          const pieces = Object.fromEntries(drawn.slice(0, total).map((slot, i) => [slot, i < baked ? 179769 + i : null]));
          const html = renderToStaticMarkup(createElement(LookModel, { pieces, wearer, gallery: [], backdrop: "/scene.webp", title: "Raid night" }));
          const offered = total ? baked * 10 >= total * 7 : wearer !== null;
          expect({ total, baked, wearer, offered: html.includes("Show 3D preview") }).toEqual({ total, baked, wearer, offered });
        }
      }
    }
  });
});
