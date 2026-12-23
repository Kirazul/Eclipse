// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Vote = { up: boolean; counted: (total: number) => Promise<void>; refused: () => Promise<void>; dropped: () => Promise<void> };
const server = vi.hoisted(() => ({ votes: [] as Vote[], voted: (() => {}) as (ids: string[]) => void }));
vi.mock("sonner", () => ({ toast: { error() {} } }));
vi.mock("@/app/actions", async () => {
  const { act } = await import("@testing-library/react");
  return {
    votedLooks: () => new Promise<string[]>((resolve) => { server.voted = resolve; }),
    voteOutfit: (_look: string, up: boolean) => new Promise((resolve, reject) => server.votes.push({
      up,
      counted: (value) => act(async () => resolve({ ok: true, value })),
      refused: () => act(async () => resolve({ ok: false, error: "No" })),
      dropped: () => act(async () => reject(new Error("offline"))),
    })),
  };
});

const { UpvoteButton } = await import("./upvote-button");

const button = () => screen.getByRole("button");
const click = () => act(async () => { fireEvent.click(button()); });
const shows = () => [button().getAttribute("aria-pressed") === "true", Number(button().textContent)];
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
/** The server's word on whether this visitor had voted. */
const knows = (voted: boolean) => act(async () => server.voted(voted ? ["look"] : []));

beforeEach(async () => {
  server.votes.length = 0;
  document.cookie = "sb-test-auth-token=1";
  render(h(UpvoteButton, { id: "look", count: 5 }));
  await wait();
});
afterEach(cleanup);

// Next sends a page's actions one at a time, so answers come back in the order of the clicks.
describe("the upvote button, once every click is answered, shows the vote the server holds", () => {
  it("when both of two quick clicks fail", async () => {
    await knows(false);
    await click();
    await click();
    await server.votes[0].dropped();
    await server.votes[1].dropped();
    expect(shows()).toEqual([false, 5]);
  });

  it("when the first counts and the second is refused", async () => {
    await knows(false);
    await click();
    await click();
    await server.votes[0].counted(6);
    await server.votes[1].refused();
    expect(shows()).toEqual([true, 6]);
  });

  it("when a click fails that came before the page knew of an earlier vote", async () => {
    await click();
    await knows(true);
    await server.votes[0].dropped();
    expect(shows()).toEqual([true, 5]);
  });

  it("when that click fails first and the page learns of the vote after", async () => {
    await click();
    await server.votes[0].dropped();
    await knows(true);
    expect(shows()).toEqual([true, 5]);
  });

  it("and until then shows what the visitor asked for", async () => {
    await click();
    expect(shows()).toEqual([true, 6]);
    await knows(false);
    expect(shows()).toEqual([true, 6]);
    await server.votes[0].counted(9);
    expect(shows()).toEqual([true, 9]);
  });
});
