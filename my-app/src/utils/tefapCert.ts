// TEFAP certification validity.
//
// A TEFAP certification is good for the federal fiscal year it was made in:
// it lapses on September 30, so every client's certification becomes invalid
// together on October 1 and must be renewed on the new fiscal year's form.
// Dates are read in Eastern time, like every other delivery date.

import { deliveryDate, type DeliveryDateInput } from "./deliveryDate";

/** Month (1-based) and day the federal fiscal year ends on. */
const FISCAL_YEAR_END_MONTH = 9;
const FISCAL_YEAR_END_DAY = 30;

/**
 * The last day of the fiscal year containing `from`, as an ISO date: Sept 30
 * of the same year for January through September, of the next year for
 * October through December.
 */
export const tefapFiscalYearEnd = (from: DeliveryDateInput = deliveryDate.today()): string => {
  const day = deliveryDate.toDateTime(from);
  const year = day.month > FISCAL_YEAR_END_MONTH ? day.year + 1 : day.year;

  return `${year}-${String(FISCAL_YEAR_END_MONTH).padStart(2, "0")}-${FISCAL_YEAR_END_DAY}`;
};

/**
 * Whether a certification expiring on `certDate` still covers `asOf` (today by
 * default). The expiry date itself is the last valid day. A missing or
 * unreadable date is not a valid certification.
 */
export const isTefapCertValid = (
  certDate: DeliveryDateInput | null | undefined,
  asOf: DeliveryDateInput = deliveryDate.today()
): boolean => {
  if (!certDate) return false;
  const expiresOn = deliveryDate.tryToISODateString(certDate);
  const day = deliveryDate.tryToISODateString(asOf);
  if (!expiresOn || !day) return false;

  return expiresOn >= day;
};
