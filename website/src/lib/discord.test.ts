import { afterEach, describe, expect, it, vi } from "vitest";
import { postWebhook } from "./discord";

const answer = (status: number, body: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("postWebhook", () => {
  it("waits as long as Discord asks after a 429, then posts once more", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(answer(429, { retry_after: 0.5 })).mockResolvedValueOnce(answer(204));
    vi.stubGlobal("fetch", fetch);
    const sent = postWebhook("https://discord.test/hook", []);
    await vi.advanceTimersByTimeAsync(499);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await sent).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("gives up on a wait longer than a few seconds, with no second try", async () => {
    const fetch = vi.fn().mockResolvedValue(answer(429, { retry_after: 60 }));
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await postWebhook("https://discord.test/hook", [])).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never turns mentions on", async () => {
    const fetch = vi.fn().mockResolvedValue(answer(204));
    vi.stubGlobal("fetch", fetch);
    await postWebhook("https://discord.test/hook", [{ title: "@everyone" }]);
    expect(JSON.parse(fetch.mock.calls[0][1].body).allowed_mentions).toEqual({ parse: [] });
  });
});
