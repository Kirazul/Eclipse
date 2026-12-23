// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { body: string; answer: (r: unknown) => void }[]);
vi.mock("sonner", () => ({ toast: { error() {} } }));
vi.mock("@/components/sign-in-dialog", () => ({ SignInOptions: () => null }));
vi.mock("@/components/comment-actions", () => ({ useViewer: () => ({ account: { id: "me", name: "Kira" }, checking: false }) }));
vi.mock("@/app/actions", () => ({
  postComment: (_look: string, body: string) => new Promise((answer) => sent.push({ body, answer })),
}));

const { CommentForm } = await import("./comment-form");

const box = () => document.getElementById("comment-body") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const enter = () => act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
const answer = (n: number, r: unknown) => act(async () => sent[n].answer(r));

beforeEach(() => {
  sent.length = 0;
  render(h(CommentForm, { outfitId: "look" }));
});
afterEach(cleanup);

it("posts a comment once, however often Enter is pressed", async () => {
  type("Nice look");
  await enter();
  await enter();
  expect(sent.map((s) => s.body)).toEqual(["Nice look"]);
  await answer(0, { ok: true });
  expect(box().value).toBe("");

  type("And another");
  await enter();
  expect(sent.map((s) => s.body)).toEqual(["Nice look", "And another"]);
  // React holds every form busy until all that is on its way is answered, the next test's too.
  await answer(1, { ok: true });
});

it("keeps what is typed while a comment posts, and a comment that was refused", async () => {
  type("First");
  await enter();
  type("Second, half written");
  await answer(0, { ok: true });
  expect(box().value).toBe("Second, half written");

  await enter();
  await answer(1, { ok: false, error: "No" });
  expect(box().value).toBe("Second, half written");
});
