import { describe, expect, it } from "@jest/globals";
import { deliveryDate } from "./deliveryDate";

describe("deliveryDate.getUTCDateBounds", () => {
  it("uses the logical Eastern date instead of browser-local date getters", () => {
    class UTCPlusNineDate extends Date {
      getFullYear() {
        return 2026;
      }

      getMonth() {
        return 6;
      }

      getDate() {
        return 31;
      }
    }

    const july30EasternMidday = new UTCPlusNineDate("2026-07-30T16:00:00.000Z");

    expect(july30EasternMidday.getDate()).toBe(31);

    const bounds = deliveryDate.getUTCDateBounds(july30EasternMidday);

    expect(bounds.start.toISOString()).toBe("2026-07-30T00:00:00.000Z");
    expect(bounds.endExclusive.toISOString()).toBe("2026-07-31T00:00:00.000Z");
  });

  it("returns an exclusive next-day boundary", () => {
    const bounds = deliveryDate.getUTCDateBounds("2026-11-01");

    expect(bounds.start.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(bounds.endExclusive.toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });
});

describe("deliveryDate.isSameWeek", () => {
  // 2026-08-23 is a Sunday and 2026-08-29 is a Saturday.
  it("matches dates in the same Sunday–Saturday week", () => {
    expect(deliveryDate.isSameWeek("2026-08-23", "2026-08-29")).toBe(true);
    expect(deliveryDate.isSameWeek("2026-08-29", "2026-08-23")).toBe(true);
    expect(deliveryDate.isSameWeek("2026-08-27", "2026-08-27")).toBe(true);
  });

  it("does not match across a week boundary", () => {
    expect(deliveryDate.isSameWeek("2026-08-22", "2026-08-23")).toBe(false);
    expect(deliveryDate.isSameWeek("2026-08-29", "2026-08-30")).toBe(false);
    expect(deliveryDate.isSameWeek("2026-08-20", "2026-08-27")).toBe(false);
  });

  it("evaluates instants in America/New_York", () => {
    // 2026-08-30T02:00Z is still Saturday 2026-08-29 in New York.
    expect(deliveryDate.isSameWeek("2026-08-30T02:00:00Z", "2026-08-24")).toBe(true);
    expect(deliveryDate.isSameWeek(new Date("2026-08-30T02:00:00Z"), "2026-08-24")).toBe(true);
  });

  it("returns false when either date is missing or invalid", () => {
    expect(deliveryDate.isSameWeek(undefined, "2026-08-27")).toBe(false);
    expect(deliveryDate.isSameWeek("", "2026-08-27")).toBe(false);
    expect(deliveryDate.isSameWeek("not a date", "2026-08-27")).toBe(false);
    expect(deliveryDate.isSameWeek("2026-08-27", "")).toBe(false);
  });
});
