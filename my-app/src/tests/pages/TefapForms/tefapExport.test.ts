import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import {
  ZIP_DOCUMENT_LIMIT,
  buildExport,
  downloadCompletedForms,
  planDownloadParts,
  previewCompletedForm,
  submissionFileName,
  uniqueFileNames,
  zipCompletedPdf,
} from "../../../pages/TefapForms/tefapExport";
import * as pdf from "../../../utils/tefapPdf";
import type { TefapForm, TefapSubmission } from "../../../types/tefap-types";

const mockSave = jest.fn<void, [Blob, string]>();
const mockLoad = jest.fn<Promise<Uint8Array>, [TefapForm]>();
jest.mock("file-saver", () => ({ saveAs: (blob: Blob, name: string) => mockSave(blob, name) }));
jest.mock("../../../services/tefap-form-service", () => ({
  tefapFormService: { getTemplateBytes: (form: TefapForm) => mockLoad(form) },
}));

const actor = { uid: "u1", name: "Casey", email: "casey@example.org" };

// jsdom's Blob has no arrayBuffer(), so read it the way a browser of that era would.
const blobBytes = (blob: Blob): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const template = async (pageCount = 1): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) doc.addPage([612, 792]);
  return doc.save();
};

const form = (over: Partial<TefapForm> = {}): TefapForm =>
  ({
    id: "f1",
    name: "FY26",
    version: 1,
    status: "active",
    storagePath: "tefap-forms/f1/form.pdf",
    fileName: "form.pdf",
    fileSize: 100,
    pageCount: 1,
    fields: [],
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    createdBy: actor,
    updatedBy: actor,
    ...over,
  }) as TefapForm;

const submission = (over: Partial<TefapSubmission> = {}): TefapSubmission =>
  ({
    id: "s1",
    clientId: "c1",
    clientName: "Jane Doe",
    formId: "f1",
    formName: "FY26",
    formVersion: 1,
    values: [],
    submittedAt: new Date("2026-03-04T12:00:00Z"),
    submittedBy: actor,
    certExpiresOn: "2027-03-04",
    ...over,
  }) as TefapSubmission;

const rowsOf = (count: number, formOverride?: TefapForm) =>
  Array.from({ length: count }, (_, index) => ({
    submission: submission({
      id: `s${index}`,
      clientId: `c${index}`,
      clientName: `Client ${index}`,
    }),
    form: formOverride ?? form(),
  }));

describe("submissionFileName", () => {
  // sanitizeFilename collapses whitespace but keeps spaces, matching how the
  // rest of the app names exports.
  it("names a file after the client, form, and date", () => {
    expect(submissionFileName(submission())).toBe("Jane Doe_FY26_2026-03-04.pdf");
  });

  it("strips characters that are illegal in a filename", () => {
    expect(submissionFileName(submission({ clientName: "A/B:C" }))).not.toMatch(/[/:]/);
  });

  it("falls back to the client id when no name was recorded", () => {
    expect(submissionFileName(submission({ clientName: "" }))).toContain("c1");
  });
});

describe("uniqueFileNames", () => {
  // A ZIP silently drops entries whose names collide, and two clients can share
  // a name.
  it("suffixes repeats before the extension", () => {
    expect(uniqueFileNames(["a.pdf", "a.pdf", "a.pdf"])).toEqual(["a.pdf", "a_2.pdf", "a_3.pdf"]);
  });

  it("leaves distinct names alone", () => {
    expect(uniqueFileNames(["a.pdf", "b.pdf"])).toEqual(["a.pdf", "b.pdf"]);
  });

  // The suffix a repeat generates can itself be a name the list already holds,
  // which would put back the collision this exists to remove - and jszip drops
  // the loser silently.
  it("skips past a suffix that is already taken", () => {
    expect(uniqueFileNames(["a.pdf", "a.pdf", "a_2.pdf"])).toEqual([
      "a.pdf",
      "a_2.pdf",
      "a_2_2.pdf",
    ]);
  });

  it("never returns a duplicate, whatever the input", () => {
    const result = uniqueFileNames(["a.pdf", "a_2.pdf", "a.pdf", "a.pdf", "a_3.pdf", "a.pdf"]);

    expect(new Set(result).size).toBe(result.length);
  });

  it("handles a name with no extension", () => {
    expect(uniqueFileNames(["report", "report"])).toEqual(["report", "report_2"]);
  });
});

describe("buildExport", () => {
  const loadTemplate = () => template();

  it("refuses an empty selection", async () => {
    await expect(buildExport({ rows: [], loadTemplate })).rejects.toThrow(
      "There are no completed forms to export."
    );
  });

  it("refuses a ZIP larger than the limit", async () => {
    await expect(
      buildExport({ rows: rowsOf(ZIP_DOCUMENT_LIMIT + 1), loadTemplate })
    ).rejects.toThrow(/limited to/);
  });

  it("keeps every page of a multi-page template", async () => {
    const result = await buildExport({
      rows: rowsOf(2),
      loadTemplate: () => template(2),
    });
    if (!result.blob) throw new Error("Expected a ZIP");
    const zip = await JSZip.loadAsync(await blobBytes(result.blob));

    for (const file of zip.file(/\.pdf$/)) {
      expect((await PDFDocument.load(await file.async("uint8array"))).getPageCount()).toBe(2);
    }
  });

  it("puts only the completed PDFs in a bulk ZIP", async () => {
    const result = await buildExport({ rows: rowsOf(2), loadTemplate });
    if (!result.blob) throw new Error("Expected a ZIP");
    const zip = await JSZip.loadAsync(await blobBytes(result.blob));

    expect(Object.keys(zip.files)).toEqual([
      expect.stringMatching(/\.pdf$/),
      expect.stringMatching(/\.pdf$/),
    ]);
    expect(result.fileName).toMatch(/\.zip$/);
  });

  it("uses the caller's template loader for every document", async () => {
    const spy = jest.fn(async () => template());

    await buildExport({ rows: rowsOf(5), loadTemplate: spy });
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it("reports progress for every document", async () => {
    const seen: number[] = [];

    await buildExport({
      rows: rowsOf(3),
      loadTemplate,
      onProgress: (progress) => seen.push(progress.completed),
    });

    expect(seen).toEqual([1, 2, 3]);
  });

  // One unusable record should not cost an admin the other several hundred.
  it("reports a failure only for the skipped document", async () => {
    let call = 0;
    const flaky = async () => {
      call += 1;
      if (call === 2) throw new Error("template gone");
      return template();
    };

    const result = await buildExport({ rows: rowsOf(3), loadTemplate: flaky });

    expect(result.documentCount).toBe(2);
    expect(Array.from(result.failures.values())).toEqual(["template gone"]);
  });

  it("returns all failures and no ZIP when nothing can be rebuilt", async () => {
    const result = await buildExport({
      rows: rowsOf(2),
      loadTemplate: async () => {
        throw new Error("storage down");
      },
    });
    expect(result.blob).toBeNull();
    expect(Array.from(result.failures.values())).toEqual(["storage down", "storage down"]);
  });

  it("names the export after the chosen form", async () => {
    const result = await buildExport({
      rows: rowsOf(1),
      loadTemplate,
      label: "FY26 Income Certification",
    });
    expect(result.fileName).toContain("FY26");
  });
});

describe("completed form downloads", () => {
  beforeEach(async () => {
    mockSave.mockReset();
    mockLoad.mockReset().mockResolvedValue(await template());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const readZip = async (index = 0) =>
    JSZip.loadAsync(await blobBytes(mockSave.mock.calls[index][0]));

  it("saves a rendered PDF unchanged as the only ZIP entry", async () => {
    const bytes = await template(2);
    await zipCompletedPdf("test:file.pdf", bytes);
    const zip = await readZip();
    expect(mockSave.mock.calls[0][1]).toBe("test_file.zip");
    expect(Object.keys(zip.files)).toEqual(["test_file.pdf"]);
    expect(await zip.files["test_file.pdf"].async("uint8array")).toEqual(bytes);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("saves one historical PDF without a manifest using the matching version", async () => {
    const historical = form({ status: "archived" });
    await downloadCompletedForms([submission()], [historical, form({ version: 2 })]);
    expect(mockLoad).toHaveBeenCalledWith(historical);
    expect(Object.keys((await readZip()).files)).toEqual([submissionFileName(submission())]);
  });

  it("keeps same-day corrections in the ZIP and reports unavailable templates separately", async () => {
    const result = await downloadCompletedForms(
      [submission(), submission({ id: "s2", supersedesId: "s1" }), submission({ formVersion: 2 })],
      [form()]
    );
    const zip = await readZip();
    expect(zip.file(/\.pdf$/)).toHaveLength(2);
    expect(result.failures).toEqual([expect.stringContaining("v2 is unavailable")]);
    expect(result).toMatchObject({ requested: 3, exported: 2 });
    expect(Object.keys(zip.files)).toHaveLength(2);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("never saves empty ZIPs or silently substitutes another template", async () => {
    await expect(downloadCompletedForms([], [])).rejects.toThrow(/no completed/);
    const result = await downloadCompletedForms([submission()], [form({ version: 2 })]);
    expect(result.failures).toEqual([expect.stringContaining("v1 is unavailable")]);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("groups only above 300 and accepts only unambiguous mapped legacy ward answers", () => {
    const field: TefapForm["fields"][number] = {
      key: "address",
      label: "Ward",
      type: "text",
      required: false,
      placement: { kind: "acroform", pdfFieldName: "address" },
      prefill: { source: "client", clientKey: "ward" },
      order: 0,
    };
    const forms = [
      form({ fields: [field] }),
      form({ id: "ambiguous", fields: [field, { ...field, key: "other" }] }),
      form({ id: "unmapped", fields: [{ ...field, prefill: { source: "none" } }] }),
    ];
    const values = [{ field: "address", value: "Ward 2" }];
    const records = [
      submission({ values }),
      submission({ values, formId: "ambiguous" }),
      submission({ values, formId: "unmapped" }),
      ...Array.from({ length: 298 }, () => submission({ ward: "Ward 1", values })),
    ];
    expect(planDownloadParts(records.slice(0, 300), forms)).toHaveLength(1);
    expect(
      planDownloadParts(records, forms).map(({ label, rows }) => [label, rows.length])
    ).toEqual([
      ["tefap-forms_Ward 2", 1],
      ["tefap-forms_Unknown ward", 2],
      ["tefap-forms_Ward 1", 298],
    ]);
  });

  it("retries only failures and preserves the duplicate filename suffix and original totals", async () => {
    mockLoad.mockResolvedValueOnce(await template()).mockRejectedValueOnce(new Error("offline"));
    const result = await downloadCompletedForms([submission(), submission({ id: "s2" })], [form()]);
    expect(result).toMatchObject({
      requested: 2,
      exported: 1,
      failures: [expect.stringContaining("_2.pdf: offline")],
    });
    const retried = await result.retryFailed?.();
    expect(retried).toMatchObject({ requested: 2, exported: 2, failures: [] });
    expect(retried?.retryFailed).toBeUndefined();
    expect(mockLoad).toHaveBeenCalledTimes(3);
    expect(Object.keys((await readZip(1)).files)).toEqual([expect.stringMatching(/_2\.pdf$/)]);
  });

  it("builds numbered ZIPs sequentially and retries only the requested part", async () => {
    const records = rowsOf(301).map(({ submission }) => submission);
    const fill = jest
      .spyOn(pdf, "fillPdf")
      .mockResolvedValue({ bytes: new Uint8Array([1]), warnings: [] });
    const progress = jest.fn();
    mockSave.mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    const result = await downloadCompletedForms(records, [form()], progress);
    expect(result.failures).toHaveLength(300);
    expect(result.failures[0]).toContain("blocked");
    expect(result.exported).toBe(1);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect((await readZip()).file(/\.pdf$/)).toHaveLength(300);
    expect((await readZip(1)).file(/\.pdf$/)).toHaveLength(1);
    expect(progress).toHaveBeenCalledWith(expect.stringContaining("ZIP 2 of 2"));
    expect(result.retryParts[1].label).toContain("part-2-of-2");
    fill.mockClear();
    fill.mockResolvedValueOnce({
      bytes: new Uint8Array([1]),
      warnings: [{ fieldKey: "name", code: "text-overflow", message: "Name overflow" }],
    });
    const retried = await result.retryParts[1].retry();
    expect(retried.failures).toEqual(result.failures);
    expect(retried.warnings).toEqual([expect.stringContaining("Name overflow")]);
    expect(retried.exported).toBe(1);
    expect(fill).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[2][1]).toBe(mockSave.mock.calls[1][1]);
  });

  it("reports missing parts without trying to save empty archives", async () => {
    const result = await downloadCompletedForms(
      rowsOf(301).map((row) => row.submission),
      []
    );
    expect(result.exported).toBe(0);
    expect(result.failures).toHaveLength(301);
    expect(result.retryParts).toHaveLength(2);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("reports fill warnings and still includes the PDF", async () => {
    jest.spyOn(pdf, "fillPdf").mockResolvedValue({
      bytes: new Uint8Array([1]),
      warnings: [{ fieldKey: "name", code: "text-overflow", message: "Name overflow" }],
    });
    const result = await downloadCompletedForms([submission()], [form()]);
    expect(result.warnings).toEqual([expect.stringContaining("Name overflow")]);
    expect(result).toMatchObject({ requested: 1, exported: 1, failures: [] });
    expect((await readZip()).file(/\.pdf$/)).toHaveLength(1);
  });

  it("opens inline synchronously and renders saved answers without a download", async () => {
    const tab = { location: { href: "" }, close: jest.fn() };
    const open = jest.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const create = URL.createObjectURL;
    URL.createObjectURL = jest.fn(() => "blob:preview");
    const fill = jest.spyOn(pdf, "fillPdf");
    const values = [{ field: "name", value: "Original name" }];
    try {
      const preview = previewCompletedForm(submission({ values }), form());
      expect(open).toHaveBeenCalledTimes(1);
      await preview;
      expect(fill).toHaveBeenCalledWith(expect.any(Uint8Array), [], values);
      expect(tab.location.href).toBe("blob:preview");
      expect(mockSave).not.toHaveBeenCalled();
      await expect(previewCompletedForm(submission(), form({ version: 2 }))).rejects.toThrow(
        /unavailable/
      );
      expect(tab.close).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = create;
    }
  });
});
