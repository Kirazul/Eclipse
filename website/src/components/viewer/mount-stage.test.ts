// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rides = vi.hoisted(() => [] as { rider: string | null; ends: () => void; fails: () => void }[]);
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/viewer/clip-picker", () => ({ ClipPicker: () => null }));
vi.mock("@/lib/viewer/use-engine", () => {
  const engine = async () => ({
    loadModel: async () => {},
    setRider: (rider: string | null) => new Promise<void>((ends, reject) => rides.push({ rider, ends, fails: () => reject(new Error("offline")) })),
  });
  return { useEngine: () => engine, isAbort: () => false };
});

const { MountStage } = await import("./mount-stage");

const button = () => document.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
const pressed = () => button().getAttribute("aria-pressed") === "true";
const click = () => act(async () => { fireEvent.click(button()); });

beforeEach(async () => {
  rides.length = 0;
  await act(async () => { render(h(MountStage, { mount: { variants: [{ id: "horse", display: 1, name: "Horse", icon: null }] } as never })); });
});
afterEach(cleanup);

it("keeps the rider button pressed when only an earlier try failed", async () => {
  for (let i = 0; i < 3; i++) await click();
  expect(rides.map((r) => r.rider)).toEqual(["human-male", null, "human-male"]);
  await act(async () => rides[2].ends());
  await act(async () => rides[0].fails());
  expect(pressed()).toBe(true);
});

it("lets the button go when the rider it asked for failed", async () => {
  await click();
  expect(pressed()).toBe(true);
  await act(async () => rides[0].fails());
  expect(pressed()).toBe(false);
});
