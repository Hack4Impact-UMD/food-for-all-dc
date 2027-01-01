import React from "react";
import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";

jest.mock("../../auth/firebaseConfig", () => ({ db: {} }));

jest.mock("../../config/dataSources", () => ({
  __esModule: true,
  default: {
    firebase: { clientsCollection: "client-profile2", caseWorkersCollection: "referral" },
  },
}));

jest.mock("firebase/firestore", () => ({
  collection: () => ({ mocked: "collection" }),
  getDocs: () => Promise.resolve({ docs: [] }),
}));

jest.mock("../../services/client-service", () => ({
  clientService: {
    getAllTags: () =>
      Promise.resolve(["Priority", "Saturday Delivery", "TEFAPOnFile"]),
  },
}));

jest.mock("../../services/client-query-service", () => ({
  __esModule: true,
  runClientQuery: () => Promise.resolve({ rows: [] }),
}));

jest.mock("../../components/Spreadsheet/export", () => ({
  exportQueryResults: () => undefined,
  exportRowsWithColumns: () => undefined,
}));

import ClientQueryTool from "./ClientQueryTool";
import * as clientQueryService from "../../services/client-query-service";
import type { ClientQueryResult } from "../../services/client-query-service";

describe("ClientQueryTool", () => {
  beforeEach(() => {
    jest.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    jest.spyOn(clientQueryService, "runClientQuery").mockResolvedValue({
      rows: [],
    });
  });

  it("starts with one filter row and an idle state message", () => {
    render(<ClientQueryTool />);
    expect(
      screen.getByText(/Add one or more filters, then select Run Query/i)
    ).toBeTruthy();
    expect(screen.getAllByLabelText(/Remove filter/i)).toHaveLength(1);
  });

  it("Add Filter creates a new row", () => {
    render(<ClientQueryTool />);
    fireEvent.click(screen.getByRole("button", { name: /Add Filter/i }));
    expect(screen.getAllByLabelText(/Remove filter/i)).toHaveLength(2);
  });

  it("Remove Filter removes a row", () => {
    render(<ClientQueryTool />);
    fireEvent.click(screen.getByRole("button", { name: /Add Filter/i }));
    const removeButtons = screen.getAllByLabelText(/Remove filter/i);
    fireEvent.click(removeButtons[0]);
    expect(screen.getAllByLabelText(/Remove filter/i)).toHaveLength(1);
  });

  it("prevents running an empty query and shows a validation message", async () => {
    render(<ClientQueryTool />);
    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));
    expect(await screen.findByText(/Choose a field/i)).toBeTruthy();
    expect(clientQueryService.runClientQuery).not.toHaveBeenCalled();
  });

  it("uses a single-value input for the contains operator", async () => {
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "Tags" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /contains \(array-contains\)/i }));

    expect(await screen.findByRole("combobox", { name: "Value" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Values" })).toBeNull();
  });

  it("offers tags from the master tag list", async () => {
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "Tags" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /contains \(array-contains\)/i }));
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Value" }));

    expect(await screen.findByRole("option", { name: "Saturday Delivery" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "TEFAPOnFile" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Priority" })).toBeTruthy();
  });

  it("offers every valid user role as a smart value", async () => {
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Collection"));
    fireEvent.click(await screen.findByRole("option", { name: "Users" }));
    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "Role" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Value" }));

    expect(await screen.findByRole("option", { name: "Admin" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Manager" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Client Intake" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Driver" })).toBeNull();
  });

  it("Clear resets filters and results", async () => {
    render(<ClientQueryTool />);
    fireEvent.click(screen.getByRole("button", { name: /Add Filter/i }));
    fireEvent.click(screen.getByRole("button", { name: /Clear/i }));
    expect(screen.getAllByLabelText(/Remove filter/i)).toHaveLength(1);
    expect(
      screen.getByText(/Add one or more filters, then select Run Query/i)
    ).toBeTruthy();
  });

  it("shows an empty results state when the query returns no rows", async () => {
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: /ZIP Code/i }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "20002" } });

    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    await waitFor(() => expect(clientQueryService.runClientQuery).toHaveBeenCalled());
    expect(await screen.findByText(/No clients matched these filters/i)).toBeTruthy();
  });

  it("names the selected collection in the empty results message", async () => {
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Collection"));
    fireEvent.click(await screen.findByRole("option", { name: "Routes" }));
    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "Client Name" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "Nobody" } });
    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    expect(await screen.findByText(/No routes matched these filters/i)).toBeTruthy();
  });

  it("shows a friendly error state when the query service throws", async () => {
    jest
      .spyOn(clientQueryService, "runClientQuery")
      .mockRejectedValue(
        new Error(
          "This combination of filters requires an additional database index. Please contact an administrator."
        )
      );
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: /ZIP Code/i }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "20002" } });

    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    expect(await screen.findByText(/additional database index/i)).toBeTruthy();
  });

  it("renders each delivery result column once", async () => {
    jest.spyOn(clientQueryService, "runClientQuery").mockResolvedValue({
      rows: [
        {
          id: "delivery-1",
          uid: "delivery-1",
          clientName: "Test Client",
        } as unknown as ClientQueryResult["rows"][number],
      ],
    });
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Collection"));
    fireEvent.click(await screen.findByRole("option", { name: "Routes" }));
    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "Client Name" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "Test Client" } });
    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    expect(await screen.findByText(/Results \(1\)/i)).toBeTruthy();
    expect(screen.getAllByRole("columnheader", { name: /Tags/i })).toHaveLength(1);
    expect(screen.getAllByRole("columnheader", { name: /Zip Code/i })).toHaveLength(1);
    expect(screen.getAllByRole("columnheader", { name: /Ward/i })).toHaveLength(1);
  });

  it("reserves a header row and renders the mirrored scrollbar outside the table layout", async () => {
    jest.spyOn(clientQueryService, "runClientQuery").mockResolvedValue({
      rows: [
        {
          id: "client-1",
          uid: "client-1",
          clientName: "Test Client",
          alternativePhone: "2025550101",
          alternativePhoneType: "Landline",
        } as unknown as ClientQueryResult["rows"][number],
      ],
    });
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Collection"));
    fireEvent.click(await screen.findByRole("option", { name: "Clients" }));
    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: "First Name" }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "Test" } });
    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    expect(await screen.findByText(/Results \(1\)/i)).toBeTruthy();
    expect(screen.getByText("(202) 555-0101")).toBeTruthy();
    expect(screen.getByText("Landline")).toBeTruthy();
    const reservedScrollbarRow = screen.getByLabelText("Horizontal results scrollbar");
    const mirrorScrollbar = screen.getByTestId("horizontal-results-scrollbar");
    expect(reservedScrollbarRow.closest("thead")).not.toBeNull();
    expect(reservedScrollbarRow.closest("table")).not.toBeNull();
    expect(mirrorScrollbar.closest("table")).toBeNull();
  });

  it("does not let an older query overwrite a newly selected collection", async () => {
    let resolveQuery: (value: ClientQueryResult) => void = () => undefined;
    jest.spyOn(clientQueryService, "runClientQuery").mockReturnValue(
      new Promise<ClientQueryResult>((resolve) => {
        resolveQuery = resolve;
      })
    );
    render(<ClientQueryTool />);

    fireEvent.mouseDown(screen.getByLabelText("Field"));
    fireEvent.click(await screen.findByRole("option", { name: /ZIP Code/i }));
    fireEvent.mouseDown(screen.getByLabelText("Operator"));
    fireEvent.click(await screen.findByRole("option", { name: /equals \(==\)/i }));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "20002" } });
    fireEvent.click(screen.getByRole("button", { name: /Run Query/i }));

    fireEvent.mouseDown(screen.getByLabelText("Collection"));
    fireEvent.click(await screen.findByRole("option", { name: "Users" }));

    await act(async () => {
      resolveQuery({
        rows: [
          {
            id: "client-1",
            uid: "client-1",
            firstName: "Stale",
          } as unknown as ClientQueryResult["rows"][number],
        ],
      });
    });

    expect(screen.getByText(/Add one or more filters, then select Run Query/i)).toBeTruthy();
    expect(screen.queryByText(/Results \(1\)/i)).toBeNull();
  });
});
