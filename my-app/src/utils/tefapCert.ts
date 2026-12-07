// TEFAP certification validity.
//
// Each TEFAP form template carries the date certifications made on it expire
// (normally Sept 30, the end of the federal fiscal year the form is for), and
// a client's certification lapses the day after that date. Templates saved
// before that date was recorded fall back to the end of the current fiscal
// year. Dates are read in Eastern time, like every other delivery date.

import { deliveryDate, type DeliveryDateInput } from "./deliveryDate";

/** Month (1-based) the federal fiscal year ends in, on the 30th. */
const FISCAL_YEAR_END_MONTH = 9;

/**
 * The last day of the fiscal year containing `from`, as an ISO date: Sept 30
 * of the same year for January through September, of the next year for
 * October through December.
 */
export const tefapFiscalYearEnd = (from: DeliveryDateInput = deliveryDate.today()): string => {
  const day = deliveryDate.toDateTime(from);
  const year = day.month > FISCAL_YEAR_END_MONTH ? day.year + 1 : day.year;

  return `${year}-09-30`;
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

/**
 * When certifications made on a form expire: the template's own expiry date
 * if it has a readable one, otherwise the end of the fiscal year containing
 * `from` (today by default).
 */
export const tefapFormCertExpiry = (
  form: { effectiveTo?: string } | null | undefined,
  from: DeliveryDateInput = deliveryDate.today()
): string => {
  const stored = form?.effectiveTo ? deliveryDate.tryToISODateString(form.effectiveTo) : null;
  return stored ?? tefapFiscalYearEnd(from);
};
