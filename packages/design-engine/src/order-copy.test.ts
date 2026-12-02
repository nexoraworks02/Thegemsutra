import { describe, expect, it } from "vitest";
import { STAGE_INFO, orderMix, placedCopy, stageCopy } from "./production";

/* Order-confirmation wording must match what was ordered (standard, personalised, mixed). */
const ring = { metadata: { style_code: "JS0001", design: {} } };
const earrings = { metadata: {} };
const noMeta = { metadata: null };

describe("order confirmation wording", () => {
  it("classifies orders by the server-written style_code only", () => {
    expect(orderMix([ring])).toBe("personalised");
    expect(orderMix([earrings, noMeta])).toBe("standard");
    expect(orderMix([ring, earrings])).toBe("mixed");
    expect(orderMix([{ metadata: { style_code: "" } }])).toBe("standard");
    expect(orderMix([])).toBe("standard");
    expect(orderMix(null)).toBe("standard");
    expect(orderMix([{ metadata: { photo_personalisation: { kind: "photo-personalised" } } }])).toBe("personalised");
    expect(orderMix([{ metadata: { photo_personalisation: { kind: "photo-personalised" } } }, earrings])).toBe("mixed");
  });

  it("personalised orders keep the existing workshop message unchanged", () => {
    expect(placedCopy("personalised").customerMessage).toBe(STAGE_INFO.placed.customerMessage);
    expect(STAGE_INFO.placed.customerMessage).toMatch(/Your design has been sent to our workshop/);
  });

  it("standard orders never mention a design or the workshop", () => {
    const m = placedCopy("standard").customerMessage;
    expect(m).not.toMatch(/design|workshop|engrav|artisans start/i);
    expect(m).toMatch(/preparing your jewelry/);
  });

  it("mixed orders mention both the personalised pieces and the rest of the order", () => {
    const m = placedCopy("mixed").customerMessage;
    expect(m).toMatch(/personalised pieces/);
    expect(m).toMatch(/rest of your order/);
    expect(m).not.toMatch(/Your design has been sent/);
  });

  it("stageCopy applies order-aware wording only to the placed stage", () => {
    expect(stageCopy("placed", [earrings]).customerMessage).toBe(placedCopy("standard").customerMessage);
    expect(stageCopy("shipped", [earrings])).toEqual({ customerTitle: STAGE_INFO.shipped.customerTitle, customerMessage: STAGE_INFO.shipped.customerMessage });
    expect(stageCopy("placed").customerMessage).toBe(STAGE_INFO.placed.customerMessage);
  });
});
