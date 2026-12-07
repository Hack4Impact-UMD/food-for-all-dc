import { describe, expect, it } from "@jest/globals";
import { isTefapCertValid, tefapFiscalYearEnd, tefapFormCertExpiry } from "./tefapCert";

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

describe("ETL-migrated clients", () => {
  // ETL/firebase_migration_v2.py stamps every imported client that had TEFAP on
  // file with TEFAP_FY26_CERT_DATE = 2026-03-15. FY26 ended 2026-09-30, so these
  // clients are deliberately treated as lapsed and cannot be scheduled until
  // they are recertified on the current form.
  const ETL_FY26_CERT_DATE = "2026-03-15";

  it("covers dates up to the ETL default and lapses after it", () => {
    expect(isTefapCertValid(ETL_FY26_CERT_DATE, "2026-03-15")).toBe(true);
    expect(isTefapCertValid(ETL_FY26_CERT_DATE, "2026-03-16")).toBe(false);
    expect(isTefapCertValid(ETL_FY26_CERT_DATE, "2026-12-07")).toBe(false);
  });
});

describe("tefapFormCertExpiry", () => {
  it("uses the date set on the form, whatever year it is", () => {
    expect(tefapFormCertExpiry({ effectiveTo: "2026-09-30" }, "2026-03-01")).toBe("2026-09-30");
    expect(tefapFormCertExpiry({ effectiveTo: "2030-09-30" }, "2026-03-01")).toBe("2030-09-30");
  });

  it("falls back to the fiscal year end when the form has no readable date", () => {
    expect(tefapFormCertExpiry({ effectiveTo: "" }, "2027-09-20")).toBe("2027-09-30");
    expect(tefapFormCertExpiry({ effectiveTo: "not a date" }, "2027-10-01")).toBe("2028-09-30");
    expect(tefapFormCertExpiry(undefined, "2027-10-01")).toBe("2028-09-30");
  });
});
