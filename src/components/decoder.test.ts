// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dressedCode } from "@/lib/dressing-room";
import { joinCode } from "@/lib/codec/picture";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));

/** The server, answering a pasted code only when the test says so. */
const server = vi.hoisted(() => ({ inspections: [] as (() => void)[], saved: [] as Record<string, unknown>[] }));
vi.mock("@/app/actions", async () => {
  const { decodeOutfit } = await import("@/lib/codec/outfit");
  const { resolveOutfit } = await import("@/lib/catalog");
  const kept = { ok: true, value: { added: true, isPublic: false, lookId: null } };
  return {
    inspectCode: (text: string) => new Promise((resolve) => server.inspections.push(() => {
      const r = decodeOutfit(text);
      if (!r.ok) throw new Error(r.error);
      resolve({ kind: "outfit", outfit: r.outfit, resolved: resolveOutfit(r.outfit), warnings: r.warnings });
    })),
    loadoutFor: async () => ({ setId: null, name: "", picture: null, lookId: null, isPublic: false, canBePublic: false }),
    saveLoadout: async (input: Record<string, unknown>) => (server.saved.push(input), kept),
    saveLoadoutPictured: async (form: FormData) => (server.saved.push(Object.fromEntries(form)), kept),
  };
});

const { Decoder } = await import("./decoder");

const A = dressedCode({ 0: 51227, 4: 51225 }, null)!;
const B = dressedCode({ 0: 50765, 4: 50717 }, null)!;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const paste = (code: string) => fireEvent.change(document.getElementById("code")!, { target: { value: code } });
/** Past the box's own wait, then the server's answer to what is in it. */
async function answered() {
  await wait(200);
  await act(async () => server.inspections.at(-1)!());
  await wait();
}
async function press() {
  await act(async () => { fireEvent.submit(document.getElementById("publish")!); });
  await wait();
}
const saveButton = () => document.querySelector<HTMLButtonElement>('#publish button[type="submit"]')!;
const removers = () => screen.getAllByRole("button", { name: /back to|remove/i });

beforeEach(async () => {
  server.inspections.length = server.saved.length = 0;
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => {};
  render(h(Decoder, { canPublish: true, signedIn: true }));
  paste(A);
  await answered();
  fireEvent.change(document.getElementById("loadout-name")!, { target: { value: "My look" } });
});
afterEach(cleanup);

// Until the server has read a pasted code, the page still holds the look before it.
describe("a code pasted over another", () => {
  it("is never saved as the look before it, nor that look with its picture", async () => {
    expect(saveButton().disabled).toBe(false);
    paste(joinCode(B, JPEG));
    expect(saveButton().disabled).toBe(true);
    await press();
    expect(server.saved).toEqual([]);

    await answered();
    await press();
    expect(server.saved).toHaveLength(1);
    expect(server.saved[0]).toMatchObject({ code: B, name: "My look" });
    expect(server.saved[0].picture).toBeInstanceOf(Blob);
  });

  it("starts with every piece, whatever is pressed on the look before it", async () => {
    expect(removers()).toHaveLength(2);
    paste(B);
    await act(async () => { fireEvent.click(removers()[0]); });
    await answered();
    expect(removers()).toHaveLength(2);
    await act(async () => { fireEvent.click(removers()[0]); });
    expect(removers()).toHaveLength(1);
  });

  it("can be saved at once when it is the look already read", async () => {
    paste(B);
    paste(A);
    await press();
    expect(server.saved).toMatchObject([{ code: A }]);
  });
});
