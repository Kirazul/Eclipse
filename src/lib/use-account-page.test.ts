// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useAccount } from "./use-account";

function Part({ name }: { name: string }) {
  const [account, , checking] = useAccount();
  return h("p", null, `${name}: ${checking ? "checking" : (account?.name ?? "signed out")}`);
}
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("asks again after the server failed, so a signed-in visitor is not left signed out", async () => {
  document.cookie = "sb-test-auth-token=1";
  const answers = [new Response("down", { status: 500 }), Response.json({ account: { id: "me", name: "Kira" } })];
  const ask = vi.fn(async () => answers.shift()!);
  vi.stubGlobal("fetch", ask);

  render(h(Part, { name: "header" }));
  await wait();
  screen.getByText("header: signed out");

  render(h(Part, { name: "comments" }));
  await wait();
  screen.getByText("comments: Kira");
  screen.getByText("header: Kira");
  expect(ask).toHaveBeenCalledTimes(2);
});
