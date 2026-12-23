// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/components/item-icon", () => ({ ItemRing: () => null }));

const { SetPicker } = await import("./set-picker");

const set = (id: number, name: string) => ({ id, name, shown: 1, total: 1, pieces: {} });
const wait = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("wears the set clicked while a random one was on its way", async () => {
  const rolls: ((r: Response) => void)[] = [];
  vi.stubGlobal("fetch", (url: string) =>
    url.includes("at=") ? new Promise<Response>((r) => rolls.push(r)) : Promise.resolve(Response.json([set(1, "Clicked set")])));
  const worn: string[] = [];
  render(h(SetPicker, { setCount: 5, onWear: (s) => void worn.push(s.name) }));
  await wait(200);
  const random = () => screen.getByRole<HTMLButtonElement>("button", { name: /random/i });

  fireEvent.click(random());
  fireEvent.click(screen.getByRole("button", { name: /Clicked set/ }));
  rolls[0](Response.json([set(2, "Rolled set")]));
  await wait();
  expect(worn).toEqual(["Clicked set"]);

  expect(random().disabled).toBe(false);
  fireEvent.click(random());
  rolls[1](Response.json([set(3, "Second roll")]));
  await wait();
  expect(worn).toEqual(["Clicked set", "Second roll"]);
});
