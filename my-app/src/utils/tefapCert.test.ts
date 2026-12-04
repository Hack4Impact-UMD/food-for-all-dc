import { describe, expect, it } from "@jest/globals";
import { isTefapCertValid, tefapFiscalYearEnd } from "./tefapCert";

describe("tefapFiscalYearEnd", () => {
  it("is Sept 30 of the same year through September", () => {
    expect(tefapFiscalYearEnd("2027-01-01")).toBe("2027-09-30");
    expect(tefapFiscalYearEnd("2027-09-30")).toBe("2027-09-30");
  });

  it("rolls to the next year from October 1", () => {
    expect(tefapFiscalYearEnd("2026-10-01")).toBe("2027-09-30");
    expect(tefapFiscalYearEnd("2026-12-04")).toBe("2027-09-30");
  });
});

describe("isTefapCertValid", () => {
  it("is valid through the expiry date and invalid the day after", () => {
    expect(isTefapCertValid("2027-09-30", "2027-09-30")).toBe(true);
    expect(isTefapCertValid("2027-09-30", "2027-10-01")).toBe(false);
  });

  it("accepts the display format stored on older profiles", () => {
    expect(isTefapCertValid("09/30/2027", "2027-06-01")).toBe(true);
  });

  it("treats a missing or unreadable date as invalid", () => {
    expect(isTefapCertValid("", "2027-06-01")).toBe(false);
    expect(isTefapCertValid(undefined, "2027-06-01")).toBe(false);
    expect(isTefapCertValid("not a date", "2027-06-01")).toBe(false);
  });
});
