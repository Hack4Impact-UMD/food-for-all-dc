import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import {
  ZIP_DOCUMENT_LIMIT,
  buildExport,
  downloadCompletedForms,
  manifestToCsv,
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
  // the loser silently, so a client's form vanishes while the manifest still
  // lists it.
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

describe("manifestToCsv", () => {
  it("writes a header and one row per document", () => {
    const csv = manifestToCsv([
      {
        client: "=SUM(1,2)",
        clientId: "c1",
        form: "FY26",
        formVersion: 1,
        submittedAt: "2026-03-04",
        certExpiresOn: "2027-03-04",
        submittedBy: "Casey",
        fileName: "Jane Doe_FY26_2026-03-04.pdf",
        warnings: "",
      },
    ]);

    expect(csv.split("\n")).toHaveLength(2);
    expect(csv).toContain("Client,Client ID,Form");
    expect(csv).toContain(`"'=SUM(1,2)"`);
  });

  it("quotes a value containing a comma", () => {
    const csv = manifestToCsv([
      {
        client: "Doe, Jane",
        clientId: "c1",
        form: "FY26",
        formVersion: 1,
        submittedAt: "",
        certExpiresOn: "",
        submittedBy: "",
        fileName: "",
        warnings: "",
      },
    ]);

    expect(csv).toContain('"Doe, Jane"');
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
    const zip = await JSZip.loadAsync(await blobBytes(result.blob));

    for (const file of zip.file(/\.pdf$/)) {
      expect((await PDFDocument.load(await file.async("uint8array"))).getPageCount()).toBe(2);
    }
  });

  it("puts one file per client plus a manifest in a ZIP", async () => {
    const result = await buildExport({ rows: rowsOf(2), loadTemplate });
    const zip = await JSZip.loadAsync(await blobBytes(result.blob));

    expect(Object.keys(zip.files)).toHaveLength(3);
    expect(zip.files["manifest.csv"]).toBeDefined();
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
  it("skips a document that cannot be rebuilt and records it in the manifest", async () => {
    let call = 0;
    const flaky = async () => {
      call += 1;
      if (call === 2) throw new Error("template gone");
      return template();
    };

    const result = await buildExport({ rows: rowsOf(3), loadTemplate: flaky });

    expect(result.documentCount).toBe(2);
    expect(result.manifest).toHaveLength(3);
    expect(result.manifest[1].warnings).toContain("NOT EXPORTED");
  });

  it("fails loudly when nothing at all could be rebuilt", async () => {
    await expect(
      buildExport({
        rows: rowsOf(2),
        loadTemplate: async () => {
          throw new Error("storage down");
        },
      })
    ).rejects.toThrow("None of the selected forms could be rebuilt.");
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

  it("preserves same-day corrections and reports unavailable templates in the manifest", async () => {
    const result = await downloadCompletedForms(
      [submission(), submission({ id: "s2", supersedesId: "s1" }), submission({ formVersion: 2 })],
      [form()]
    );
    const zip = await readZip();
    expect(zip.file(/\.pdf$/)).toHaveLength(2);
    expect(result.warnings).toEqual([expect.stringContaining("v2 is unavailable")]);
    expect(await zip.files["manifest.csv"].async("text")).toContain("NOT EXPORTED");
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("never saves empty ZIPs or silently substitutes another template", async () => {
    await expect(downloadCompletedForms([], [])).rejects.toThrow(/no completed/);
    await expect(downloadCompletedForms([submission()], [form({ version: 2 })])).rejects.toThrow(
      /v1 is unavailable/
    );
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
    expect(result.warnings).toEqual([expect.stringContaining("blocked")]);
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
    await expect(result.retryParts[1].retry()).resolves.toEqual([
      expect.stringContaining("blocked"),
      expect.stringContaining("Name overflow"),
    ]);
    expect(fill).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[2][1]).toBe(mockSave.mock.calls[1][1]);
  });

  it("reports missing parts without trying to save empty archives", async () => {
    const result = await downloadCompletedForms(
      rowsOf(301).map((row) => row.submission),
      []
    );
    expect(result.warnings[0]).toMatch(/No ZIPs/);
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
