import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { TefapForm, TefapSubmission } from "../../../types/tefap-types";

// Saving a TEFAP form is two writes: the current submission, then the
// client's certification date. When the second fails, the dialog keeps the
// submission id so a retry does not record the certification twice. These tests
// cover the consequence of holding that id: the answers behind it can no longer
// change, so the dialog must stop offering to edit them.

const mockCreateSubmission = jest.fn<Promise<TefapSubmission>, unknown[]>();
const mockArchive = jest.fn<Promise<void>, unknown[]>();
const mockZip = jest.fn<Promise<void>, unknown[]>();
const mockHistory = jest.fn<Promise<TefapSubmission[]>, unknown[]>();
const mockFill = jest.fn<Promise<{ bytes: Uint8Array; warnings: string[] }>, unknown[]>();
const mockUpdateClient = jest.fn<Promise<void>, unknown[]>();
const mockDefaultExpiry = jest.fn<string, unknown[]>();
const mockListForms = jest.fn<TefapForm[], unknown[]>();
const mockShowError = jest.fn();
const mockShowSuccess = jest.fn();
const mockShowWarning = jest.fn();

const mockForm: TefapForm = {
  id: "form-1",
  name: "TEFAP 2026",
  version: 1,
  status: "active",
  storagePath: "tefap-forms/form-1/form.pdf",
  fileName: "form.pdf",
  fileSize: 1024,
  pageCount: 1,
  fields: [
    {
      key: "f1",
      label: "Household size",
      type: "text",
      required: true,
      placement: { kind: "acroform", pdfFieldName: "household" },
      prefill: { source: "none" },
      order: 0,
    },
    {
      key: "f2",
      label: "Distribution site",
      type: "text",
      required: false,
      placement: { kind: "acroform", pdfFieldName: "site" },
      prefill: { source: "static", staticValue: "Food For All DC" },
      readOnly: true,
      order: 1,
    },
    {
      key: "f3",
      label: "Internal code",
      type: "text",
      required: false,
      placement: { kind: "acroform", pdfFieldName: "code" },
      prefill: { source: "static", staticValue: "TEFAP" },
      hidden: true,
      order: 2,
    },
    {
      key: "f4",
      label: "Household receives TANF",
      type: "radio",
      options: ["Yes", "No"],
      required: false,
      placement: { kind: "acroform", pdfFieldName: "tanf" },
      prefill: { source: "none" },
      order: 3,
    },
  ],
  createdAt: new Date("2026-01-01T00:00:00Z"),
  createdBy: { uid: "u1", name: "Admin", email: "admin@example.test" },
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  updatedBy: { uid: "u1", name: "Admin", email: "admin@example.test" },
};

const saved: TefapSubmission = {
  id: "sub-1",
  clientId: "c1",
  clientName: "Original Name",
  ward: "3",
  formId: mockForm.id,
  formName: mockForm.name,
  formVersion: mockForm.version,
  submittedAt: new Date("2026-05-01T12:00:00Z"),
  submittedBy: mockForm.createdBy,
  values: [{ field: "f1", value: "4" }],
};

jest.mock("../../../services/tefap-archive-service", () => ({
  archiveSubmission: (...args: unknown[]) => mockArchive(...args),
}));

jest.mock("../../../pages/TefapForms/tefapExport", () => ({
  submissionFileName: (submission: TefapSubmission) => `${submission.clientName}.pdf`,
  zipCompletedPdf: (...args: unknown[]) => mockZip(...args),
}));

jest.mock("../../../auth/AuthProvider", () => ({
  useAuth: () => ({ user: { uid: "u1", email: "admin@example.test" }, name: "Admin" }),
}));

jest.mock("../../../components/NotificationProvider", () => ({
  useNotifications: () => ({
    showError: mockShowError,
    showSuccess: mockShowSuccess,
    showWarning: mockShowWarning,
  }),
}));

jest.mock("../../../services/client-service", () => ({
  clientService: { updateClient: (...args: unknown[]) => mockUpdateClient(...args) },
}));

jest.mock("../../../utils/tefapPdf", () => ({
  fillPdf: (...args: unknown[]) => mockFill(...args),
  inspectPdf: async () => ({
    pageCount: 1,
    pageSizes: [{ page: 1, width: 612, height: 792 }],
    acroFields: [],
    diagnostics: [],
  }),
}));

jest.mock("../../../pages/Profile/components/TefapPdfForm", () => ({
  __esModule: true,
  default: ({ fields, values, onChange }: any) => (
    <div>
      {fields
        .filter((field: any) => !field.hidden)
        .map((field: any) =>
          field.type === "radio" ? (
            <div key={field.key}>
              {(field.options ?? []).map((option: string) => (
                <label key={option}>
                  <input
                    type="radio"
                    name={field.key}
                    aria-label={option}
                    checked={values.get(field.key) === option}
                    onChange={() => onChange(field.key, option)}
                  />
                  {option}
                </label>
              ))}
            </div>
          ) : (
            <label key={field.key}>
              {field.label}
              <input
                aria-label={field.label}
                disabled={field.readOnly}
                value={String(values.get(field.key) ?? "")}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
            </label>
          )
        )}
    </div>
  ),
}));

jest.mock("../../../services/tefap-form-service", () => ({
  tefapFormService: {
    listForms: async () => mockListForms(),
    getForm: async () => mockForm,
    getTemplateBytes: async () => new Uint8Array([0]),
  },
}));

jest.mock("../../../services/tefap-submission-service", () => ({
  defaultCertExpiry: () => mockDefaultExpiry(),
  tefapSubmissionService: {
    listForClient: () => mockHistory(),
    createSubmission: (...args: unknown[]) => mockCreateSubmission(...args),
  },
}));

import TefapFillDialog from "../../../pages/Profile/components/TefapFillDialog";

const client = { firstName: "Ada", lastName: "Lovelace", ward: "3" } as never;

const onSubmitted = jest.fn();
const onClose = jest.fn();

const renderDialog = () =>
  render(
    <TefapFillDialog
      open
      clientId="c1"
      client={client}
      onClose={onClose}
      onSubmitted={onSubmitted}
    />
  );

/** Drives the dialog to the review step with `answer` in its one text field. */
const reachReviewStep = async (answer: string) => {
  fireEvent.click(await screen.findByText("TEFAP 2026"));

  fireEvent.change(await screen.findByLabelText(/Household size/, {}, { timeout: 3000 }), {
    target: { value: answer },
  });

  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  await screen.findByRole("button", { name: "Save" });
};

/** Saves once with the profile write rejecting, leaving the submission stranded. */
const saveWithFailingProfileWrite = async () => {
  mockUpdateClient.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mockShowError).toHaveBeenCalled());
};

describe("TefapFillDialog partial save", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    URL.createObjectURL = jest.fn(() => "blob:preview");
    URL.revokeObjectURL = jest.fn();
    mockDefaultExpiry.mockReturnValue("2099-09-30");
    mockListForms.mockReturnValue([mockForm]);
    mockCreateSubmission.mockResolvedValue(saved);
    mockFill.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), warnings: [] });
    mockArchive.mockResolvedValue(undefined);
    mockHistory.mockResolvedValue([]);
    mockZip.mockResolvedValue(undefined);
    mockUpdateClient.mockResolvedValue(undefined);
  });

  it("shows editable and read-only fields to staff but omits hidden fields", async () => {
    renderDialog();
    fireEvent.click(await screen.findByText("TEFAP 2026"));

    expect(
      ((await screen.findByLabelText(/Household size/, {}, { timeout: 3000 })) as HTMLInputElement)
        .disabled
    ).toBe(false);
    expect((screen.getByLabelText("Distribution site") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByDisplayValue("Food For All DC")).toBeTruthy();
    expect(screen.queryByLabelText("Internal code")).toBeNull();
  });

  it("allows only one option in a PDF radio field", async () => {
    renderDialog();
    fireEvent.click(await screen.findByText("TEFAP 2026"));

    const yes = (await screen.findByLabelText("Yes", {}, { timeout: 3000 })) as HTMLInputElement;
    const no = screen.getByLabelText("No") as HTMLInputElement;

    fireEvent.click(yes);
    expect(yes.checked).toBe(true);
    expect(no.checked).toBe(false);

    fireEvent.click(no);
    expect(yes.checked).toBe(false);
    expect(no.checked).toBe(true);
  });

  it("locks the answers once the submission is recorded and the profile write fails", async () => {
    renderDialog();
    await reachReviewStep("4");
    await saveWithFailingProfileWrite();

    // The submission is committed, so there is no route back to the answers.
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.getByText(/answers can no longer be changed/i)).toBeTruthy();
    expect((screen.getByLabelText(/Certification valid until/) as HTMLInputElement).disabled).toBe(
      true
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    // Nothing was reported as saved.
    expect(mockShowSuccess).not.toHaveBeenCalled();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(mockArchive).not.toHaveBeenCalled();
    expect(mockZip).not.toHaveBeenCalled();
  });

  it("retries only the profile write and never records the submission twice", async () => {
    renderDialog();
    await reachReviewStep("4");
    await saveWithFailingProfileWrite();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mockShowSuccess).toHaveBeenCalledWith("TEFAP form saved."));

    expect(mockCreateSubmission).toHaveBeenCalledTimes(1);
    expect(mockArchive).toHaveBeenCalledWith(saved);
    expect(mockZip).toHaveBeenCalledTimes(1);
    expect(mockUpdateClient).toHaveBeenCalledTimes(2);
    expect(mockUpdateClient).toHaveBeenLastCalledWith("c1", {
      tefapCert: true,
      tefapCertDate: "2099-09-30",
      tefapSubmissionId: saved.id,
    });
  });

  it("can close after saving without closing a reopened dialog when the archive finishes", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mockArchive.mockReturnValueOnce(pending);
    renderDialog();
    await reachReviewStep("4");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    finish();
    await pending;
    await screen.findByText("TEFAP 2026");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["archiving", mockArchive],
    ["still saving", mockUpdateClient],
  ])("warns about an archive failure after browser Back while %s", async (_stage, pending) => {
    let settle!: () => void;
    const paused = new Promise<void>((resolve) => {
      settle = resolve;
    });
    if (pending === mockUpdateClient) mockUpdateClient.mockReturnValueOnce(paused);
    mockArchive.mockImplementationOnce(async () => {
      if (pending === mockArchive) await paused;
      throw new Error("Drive is unavailable.");
    });
    // The app runs in StrictMode, which also runs each effect's cleanup on mount.
    const { unmount } = render(
      <React.StrictMode>
        <TefapFillDialog
          open
          clientId="c1"
          client={client}
          onClose={onClose}
          onSubmitted={onSubmitted}
        />
      </React.StrictMode>
    );
    await reachReviewStep("4");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(pending).toHaveBeenCalled());
    unmount();
    settle();
    await waitFor(() =>
      expect(mockShowWarning).toHaveBeenCalledWith(
        "TEFAP form saved, but archiving to Drive failed. Drive is unavailable.",
        10000
      )
    );
  });

  it("tells staff who left mid-save to complete the form again when the profile write fails", async () => {
    let fail!: (error: Error) => void;
    mockUpdateClient.mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      })
    );
    const { unmount } = renderDialog();
    await reachReviewStep("4");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdateClient).toHaveBeenCalled());
    unmount();
    fail(new Error("offline"));
    await waitFor(() =>
      expect(mockShowError).toHaveBeenCalledWith(
        expect.stringMatching(/offline\. Open the client's profile and complete the form again\.$/),
        10000
      )
    );
  });

  it("warns that a template has expired and does not offer its date as the default", async () => {
    mockDefaultExpiry.mockReturnValue("2020-09-30");
    mockListForms.mockReturnValue([{ ...mockForm, effectiveTo: "2020-09-30" }]);
    renderDialog();
    fireEvent.click(await screen.findByText("TEFAP 2026"));
    await screen.findByText(/This template expired 09\/30\/2020.*an admin must first update/);
    fireEvent.change(await screen.findByLabelText(/Household size/, {}, { timeout: 3000 }), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    await screen.findByRole("button", { name: "Save" });
    expect(screen.getByText(/This template expired/)).toBeTruthy();

    expect(screen.getByLabelText(/Certification valid until/)).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  });

  it("requires an expiry before saving and explains permanent archive failures", async () => {
    mockArchive.mockRejectedValueOnce(
      Object.assign(new Error("Admin review required."), {
        code: "functions/failed-precondition",
      })
    );
    renderDialog();
    await reachReviewStep("4");
    const expiry = screen.getByLabelText(/Certification valid until/);
    fireEvent.change(expiry, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.change(expiry, { target: { value: "2027-09-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Admin review required/);
    expect(screen.queryByRole("button", { name: "Retry archive" })).toBeNull();
  });

  it("keeps the ZIP available after Drive failure and retries only the archive", async () => {
    mockArchive.mockRejectedValueOnce(new Error("offline"));
    renderDialog();
    await reachReviewStep("4");
    expect(mockZip).not.toHaveBeenCalled();
    expect(mockArchive).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/archiving to Drive failed/i);
    expect(mockCreateSubmission.mock.calls[0][0]).toMatchObject({ ward: "3" });
    expect(mockZip).toHaveBeenCalledWith("Original Name.pdf", new Uint8Array([1, 2, 3]));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download ZIP" }));
    expect(mockZip).toHaveBeenCalledTimes(2);
    expect(mockArchive).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry archive" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockArchive.mock.calls).toEqual([[saved], [saved]]);
    expect(mockZip).toHaveBeenCalledTimes(2);
    expect(mockCreateSubmission).toHaveBeenCalledTimes(1);
    expect(mockUpdateClient).toHaveBeenCalledTimes(1);
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });

  it("zips historical answers without using current profile data or archiving again", async () => {
    mockHistory.mockResolvedValueOnce([saved]);
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Download ZIP" }));
    await waitFor(() =>
      expect(mockZip).toHaveBeenCalledWith("Original Name.pdf", new Uint8Array([1, 2, 3]))
    );
    expect(mockFill).toHaveBeenCalledWith(new Uint8Array([0]), mockForm.fields, saved.values);
    expect(mockArchive).not.toHaveBeenCalled();
    expect(mockCreateSubmission).not.toHaveBeenCalled();
  });

  it("does not substitute a different template version for a historical download", async () => {
    mockHistory.mockResolvedValueOnce([{ ...saved, formVersion: 2 }]);
    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Download ZIP" }));
    await waitFor(() =>
      expect(mockShowError).toHaveBeenCalledWith(expect.stringMatching(/saved version/))
    );
    expect(mockZip).not.toHaveBeenCalled();
    expect(mockArchive).not.toHaveBeenCalled();
  });

  it("reports the certification date that was actually recorded", async () => {
    renderDialog();
    await reachReviewStep("4");
    await saveWithFailingProfileWrite();

    const recorded = mockCreateSubmission.mock.calls[0][0] as {
      values: { field: string; value: string | boolean }[];
      certExpiresOn: string;
    };
    expect(recorded.values).toEqual([
      { field: "f1", value: "4" },
      { field: "f2", value: "Food For All DC" },
      { field: "f3", value: "TEFAP" },
      { field: "f4", value: "" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(recorded.certExpiresOn));
  });
});
