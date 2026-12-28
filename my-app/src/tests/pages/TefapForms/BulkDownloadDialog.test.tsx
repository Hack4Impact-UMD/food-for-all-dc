import React from "react";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import BulkDownloadDialog from "../../../pages/TefapForms/BulkDownloadDialog";
import type { CompletedDownload } from "../../../pages/TefapForms/tefapExport";

const mockList = jest.fn<Promise<unknown[]>, unknown[]>();
const mockDownload = jest.fn<Promise<CompletedDownload>, unknown[]>();
const mockError = jest.fn();
const mockSuccess = jest.fn();

jest.mock("../../../services/tefap-submission-service", () => ({
  tefapSubmissionService: { listSubmissions: (filters: unknown) => mockList(filters) },
}));
jest.mock("../../../pages/TefapForms/tefapExport", () => ({
  ZIP_DOCUMENT_LIMIT: 300,
  downloadCompletedForms: (...args: unknown[]) => mockDownload(...args),
}));
jest.mock("../../../components/NotificationProvider", () => ({
  useNotifications: () => ({ showError: mockError, showSuccess: mockSuccess }),
}));

describe("BulkDownloadDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("allows large ZIP exports, keeps warnings visible and retries an individual part", async () => {
    const records = Array.from({ length: 301 }, (_, index) => ({ id: String(index) }));
    mockList.mockResolvedValue(records);
    const retry = jest.fn(async () => ({
      requested: 301,
      exported: 301,
      failures: [],
      warnings: ["PDF warning"],
      retryParts: [],
    }));
    mockDownload.mockResolvedValue({
      requested: 301,
      exported: 300,
      failures: ["test.pdf: offline"],
      warnings: ["Missing template"],
      retryParts: [{ label: "Ward 1", retry }],
    });
    const close = jest.fn();
    render(<BulkDownloadDialog open forms={[]} onClose={close} />);
    await screen.findByText(/301 completed/);
    expect(screen.queryByText(/merged/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await screen.findByText("Missing template");
    expect(mockDownload).toHaveBeenCalledWith(records, [], expect.any(Function));
    expect(mockSuccess).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry Ward 1" }));
    expect(await screen.findByText(/Requested: 301.*Exported: 301.*Failed: 0/)).toBeTruthy();
    expect(screen.getByText("PDF warning")).toBeTruthy();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(mockDownload).toHaveBeenCalledTimes(1);
  }, 20000);

  it("does not offer stale submissions after a filter lookup fails", async () => {
    mockList.mockResolvedValueOnce([{ id: "first" }]).mockRejectedValueOnce(new Error("offline"));
    render(<BulkDownloadDialog open forms={[]} onClose={jest.fn()} />);
    await screen.findByText(/1 completed/);
    fireEvent.click(screen.getByLabelText(/most recent form/));
    await waitFor(() => expect(mockError).toHaveBeenCalledWith("offline"));
    expect((screen.getByRole("button", { name: "Download" }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ latestPerClient: false }));
  });
});
