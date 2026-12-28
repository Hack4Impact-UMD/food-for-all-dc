import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, jest } from "@jest/globals";
import { MemoryRouter, useRoutes } from "react-router-dom";
import { VirtuosoMockContext } from "react-virtuoso";
import { UserType } from "../../../types";
import type { TefapSubmission } from "../../../types/tefap-types";
import { routesConfig } from "../../../routesConfig";

jest.mock("../../../pages/Login/Login", () => () => "Login");
jest.mock("../../../pages/Login/forgot-password", () => () => null);
jest.mock("../../../pages/Login/auth-action", () => () => null);
jest.mock("../../../pages/Calendar/CalendarPage", () => () => null);
jest.mock("../../../components/Spreadsheet/Spreadsheet", () => () => null);
jest.mock("../../../components/UsersSpreadsheet/UsersSpreadsheet", () => () => null);
jest.mock("../../../pages/Profile/Profile", () => () => null);
jest.mock("../../../pages/Delivery/DeliverySpreadsheet", () => () => null);
jest.mock("../../../pages/Reports/SummaryReport", () => () => null);
jest.mock("../../../pages/Reports/ClientReport", () => () => null);
jest.mock("../../../pages/Reports/ReferralAgenciesReport", () => () => null);
jest.mock("../../../pages/ClientQueryTool/ClientQueryTool", () => () => null);
jest.mock("../../../pages/TefapForms/TefapFormsPage", () => () => "Templates");
jest.mock("../../../pages/TefapForms/TefapDriveSettings", () => () => "Drive settings");

let mockRole: UserType | null;
const mockList = jest.fn<Promise<TefapSubmission[]>, []>();
const mockStatuses = jest.fn<Promise<Record<string, string>>, []>();
const mockArchive = jest.fn<Promise<void>, [TefapSubmission, boolean]>();
const mockPreview = jest.fn();
const mockDownload = jest.fn();
const mockListForms = jest.fn<Promise<unknown[]>, []>();
const mockTemplate = jest.fn<Promise<Uint8Array>, []>();
const mockForm = {
  id: "a",
  status: "active",
  version: 1,
  storagePath: "test.pdf",
  fields: [{ key: "size", required: true, type: "text" }],
};
jest.mock("../../../auth/AuthProvider", () => ({ useAuth: () => ({ userRole: mockRole }) }));
jest.mock("../../../services/tefap-submission-service", () => ({
  listAllSubmissions: () => mockList(),
}));
jest.mock("../../../services/tefap-form-service", () => ({
  tefapFormService: {
    listForms: () => mockListForms(),
    getTemplateBytes: () => mockTemplate(),
  },
}));
jest.mock("../../../utils/tefapPdf", () => ({
  inspectPdf: async () => ({ acroFields: [{ name: "choice", type: "radio", options: ["2"] }] }),
}));
jest.mock("../../../services/tefap-archive-service", () => ({
  getArchiveStatuses: () => mockStatuses(),
  archiveSubmission: (s: TefapSubmission, approved: boolean) => mockArchive(s, approved),
}));
jest.mock("../../../pages/TefapForms/tefapExport", () => ({
  downloadCompletedForms: (...args: unknown[]) => mockDownload(...args),
  previewCompletedForm: (...args: unknown[]) => mockPreview(...args),
}));

const original: TefapSubmission = {
  id: "one",
  clientId: "123",
  clientName: "Sample Client",
  formName: "Older",
  formId: "a",
  formVersion: 1,
  values: [{ field: "size", value: "2" }],
  submittedAt: new Date("2026-01-02T02:00:00Z"),
  submittedBy: { uid: "user", email: "", name: "" },
};
const correction = {
  ...original,
  id: "two",
  supersedesId: "one",
  submittedAt: new Date("2026-01-02T18:00:00Z"),
};
const TestRoutes = () => useRoutes(routesConfig);
const open = (role: UserType | null, path = "/tefap/download") => {
  mockRole = role;
  render(
    <MemoryRouter initialEntries={[path]}>
      <VirtuosoMockContext.Provider value={{ viewportHeight: 400, itemHeight: 52 }}>
        <TestRoutes />
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockList.mockResolvedValue([original, correction]);
  mockListForms.mockResolvedValue([mockForm]);
  mockTemplate.mockResolvedValue(new Uint8Array());
  mockStatuses.mockResolvedValue({});
  mockDownload.mockReturnValue(
    Promise.resolve({ requested: 2, exported: 2, failures: [], warnings: [], retryParts: [] })
  );
});

it.each([null, UserType.Driver])("denies downloads to %s before loading records", (role) => {
  open(role);
  expect(screen.getByText("Login")).toBeTruthy();
  expect(mockList).not.toHaveBeenCalled();
});

it("keeps template management admin-only", () => {
  open(UserType.Manager, "/tefap");
  expect(screen.getByText("Login")).toBeTruthy();
});

it("keeps Drive setup and archive operations off the downloads page even for admins", async () => {
  open(UserType.Admin);
  fireEvent.click(await screen.findByLabelText("Select all matching submissions"));
  expect(mockStatuses).not.toHaveBeenCalled();
  expect(screen.queryByText("Drive settings")).toBeNull();
  expect(screen.queryByText(/Review selected/)).toBeNull();
  expect(mockArchive).not.toHaveBeenCalled();
});

it("restricts archive management to admins", () => {
  open(UserType.Manager, "/tefap/archive");
  expect(screen.getByText("Login")).toBeTruthy();
  expect(mockStatuses).not.toHaveBeenCalled();
});

it("keeps signed versions downloadable until the last mapping for their PDF is archived", async () => {
  const v1 = { ...mockForm, status: "archived" };
  const v2 = { ...mockForm, id: "b", version: 2, status: "active" };
  mockList.mockResolvedValue([original]);
  mockListForms.mockResolvedValueOnce([v1, v2]);
  open(UserType.Manager);
  expect(await screen.findByRole("option", { name: "Older v1" })).toBeTruthy();
  fireEvent.click(screen.getByText("Download All"));
  await waitFor(() =>
    expect(mockDownload).toHaveBeenCalledWith([original], [v1, v2], expect.any(Function))
  );
  mockListForms.mockResolvedValueOnce([v1, { ...v2, status: "archived" }]);
  fireEvent.click(screen.getByText("Refresh"));
  await waitFor(() => expect(screen.queryByRole("option", { name: "Older v1" })).toBeNull());
  expect(screen.queryByText("Sample Client")).toBeNull();
});

it("keeps retired submissions available for admin archive review", async () => {
  mockListForms.mockResolvedValueOnce([{ ...mockForm, status: "archived" }]);
  open(UserType.Admin, "/tefap/archive");
  expect(await screen.findByRole("link", { name: "Sample Client" })).toBeTruthy();
});

it("hides archived templates from client rows, filters and downloads until restored", async () => {
  const retired = { ...original, formId: "old", formName: "Retired FY26" };
  const template = { ...mockForm, id: "old", storagePath: "retired.pdf", status: "archived" };
  mockList.mockResolvedValue([
    retired,
    correction,
    { ...retired, id: "three", clientId: "456", clientName: "Archived Only" },
  ]);
  mockListForms.mockResolvedValueOnce([mockForm, template]);
  open(UserType.Admin);
  fireEvent.click(await screen.findByLabelText("Select all matching submissions"));
  expect(screen.getByText("1 selected")).toBeTruthy();
  expect(screen.queryByText("Archived Only")).toBeNull();
  expect(screen.queryAllByText(/Retired FY26/)).toHaveLength(0);
  fireEvent.click(screen.getByText("Download All"));
  await waitFor(() =>
    expect(mockDownload).toHaveBeenCalledWith([correction], expect.any(Array), expect.any(Function))
  );
  mockListForms.mockResolvedValueOnce([mockForm, { ...template, status: "active" }]);
  fireEvent.click(screen.getByText("Refresh"));
  expect(await screen.findByText("Archived Only")).toBeTruthy();
  expect(screen.getByRole("option", { name: "Retired FY26 v1" })).toBeTruthy();
});

it("links each client to their own profile without linking incomplete records to a new profile", async () => {
  mockList.mockResolvedValueOnce([
    original,
    { ...original, id: "other", clientId: "ID-456" },
    { ...original, id: "missing", clientId: "" },
  ]);
  open(UserType.Manager);
  const links = await screen.findAllByRole("link", { name: "Sample Client" });
  expect(screen.queryByText("ID-456")).toBeNull();
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/profile/123",
    "/profile/ID-456",
  ]);
});

it("sorts the visible columns without splitting clients or changing selected forms", async () => {
  mockList.mockResolvedValueOnce([
    original,
    { ...correction, formName: "Alpha" },
    { ...original, id: "three", clientId: "456", clientName: "Alex Zane", formName: "Beta" },
  ]);
  mockStatuses.mockResolvedValueOnce({ one: "archived", two: "failed" });
  open(UserType.Admin, "/tefap/archive");
  await screen.findByText("archived");
  const order = () => screen.getAllByRole("link").map((link) => link.textContent);
  const sort = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const forms = () => screen.getAllByTitle("Open PDF in a new tab").map((link) => link.textContent);
  expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  expect(forms()).toEqual(["Alpha v1", "Older v1", "Beta v1"]);
  fireEvent.click(screen.getByLabelText(/Select Alex /));
  sort("Client");
  expect(order()).toEqual(["Alex Zane", "Sample Client"]);
  sort("Client");
  expect(order()).toEqual(["Sample Client", "Alex Zane"]);
  sort("Submitted");
  expect(forms()).toEqual(["Older v1", "Alpha v1", "Beta v1"]);
  sort("Form");
  expect(forms()).toEqual(["Alpha v1", "Older v1", "Beta v1"]);
  sort("Form");
  expect(forms()).toEqual(["Older v1", "Alpha v1", "Beta v1"]);
  sort("Archive");
  sort("Archive");
  expect(forms()).toEqual(["Beta v1", "Alpha v1", "Older v1"]);
  sort("Sort by selection");
  expect(order()).toEqual(["Sample Client", "Alex Zane"]);
  sort("Sort by selection");
  expect(order()).toEqual(["Alex Zane", "Sample Client"]);
  expect(screen.getByLabelText(/Select Alex /)).toHaveProperty("checked", true);
  expect(screen.getByText("1 selected")).toBeTruthy();
});

it("defaults to surname order using saved compound names and ignoring legacy family notes", async () => {
  mockList.mockResolvedValueOnce([
    original,
    { ...original, id: "b", clientId: "b", clientName: "Zoe Brown (fam)" },
    { ...original, id: "a", clientId: "a", clientName: "Zoe Al Smith", clientLastName: "Al Smith" },
  ]);
  open(UserType.Manager);
  const links = await screen.findAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual([
    "Zoe Al Smith",
    "Zoe Brown (fam)",
    "Sample Client",
  ]);
});

it.each([
  ["/tefap/download", 5],
  ["/tefap/archive", 6],
] as const)("exposes each grouped form as an accessible row on %s", async (path, columns) => {
  open(UserType.Admin, path);
  const table = await screen.findByRole("table", { name: "TEFAP forms for Sample Client" });
  const rows = within(table).getAllByRole("row");
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(within(row).getAllByRole("cell")).toHaveLength(columns);
    expect(within(row).getByRole("checkbox")).toBeTruthy();
    expect(within(row).getByRole("button", { name: /^Download ZIP/ })).toBeTruthy();
  }
});

it("previews the newest correction separately from ZIP download even without Drive", async () => {
  open(UserType.ClientIntake);
  const links = await screen.findAllByRole("button", { name: "Older v1" });
  expect(links).toHaveLength(2);
  const client = screen.getByRole("link", { name: "Sample Client" });
  const row = client.closest("tr");
  expect(row).not.toBeNull();
  expect(links[0].closest("tr")).toBe(row);
  expect(links[1].closest("tr")).toBe(row);
  expect(row?.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  expect(row?.querySelectorAll('button[aria-label^="Download ZIP for"]')).toHaveLength(2);
  expect(row?.querySelector("table")).toBeNull();
  expect(screen.queryByText("Drive settings")).toBeNull();
  expect(screen.queryByText(/Review selected/)).toBeNull();
  fireEvent.click(links[0]);
  await waitFor(() => expect(mockPreview).toHaveBeenCalledWith(correction, mockForm));
  expect(mockDownload).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByLabelText(/^Download ZIP for/)[1]);
  await waitFor(() =>
    expect(mockDownload).toHaveBeenCalledWith([original], [mockForm], expect.any(Function))
  );
  expect(mockArchive).not.toHaveBeenCalled();
});

it("selects offscreen forms, clears hidden selections and limits Download All to matching DC dates", async () => {
  const others = Array.from({ length: 100 }, (_, i) => ({
    ...original,
    id: `other${i}`,
    clientId: `other-client-${i}`,
    clientName: `Other Client ${i}`,
  }));
  mockList.mockResolvedValueOnce([original, correction, ...others]);
  open(UserType.Manager);
  fireEvent.click(await screen.findByLabelText("Select all matching submissions"));
  expect(screen.queryByLabelText("Go to next page")).toBeNull();
  expect(screen.getAllByLabelText(/^Download ZIP for/).length).toBeLessThan(102);
  expect(screen.getByText("102 selected")).toBeTruthy();
  const scroller = screen.getByTestId("virtuoso-scroller");
  Object.defineProperties(scroller, {
    scrollHeight: { value: 101 * 52 },
    offsetHeight: { value: 400 },
  });
  fireEvent.scroll(scroller, { target: { scrollTop: 101 * 52 - 400 } });
  const last = await screen.findByLabelText(/Select Other Client 99 /);
  expect(last).toHaveProperty("checked", true);
  fireEvent.click(screen.getByText("Download Selected"));
  await waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
  expect(mockDownload.mock.calls[0][0]).toHaveLength(102);
  fireEvent.change(screen.getByLabelText("Client Name"), { target: { value: "sample" } });
  expect(await screen.findByRole("link", { name: "Sample Client" })).toBeTruthy();
  expect(screen.getByText("0 selected")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Through"), { target: { value: "2026-01-01" } });
  fireEvent.click(screen.getByText("Download All"));
  await waitFor(() =>
    expect(mockDownload).toHaveBeenLastCalledWith([original], [mockForm], expect.any(Function))
  );
});

it("does not match a client ID in the name filter", async () => {
  open(UserType.Manager);
  await screen.findByText("Download All");
  fireEvent.change(screen.getByLabelText("Client Name"), { target: { value: "123" } });
  expect(await screen.findByText("No matching submissions.")).toBeTruthy();
});

it("identifies unreadable templates without blocking other forms or hiding an outdated PDF", async () => {
  mockListForms.mockResolvedValueOnce([
    {
      ...mockForm,
      name: "Unreadable",
      fields: [{ key: "size", type: "checkbox", placement: { kind: "acroform" } }],
    },
    { ...mockForm, id: "b" },
  ]);
  mockTemplate.mockRejectedValueOnce(new Error("offline"));
  mockList.mockResolvedValueOnce([
    { ...original, formName: "Unreadable" },
    { ...correction, formId: "b" },
  ]);
  mockStatuses.mockResolvedValueOnce({ two: "outdated" });
  open(UserType.Admin, "/tefap/archive");
  await screen.findByText("Outdated PDF");
  fireEvent.click(screen.getByLabelText("Select all matching submissions"));
  fireEvent.click(screen.getByText("Review selected for archive"));
  expect(await screen.findByText("Unavailable template: 1")).toBeTruthy();
  expect(screen.getByText(/Unreadable.*offline/)).toBeTruthy();
  expect(screen.getByText("Approve and archive 1")).toBeTruthy();
});

it("recognizes a saved radio option on a legacy checkbox during admin review", async () => {
  mockListForms.mockResolvedValueOnce([
    {
      ...mockForm,
      fields: [
        {
          key: "size",
          required: true,
          type: "checkbox",
          placement: { kind: "acroform", pdfFieldName: "choice" },
        },
      ],
    },
  ]);
  open(UserType.Admin, "/tefap/archive");
  fireEvent.click(await screen.findByLabelText("Select all matching submissions"));
  fireEvent.click(screen.getByText("Review selected for archive"));
  expect(await screen.findByText("Approve and archive 2")).toBeTruthy();
});

it("archives only approved eligible records and reports failures and skips", async () => {
  mockList.mockResolvedValueOnce([
    original,
    correction,
    { ...original, id: "done" },
    { ...original, id: "missing", formId: "b" },
    { ...original, id: "wrong", formVersion: 2 },
    { ...original, id: "empty", values: [] },
  ]);
  mockStatuses.mockResolvedValueOnce({ done: "archived", two: "failed" });
  mockArchive.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
  open(UserType.Admin, "/tefap/archive");
  fireEvent.click(await screen.findByLabelText("Select all matching submissions"));
  expect(screen.getByText("Drive settings")).toBeTruthy();
  fireEvent.click(screen.getByText("Review selected for archive"));
  expect(await screen.findByText(/Unavailable template: 1/)).toBeTruthy();
  expect(screen.getByText(/Version mismatch: 1/)).toBeTruthy();
  expect(screen.getByText(/Possibly incomplete: 1/)).toBeTruthy();
  expect(screen.getByText(/Already archived: 1/)).toBeTruthy();
  expect(mockArchive).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Approve and archive 2"));
  expect(await screen.findByText(/1 archived, 4 skipped, 1 failed/)).toBeTruthy();
  expect(mockArchive.mock.calls).toEqual([
    [correction, true],
    [original, true],
  ]);
});

it("shows failure details and updates the original totals after retrying failed forms", async () => {
  const retry = jest.fn(async () => ({
    requested: 2,
    exported: 2,
    failures: [],
    warnings: ["Retried with a PDF warning"],
    retryParts: [],
  }));
  mockDownload.mockReturnValueOnce(
    Promise.resolve({
      requested: 2,
      exported: 1,
      failures: ["Form.pdf: Missing template"],
      warnings: [],
      retryParts: [],
      retryFailed: retry,
    })
  );
  open(UserType.Admin);
  fireEvent.click(await screen.findByText("Download All"));
  expect(await screen.findByText(/Requested: 2.*Exported: 1.*Failed: 1/)).toBeTruthy();
  fireEvent.click(screen.getByText("View failed forms"));
  expect(screen.getByText("Form.pdf: Missing template")).toBeTruthy();
  fireEvent.click(screen.getByText("Retry failed forms"));
  await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("Retried with a PDF warning")).toBeTruthy();
  expect(screen.getByText(/Requested: 2.*Exported: 2.*Failed: 0/)).toBeTruthy();
  expect(screen.queryByText("Retry failed forms")).toBeNull();
  expect(mockDownload).toHaveBeenCalledTimes(1);
  expect(mockArchive).not.toHaveBeenCalled();
});
