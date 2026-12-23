import { describe, expect, it } from "vitest";
import { batchProgram } from "../src/wow/programs";

describe("edge fade", () => {
  it("is retail's on the programs that have it, and only them", () => {
    expect(batchProgram(2, 0x8021).edgeFade).toBe(true);
    expect(batchProgram(2, 0x8015).edgeFade).toBe(true);
    expect(batchProgram(2, 0x8000).edgeFade).toBe(false);
    expect(batchProgram(2, 0x4014).edgeFade).toBe(false);
  });
  it("a second UV set is read by the programs that name it", () => {
    expect(batchProgram(2, 0x4014).uvSources.slice(0, 2)).toEqual([0, 1]);
    expect(batchProgram(2, 0x14).uvSources.slice(0, 2)).toEqual([0, 0]);
  });
});
