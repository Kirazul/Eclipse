import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import en from "@/i18n/messages/en.json";
import ru from "@/i18n/messages/ru.json";
import { HELP_IDS, helpParts } from "./help";

describe("an answer split into words and code", () => {
  it("loses nothing but its backticks, whatever was written", async () => {
    await fc.assert(fc.property(fc.string({ unit: fc.constantFrom("a", " ", "`", "Ж") }), (text) => {
      const parts = helpParts(text);
      expect(parts.map((p) => p.text).join("")).toBe(text.replaceAll("`", ""));
      expect(parts.every((p) => p.text)).toBe(true);
    }));
  });

  it("closes every code run it opens, in both languages", () => {
    for (const messages of [en, ru]) {
      for (const id of HELP_IDS) expect(messages.help[id].answer.split("`").length % 2, id).toBe(1);
    }
  });
});
