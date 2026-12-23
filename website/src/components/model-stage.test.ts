// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EclipseEngine } from "../../packages/engine/src/engine";

const stage = vi.hoisted(() => ({ engine: null as unknown }));
vi.mock("@/lib/viewer/use-engine", () => {
  const engine = async () => stage.engine;
  return { useEngine: () => engine, isAbort: (e: unknown) => (e as Error).name === "AbortError" };
});

const { ModelStage } = await import("./model-stage");

/** The engine's own loadModel over a download the test ends. As in runLoad, one that is replaced ends without an error. */
function engineWithoutGpu() {
  const downloads: { id: string; ends: () => void; fails: () => void }[] = [];
  const worn: string[] = [];
  const engine = Object.assign(Object.create(EclipseEngine.prototype), {
    loadAbort: null, loadPromise: null, loadingId: null, loadSeq: 0, figure: null,
    equip: async (slot: string, item: string | null) => { if (item) worn.push(`${slot} ${item}`); },
    runLoad(id: string, abort: AbortController) {
      return new Promise<void>((resolve, reject) => {
        abort.signal.addEventListener("abort", () => resolve());
        downloads.push({
          id,
          ends: () => {
            if (abort.signal.aborted) return;
            engine.figure = { id };
            resolve();
          },
          fails: () => reject(new Error("offline")),
        });
      });
    },
  });
  return { engine: engine as { figure: { id: string } | null }, downloads, worn };
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const look = (race: string, pieces: Record<number, number> = {}) => h(ModelStage, { pieces, wearer: { race, gender: 0 } });

let made: ReturnType<typeof engineWithoutGpu>;
beforeEach(() => {
  made = engineWithoutGpu();
  stage.engine = made.engine;
});
afterEach(cleanup);

async function pick(races: string[]) {
  const { rerender } = render(look(races[0]));
  await settle();
  made.downloads[0].ends();
  await settle();
  for (const race of races.slice(1)) {
    rerender(look(race));
    await settle();
  }
  return rerender;
}

it.each([
  [["human", "orc"]],
  [["human", "orc", "human"]],
  [["human", "orc", "bloodelf", "orc"]],
  [["human", "orc", "bloodelf", "human"]],
])("ends on the race picked last: %j", async (races) => {
  await pick(races);
  for (const download of made.downloads) download.ends();
  await settle();
  expect(made.engine.figure?.id).toBe(`${races.at(-1)}-male`);
  expect(document.querySelector("[role=status]")).toBeNull();
});

it("asks again for a body that failed to load", async () => {
  const rerender = await pick(["human", "orc"]);
  made.downloads[1].fails();
  await settle();
  rerender(look("orc", { 0: 7 }));
  await settle();
  made.downloads[2].ends();
  await settle();
  expect(made.engine.figure?.id).toBe("orc-male");
});

it("dresses a body in the pieces chosen while it loaded, not the ones before", async () => {
  const rerender = await pick(["human"]);
  rerender(look("orc", { 0: 7 }));
  await settle();
  rerender(look("orc", { 0: 8 }));
  await settle();
  expect(made.downloads.map((d) => d.id)).toEqual(["human-male", "orc-male"]);
  made.downloads[1].ends();
  await settle();
  expect(made.worn).toEqual(["head item-8"]);
});
