import { describe, expect, it } from "@jest/globals";
import {
  buildRouteCsvRow,
  formatDeliveryExportHeaders,
} from "../../../pages/Delivery/RouteExport";
import { RowData } from "../../../pages/Delivery/types/deliveryTypes";

describe("route spreadsheet export", () => {
  it("uses the requested driver-route columns", () => {
    const row = {
      id: "client-1",
      clientid: "client-1",
      firstName: "Jamie",
      lastName: "Example",
      address: "123 Example St",
      phone: "202-555-0100",
      tefapCertDate: "2026-07-01",
      startDate: "2020-01-01",
      deliveryDetails: {
        deliveryInstructions: "",
        dietaryRestrictions: {
          lowSugar: false,
          kidneyFriendly: false,
          vegan: false,
          vegetarian: false,
          halal: false,
          microwaveOnly: false,
          softFood: false,
          lowSodium: false,
          heartFriendly: false,
          foodAllergens: [],
          otherText: "",
          other: false,
        },
      },
    } as RowData;

    const csvRow = buildRouteCsvRow(row, "10:00 AM", "2026-08-27");

    expect(Object.keys(csvRow)).toEqual([
      "firstName",
      "lastName",
      "address",
      "zip",
      "quadrant",
      "ward",
      "phone",
      "adults",
      "children",
      "seniors",
      "total",
      "deliveryInstructions",
      "dietaryRestrictions",
      "dietaryPreferences",
      "tefap",
      "startDate",
      "time",
      "newClient",
    ]);
    expect(csvRow.tefap).toBe("2026-07-01");
    expect(csvRow.startDate).toBe("2020-01-01");
    expect(csvRow.newClient).toBe("");

    expect(Object.keys(formatDeliveryExportHeaders([csvRow])[0])).toEqual([
      "FIRST NAME",
      "LAST NAME",
      "ADDRESS",
      "ZIP",
      "QUADRANT",
      "WARD",
      "PHONE",
      "ADULTS",
      "CHILDREN",
      "SENIORS",
      "TOTAL",
      "DELIVERY INSTRUCTIONS",
      "DIETARY RESTRICTIONS",
      "DIETARY PREFERENCES",
      "TEFAP",
      "START DATE",
      "TIME",
      "NEW CLIENT",
    ]);
  });

  it("flags new clients only during the week of their first delivery", () => {
    const makeRow = (firstDeliveryDate?: string) =>
      ({
        id: "client-1",
        clientid: "client-1",
        firstName: "Jamie",
        lastName: "Example",
        address: "123 Example St",
        phone: "202-555-0100",
        deliveryDetails: { deliveryInstructions: "" },
        firstDeliveryDate,
      }) as unknown as RowData;

    // 2026-08-27 is a Thursday; its Sunday–Saturday week is 08-23 through 08-29.
    expect(buildRouteCsvRow(makeRow("2026-08-27"), "10:00 AM", "2026-08-27").newClient).toBe(
      "Yes"
    );
    expect(buildRouteCsvRow(makeRow("2026-08-24"), "10:00 AM", "2026-08-27").newClient).toBe(
      "Yes"
    );
    expect(buildRouteCsvRow(makeRow("2026-08-20"), "10:00 AM", "2026-08-27").newClient).toBe("");
    expect(buildRouteCsvRow(makeRow(undefined), "10:00 AM", "2026-08-27").newClient).toBe("");
  });

  it("formats delivery export headers in uppercase with readable spacing", () => {
    const [formattedRow] = formatDeliveryExportHeaders([
      {
        firstName: "Jamie",
        deliveryInstructions: "Call first",
        startDate: "2026-08-27",
        "Client Unit ": "Apt 4",
        "Dropoff Instructions \n(250 character max)": "Knock",
      },
    ]);

    expect(Object.keys(formattedRow)).toEqual([
      "FIRST NAME",
      "DELIVERY INSTRUCTIONS",
      "START DATE",
      "CLIENT UNIT",
      "DROPOFF INSTRUCTIONS (250 CHARACTER MAX)",
    ]);
  });
});