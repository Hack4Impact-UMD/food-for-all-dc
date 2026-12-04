import { deliveryDate, DeliveryDateInput, getSundayWeekStart } from "./deliveryDate";

const getSundayWeekStartISO = (input: DeliveryDateInput): string | null => {
  const dateTime = deliveryDate.tryToDateTime(input);
  if (!dateTime) {
    return null;
  }

  return getSundayWeekStart(dateTime).toISODate();
};

/**
 * A client is "new" on a delivery date when their first delivery falls in the same
 * Sunday-Saturday week as that date, so they are flagged for that whole week only.
 */
export const isNewClientForDeliveryWeek = (
  firstDeliveryDate: DeliveryDateInput,
  routeDeliveryDate: DeliveryDateInput
): boolean => {
  const firstDeliveryWeek = getSundayWeekStartISO(firstDeliveryDate);
  const routeDeliveryWeek = getSundayWeekStartISO(routeDeliveryDate);

  return Boolean(firstDeliveryWeek && firstDeliveryWeek === routeDeliveryWeek);
};
