import { saveAs } from "file-saver";
import { tefapFormService } from "../../services/tefap-form-service";
import type { TefapForm, TefapSubmission } from "../../types/tefap-types";
import type { TefapFillWarning } from "../../utils/tefapPdf";
import { ServiceError } from "../../utils/serviceError";
import { escapeCsvFormulaValue, sanitizeFilename } from "../../utils/csvExport";
import { deliveryDate } from "../../utils/deliveryDate";

// JSZip holds the source PDFs and assembled ZIP in memory at the same time.
export const ZIP_DOCUMENT_LIMIT = 300;

export interface TefapExportRow {
  submission: TefapSubmission;
  form?: TefapForm;
}

export interface TefapExportProgress {
  completed: number;
  total: number;
}

export interface TefapExportResult {
  blob: Blob;
  fileName: string;
  documentCount: number;
  /** One row per document, whether or not it had problems. */
  manifest: TefapManifestRow[];
}

export interface TefapManifestRow {
  client: string;
  clientId: string;
  form: string;
  formVersion: number;
  submittedAt: string;
  certExpiresOn: string;
  submittedBy: string;
  fileName: string;
  warnings: string;
}

/** Filename for one client's completed form. */
export const submissionFileName = (submission: TefapSubmission): string =>
  sanitizeFilename(
    `${submission.clientName || submission.clientId}_${submission.formName}_` +
      `${deliveryDate.toISODateString(submission.submittedAt)}.pdf`
  );

/**
 * Makes each name unique by appending a counter to repeats.
 *
 * Two clients can share a name, and one client can complete the same form twice
 * in a day. A ZIP silently drops entries whose names collide, so the duplicates
 * have to be resolved before anything is added to it.
 */
export const uniqueFileNames = (names: string[]): string[] => {
  const seen = new Set<string>();

  return names.map((name) => {
    if (!seen.has(name)) {
      seen.add(name);
      return name;
    }

    const dot = name.lastIndexOf(".");
    const stem = dot === -1 ? name : name.slice(0, dot);
    const extension = dot === -1 ? "" : name.slice(dot);

    // Count up until the suffixed name is genuinely free, and record it. A
    // counter that is neither re-checked nor registered can land on a name the
    // list already holds - ["a.pdf", "a.pdf", "a_2.pdf"] - putting back the
    // very collision this exists to remove.
    let counter = 2;
    while (seen.has(`${stem}_${counter}${extension}`)) {
      counter += 1;
    }

    const candidate = `${stem}_${counter}${extension}`;
    seen.add(candidate);
    return candidate;
  });
};

const manifestRow = (
  row: TefapExportRow,
  fileName: string,
  warnings: TefapFillWarning[]
): TefapManifestRow => ({
  client: row.submission.clientName,
  clientId: row.submission.clientId,
  form: row.submission.formName,
  formVersion: row.submission.formVersion,
  submittedAt: row.submission.submittedAt.toISOString(),
  certExpiresOn: row.submission.certExpiresOn ?? "",
  submittedBy: row.submission.submittedBy.name,
  fileName,
  warnings: warnings.map((warning) => warning.message).join("; "),
});

export const manifestToCsv = (rows: TefapManifestRow[]): string => {
  const columns: Array<[keyof TefapManifestRow, string]> = [
    ["client", "Client"],
    ["clientId", "Client ID"],
    ["form", "Form"],
    ["formVersion", "Form version"],
    ["submittedAt", "Submitted (UTC)"],
    ["certExpiresOn", "Certification expires"],
    ["submittedBy", "Submitted by"],
    ["fileName", "File"],
    ["warnings", "Warnings"],
  ];

  const escape = (value: unknown): string => {
    const text = escapeCsvFormulaValue(String(value ?? ""));
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  return [
    columns.map(([, header]) => escape(header)).join(","),
    ...rows.map((row) => columns.map(([key]) => escape(row[key])).join(",")),
  ].join("\n");
};

export interface BuildExportOptions {
  rows: TefapExportRow[];
  loadTemplate?: (form: TefapForm) => Promise<Uint8Array>;
  onProgress?: (progress: TefapExportProgress) => void;
  label?: string;
  includeManifest?: boolean;
}

const renderSubmission = async (
  { submission, form }: TefapExportRow,
  loadTemplate = (template: TefapForm) => tefapFormService.getTemplateBytes(template)
) => {
  if (!form || form.id !== submission.formId || form.version !== submission.formVersion) {
    throw new Error(`Template ${submission.formName} v${submission.formVersion} is unavailable.`);
  }
  const { fillPdf } = await import("../../utils/tefapPdf");
  return fillPdf(await loadTemplate(form), form.fields, submission.values);
};

export const previewCompletedForm = async (
  submission: TefapSubmission,
  form: TefapForm
): Promise<void> => {
  const tab = window.open("", "_blank");
  if (!tab) throw new Error("Allow pop-ups to preview this PDF.");
  try {
    tab.opener = null;
    const { bytes, warnings } = await renderSubmission({ submission, form });
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (!warnings.length) {
      tab.location.href = url;
      return;
    }
    const { document } = tab;
    document.title = submission.formName;
    const notice = document.createElement("p");
    notice.textContent = `PDF warnings: ${warnings.map(({ message }) => message).join("; ")}`;
    const frame = document.createElement("iframe");
    frame.title = submission.formName;
    frame.src = url;
    frame.style.cssText = "width:100%;height:90vh;border:none";
    document.body.append(notice, frame);
  } catch (error) {
    tab.close();
    throw error;
  }
};

const createZip = async (
  documents: Array<{ name: string; bytes: Uint8Array }>,
  manifest?: TefapManifestRow[]
): Promise<Blob> => {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  for (const entry of documents) zip.file(entry.name, entry.bytes);
  if (manifest) zip.file("manifest.csv", manifestToCsv(manifest));
  return zip.generateAsync({ type: "blob" });
};

export const zipCompletedPdf = async (filename: string, bytes: Uint8Array): Promise<void> => {
  if (!bytes.length) throw new Error("Cannot download an empty PDF.");
  const stem = sanitizeFilename(filename.replace(/\.pdf$/i, ""));
  saveAs(await createZip([{ name: `${stem}.pdf`, bytes }]), `${stem}.zip`);
};

/**
 * Rebuilds every submission and packages the result.
 *
 * A document that fails to fill does not abort the run - one bad record should
 * not cost an admin the other several hundred - it is recorded in the manifest
 * and skipped.
 */
export const buildExport = async (options: BuildExportOptions): Promise<TefapExportResult> => {
  const { rows, loadTemplate, onProgress, label = "tefap-forms" } = options;

  if (rows.length === 0) {
    throw new ServiceError("There are no completed forms to export.", "tefap/empty-export");
  }
  if (rows.length > ZIP_DOCUMENT_LIMIT) {
    throw new ServiceError(
      `A ZIP is limited to ${ZIP_DOCUMENT_LIMIT} forms; this selection has ${rows.length}.`,
      "tefap/zip-too-large"
    );
  }

  const names = uniqueFileNames(rows.map((row) => submissionFileName(row.submission)));

  const manifest: TefapManifestRow[] = [];
  const documents: Array<{ name: string; bytes: Uint8Array }> = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    try {
      const { bytes, warnings } = await renderSubmission(row, loadTemplate);

      documents.push({ name: names[index], bytes });
      manifest.push(manifestRow(row, names[index], warnings));
    } catch (error) {
      manifest.push({
        ...manifestRow(row, names[index], []),
        warnings: `NOT EXPORTED: ${error instanceof Error ? error.message : "unknown error"}`,
      });
    }

    onProgress?.({ completed: index + 1, total: rows.length });
  }

  if (documents.length === 0) {
    throw new ServiceError(
      `None of the selected forms could be rebuilt. ${Array.from(
        new Set(manifest.map((entry) => entry.warnings))
      ).join("; ")}`,
      "tefap/export-all-failed"
    );
  }

  return {
    blob: await createZip(documents, options.includeManifest === false ? undefined : manifest),
    fileName:
      options.includeManifest === false
        ? names[0].replace(/\.pdf$/i, ".zip")
        : sanitizeFilename(`${label}_${deliveryDate.todayISODateString()}.zip`),
    documentCount: documents.length,
    manifest,
  };
};

const savedWard = ({ submission, form }: TefapExportRow): string => {
  const snapshot = submission.ward?.trim();
  if (snapshot) return snapshot;
  const mapped = form?.fields.filter(
    ({ prefill }) => prefill.source === "client" && prefill.clientKey === "ward"
  );
  if (mapped?.length === 1) {
    const answers = submission.values.filter(({ field }) => field === mapped[0].key);
    if (answers.length === 1 && typeof answers[0].value === "string") {
      return answers[0].value.trim() || "Unknown ward";
    }
  }
  return "Unknown ward";
};

export const planDownloadParts = (submissions: TefapSubmission[], forms: TefapForm[]) => {
  const templates = new Map(forms.map((form) => [`${form.id}:${form.version}`, form]));
  const groups = new Map<string, TefapExportRow[]>();
  for (const submission of submissions) {
    const form = templates.get(`${submission.formId}:${submission.formVersion}`);
    const row = { submission, form };
    const group = submissions.length > ZIP_DOCUMENT_LIMIT ? savedWard(row) : "";
    const rows = groups.get(group) ?? [];
    rows.push(row);
    groups.set(group, rows);
  }

  const parts: Array<{ label: string; rows: TefapExportRow[] }> = [];
  groups.forEach((rows, ward) => {
    const count = Math.ceil(rows.length / ZIP_DOCUMENT_LIMIT);
    for (let i = 0; i < count; i++) {
      const suffix = count > 1 ? `_part-${i + 1}-of-${count}` : "";
      parts.push({
        label: sanitizeFilename(`tefap-forms${ward ? `_${ward}` : ""}${suffix}`),
        rows: rows.slice(i * ZIP_DOCUMENT_LIMIT, (i + 1) * ZIP_DOCUMENT_LIMIT),
      });
    }
  });
  const names = uniqueFileNames(parts.map(({ label }) => `${label}.zip`));
  return parts.map((part, i) => ({ ...part, label: names[i].slice(0, -4) }));
};

export interface CompletedDownload {
  warnings: string[];
  retryParts: Array<{ label: string; retry: () => Promise<string[]> }>;
}

export const downloadCompletedForms = async (
  submissions: TefapSubmission[],
  forms: TefapForm[],
  onProgress?: (message: string) => void
): Promise<CompletedDownload> => {
  const parts = planDownloadParts(submissions, forms);
  if (!parts.length) throw new Error("There are no completed forms to export.");

  const partWarnings = new Map<string, string[]>();
  const retryParts: CompletedDownload["retryParts"] = [];
  let prepared = 0;
  for (const [index, { label, rows }] of parts.entries()) {
    const prefix = `ZIP ${index + 1} of ${parts.length}: ${label}`;
    const download = async () => {
      onProgress?.(`${prefix} — preparing…`);
      const result = await buildExport({
        rows,
        label,
        includeManifest: submissions.length > 1,
        onProgress: ({ completed, total }) => onProgress?.(`${prefix} — ${completed} of ${total}`),
      });
      saveAs(result.blob, result.fileName);
      return result.manifest
        .filter((entry) => entry.warnings)
        .map((entry) => `${entry.fileName}: ${entry.warnings}`);
    };

    try {
      partWarnings.set(label, await download());
      prepared++;
    } catch (error) {
      if (parts.length === 1) throw error;
      partWarnings.set(label, [
        `${label}: ${error instanceof Error ? error.message : "Download failed."}`,
      ]);
    }
    // Browsers may silently suppress later saves. Rebuild on demand instead of
    // retaining every ZIP blob in memory while the dialog remains open.
    if (parts.length > 1) {
      retryParts.push({
        label,
        retry: async () => {
          partWarnings.set(label, await download());
          return Array.from(partWarnings.values()).flat();
        },
      });
    }
  }
  const warnings = Array.from(partWarnings.values()).flat();
  if (!prepared) warnings.unshift("No ZIPs could be prepared. Retry the affected parts below.");
  return { warnings, retryParts };
};
