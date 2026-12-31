import React from "react";
import { DateTime } from "luxon";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { MockedFunction } from "jest-mock";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import SummaryReport from "./SummaryReport";
import {
  loadAllReportClients,
  loadFirstDeliveriesByClientIds,
  loadInclusiveReportEvents,
} from "./reportDataLoader";
import { SUMMARY_SECTION_DESCRIPTIONS } from "./reportUtils";

const mockDownloadCsv = jest.fn();
const mockShowError = jest.fn();
const mockShowSuccess = jest.fn();
const mockShowWarning = jest.fn();

jest.mock("../../components/NotificationProvider", () => ({
  useNotifications: () => ({
    showError: mockShowError,
    showSuccess: mockShowSuccess,
    showWarning: mockShowWarning,
  }),
}));

jest.mock("../../utils/csvExport", () => ({
  downloadCsv: (...args: unknown[]) => mockDownloadCsv(...args),
}));

jest.mock("./reportDataLoader", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mockJest = require("@jest/globals").jest;

  return {
    loadAllReportClients: mockJest.fn(),
    loadFirstDeliveriesByClientIds: mockJest.fn(),
    loadInclusiveReportEvents: mockJest.fn(),
  };
});

const mockedLoadAllReportClients = loadAllReportClients as MockedFunction<
  typeof loadAllReportClients
>;
const mockedLoadFirstDeliveriesByClientIds =
  loadFirstDeliveriesByClientIds as MockedFunction<typeof loadFirstDeliveriesByClientIds>;
const mockedLoadInclusiveReportEvents = loadInclusiveReportEvents as MockedFunction<
  typeof loadInclusiveReportEvents
>;

describe("SummaryReport", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.setItem("ffaReportDateRangeStart", "2026-07-16");
    localStorage.setItem("ffaReportDateRangeEnd", "2026-08-12");

    mockedLoadInclusiveReportEvents.mockResolvedValue([]);
    mockedLoadAllReportClients.mockResolvedValue([
      {
        uid: "active-without-delivery",
        firstName: "Test",
        lastName: "Client",
        startDate: DateTime.fromISO("2026-06-01"),
        endDate: DateTime.fromISO("2026-08-12"),
        tags: ["HFA"],
      },
    ]);
  });

  it("counts an unserved client who was active at the selected report end date", async () => {
    render(<SummaryReport />);

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() => expect(mockedLoadAllReportClients).toHaveBeenCalledTimes(1));
    expect(mockedLoadFirstDeliveriesByClientIds).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole("button", { name: "Tags" }));
    const tagsRegion = await screen.findByRole("region", { name: "Tags" });
    expect(within(tagsRegion).getByText("HFA")).toBeTruthy();
    expect(within(tagsRegion).getByText("1")).toBeTruthy();
  });

  it("explains in both sections why the HFA and HFA tag numbers differ", async () => {
    render(<SummaryReport />);

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    fireEvent.click(await screen.findByRole("button", { name: "HFA (Healthy Food Access)" }));
    fireEvent.click(screen.getByRole("button", { name: "Tags" }));

    const hfaRegion = await screen.findByRole("region", { name: "HFA (Healthy Food Access)" });
    expect(within(hfaRegion).getByText("0")).toBeTruthy();
    expect(
      within(hfaRegion).getByText(/at least one delivery .* that was not marked missed/)
    ).toBeTruthy();

    const tagsRegion = await screen.findByRole("region", { name: "Tags" });
    expect(within(tagsRegion).getByText("1")).toBeTruthy();
    expect(
      within(tagsRegion).getByText(/active on the last day .* whether or not they had a delivery/)
    ).toBeTruthy();
  });

  it("includes the explanations in the CSV export", async () => {
    render(<SummaryReport />);

    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    await screen.findByRole("button", { name: "Tags" });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(mockDownloadCsv).toHaveBeenCalledTimes(1);
    const rows = mockDownloadCsv.mock.calls[0][0];
    ["HFA (Healthy Food Access)", "Tags"].forEach((section) => {
      const description = SUMMARY_SECTION_DESCRIPTIONS[section];
      expect(description).toBeTruthy();
      expect(rows).toContainEqual({ Section: section, Metric: description, Value: "" });
    });
    expect(rows).toContainEqual({ Section: "Basic Output", Metric: "", Value: "" });
  });
});
