import { beforeEach, describe, expect, it, vi } from "vitest";

const randomLookId = vi.fn();
vi.mock("@/lib/data", () => ({ repository: { randomLookId: () => randomLookId() } }));

const { GET } = await import("./route");
const request = new Request("https://example.test/community-gallery/random");

describe("random look", () => {
  beforeEach(() => randomLookId.mockReset());

  it("redirects to one of the public looks, uncached", async () => {
    randomLookId.mockResolvedValue("b");
    const res = await GET(request);
    expect(res.status).toBe(307);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("location")).toBe("https://example.test/community-gallery/b");
  });

  it("falls back to the Gallery when there are no looks", async () => {
    randomLookId.mockResolvedValue(null);
    const res = await GET(request);
    expect(res.headers.get("location")).toBe("https://example.test/community-gallery");
  });
});
