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

/**
 * Whether a delivery change on the given dates can change which clients are new on a
 * route date. Only events on or before the end of the route's week can move a client's
 * first delivery into or out of that week. An empty list is treated as "maybe".
 */
export const canChangeNewClientFlags = (
  changedDateKeys: DeliveryDateInput[],
  routeDeliveryDate: DeliveryDateInput
): boolean => {
  const routeDateTime = deliveryDate.tryToDateTime(routeDeliveryDate);
  if (!routeDateTime) {
    return false;
  }
  if (changedDateKeys.length === 0) {
    return true;
  }

  const routeWeekEnd = getSundayWeekStart(routeDateTime).plus({ days: 6 }).toISODate();
  return changedDateKeys.some((dateKey) => {
    const changedDate = deliveryDate.tryToISODateString(dateKey);
    return Boolean(changedDate && routeWeekEnd && changedDate <= routeWeekEnd);
  });
};
