import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_ZOOM, panBy, UNZOOMED, zoomAt, type Size, type View } from "./zoom";

const EPS = 1e-6;
const px = fc.double({ min: -10_000, max: 10_000, noNaN: true });
const point = fc.record({ x: px, y: px });
const size: fc.Arbitrary<Size> = fc.record({ width: fc.integer({ min: 0, max: 8000 }), height: fc.integer({ min: 0, max: 5000 }) });

// What the viewer can ask: the wheel, a pinch and the buttons multiply the scale, a drag
// moves the picture, and a double click goes back out. A fast wheel overshoots by far.
const action = fc.oneof(
  fc.record({ by: fc.oneof(fc.constantFrom(1.5, 1 / 1.5), fc.double({ min: 0, max: 50, noNaN: true })), at: point }),
  fc.record({ drag: point }),
  fc.constant("whole" as const),
);
type Action = typeof action extends fc.Arbitrary<infer T> ? T : never;

const act = (view: View, a: Action, of: Size): View =>
  a === "whole" ? UNZOOMED : "drag" in a ? panBy(view, a.drag, of) : zoomAt(view, view.scale * a.by, a.at, of);

const after = (actions: Action[], of: Size) => actions.reduce((view, a) => act(view, a, of), UNZOOMED);

describe("a screenshot under any run of zooms and drags", () => {
  it("stays between whole and the maximum, with no edge inside the viewer", async () => {
    await fc.assert(fc.property(size, fc.array(action, { maxLength: 30 }), (of, actions) => {
      const { scale, x, y } = after(actions, of);
      expect(scale).toBeGreaterThanOrEqual(1);
      expect(scale).toBeLessThanOrEqual(MAX_ZOOM);
      expect(Math.abs(x)).toBeLessThanOrEqual(((scale - 1) * of.width) / 2 + EPS);
      expect(Math.abs(y)).toBeLessThanOrEqual(((scale - 1) * of.height) / 2 + EPS);
    }), { numRuns: 1000 });
  });

  it("keeps the point under the pointer still, unless an edge stops it", async () => {
    await fc.assert(fc.property(size, fc.array(action, { maxLength: 10 }), fc.double({ min: 0, max: 8, noNaN: true }), point, (of, actions, by, at) => {
      const from = after(actions, of);
      const to = zoomAt(from, from.scale * by, at, of);
      for (const [axis, length] of [["x", of.width], ["y", of.height]] as const) {
        if (Math.abs(to[axis]) >= ((to.scale - 1) * length) / 2 - EPS) continue;
        // The same spot of the picture is drawn there before and after.
        expect((at[axis] - to[axis]) / to.scale).toBeCloseTo((at[axis] - from[axis]) / from.scale, 5);
      }
    }), { numRuns: 1000 });
  });
});
