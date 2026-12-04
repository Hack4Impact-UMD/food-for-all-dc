import { describe, expect, it } from "@jest/globals";
import { canChangeNewClientFlags, isNewClientForDeliveryWeek } from "../../utils/newClientWeek";

// 2026-08-16 is a Sunday and 2026-08-22 is a Saturday.
describe("isNewClientForDeliveryWeek", () => {
  it("flags a client whose first delivery is the route date", () => {
    expect(isNewClientForDeliveryWeek("2026-08-19", "2026-08-19")).toBe(true);
  });

  it("treats Sunday and Saturday as the same week", () => {
    expect(isNewClientForDeliveryWeek("2026-08-16", "2026-08-22")).toBe(true);
    expect(isNewClientForDeliveryWeek("2026-08-22", "2026-08-16")).toBe(true);
  });

  it("does not flag across the Saturday-to-Sunday week boundary", () => {
    expect(isNewClientForDeliveryWeek("2026-08-22", "2026-08-23")).toBe(false);
    expect(isNewClientForDeliveryWeek("2026-08-15", "2026-08-16")).toBe(false);
  });

  it("does not flag a client whose first delivery was in a previous week", () => {
    expect(isNewClientForDeliveryWeek("2026-08-12", "2026-08-19")).toBe(false);
    expect(isNewClientForDeliveryWeek("2025-08-19", "2026-08-19")).toBe(false);
  });

  it("flags a client whose first delivery is later in the same week", () => {
    expect(isNewClientForDeliveryWeek("2026-08-21", "2026-08-17")).toBe(true);
  });

  it("does not flag when the first delivery date is missing or invalid", () => {
    expect(isNewClientForDeliveryWeek("", "2026-08-19")).toBe(false);
    expect(isNewClientForDeliveryWeek(undefined, "2026-08-19")).toBe(false);
    expect(isNewClientForDeliveryWeek(null, "2026-08-19")).toBe(false);
    expect(isNewClientForDeliveryWeek("not a date", "2026-08-19")).toBe(false);
  });

  it("does not flag when the route date is missing", () => {
    expect(isNewClientForDeliveryWeek("2026-08-19", "")).toBe(false);
  });

  it("uses the Eastern calendar day for timestamps near midnight", () => {
    // 2026-08-23T02:00Z is still Saturday 2026-08-22 at 10 PM in New York.
    expect(isNewClientForDeliveryWeek(new Date("2026-08-23T02:00:00Z"), "2026-08-17")).toBe(true);
  });

  it("handles weeks that span a daylight saving change", () => {
    // DST ends Sunday 2026-11-01.
    expect(isNewClientForDeliveryWeek("2026-11-01", "2026-11-07")).toBe(true);
    expect(isNewClientForDeliveryWeek("2026-10-31", "2026-11-01")).toBe(false);
  });
});

describe("canChangeNewClientFlags", () => {
  // Route date is Wednesday 2026-08-19; its week ends Saturday 2026-08-22.
  it("is true for changes on or before the end of the route's week", () => {
    expect(canChangeNewClientFlags(["2026-08-01"], "2026-08-19")).toBe(true);
    expect(canChangeNewClientFlags(["2026-08-21"], "2026-08-19")).toBe(true);
    expect(canChangeNewClientFlags(["2026-08-22"], "2026-08-19")).toBe(true);
  });

  it("is false when every change is after the route's week", () => {
    expect(canChangeNewClientFlags(["2026-08-23", "2026-09-02"], "2026-08-19")).toBe(false);
  });

  it("is true when any one of several changes falls in range", () => {
    expect(canChangeNewClientFlags(["2026-09-02", "2026-08-18"], "2026-08-19")).toBe(true);
  });

  it("treats an empty change list as possibly affecting the flags", () => {
    expect(canChangeNewClientFlags([], "2026-08-19")).toBe(true);
  });

  it("is false when the route date is missing", () => {
    expect(canChangeNewClientFlags(["2026-08-19"], "")).toBe(false);
  });
});
