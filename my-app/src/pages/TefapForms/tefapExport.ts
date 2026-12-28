import { saveAs } from "file-saver";
import { tefapFormService } from "../../services/tefap-form-service";
import type { TefapForm, TefapSubmission } from "../../types/tefap-types";
import { ServiceError } from "../../utils/serviceError";
import { sanitizeFilename } from "../../utils/csvExport";
import { deliveryDate } from "../../utils/deliveryDate";

// JSZip holds the source PDFs and assembled ZIP in memory at the same time.
export const ZIP_DOCUMENT_LIMIT = 300;

export interface TefapExportRow {
  submission: TefapSubmission;
  form?: TefapForm;
  fileName?: string;
}

export interface TefapExportProgress {
  completed: number;
  total: number;
}

export interface TefapExportResult {
  blob: Blob | null;
  fileName: string;
  documentCount: number;
  warnings: string[];
  failures: Map<TefapExportRow, string>;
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

export interface BuildExportOptions {
  rows: TefapExportRow[];
  loadTemplate?: (form: TefapForm) => Promise<Uint8Array>;
  onProgress?: (progress: TefapExportProgress) => void;
  label?: string;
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

const createZip = async (documents: Array<{ name: string; bytes: Uint8Array }>): Promise<Blob> => {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  for (const entry of documents) zip.file(entry.name, entry.bytes);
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
 * not cost an admin the other several hundred. Report it on screen and skip it.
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

  const names = uniqueFileNames(
    rows.map((row) => row.fileName ?? submissionFileName(row.submission))
  );

  const warnings: string[] = [];
  const failures = new Map<TefapExportRow, string>();
  const documents: Array<{ name: string; bytes: Uint8Array }> = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    try {
      const { bytes, warnings: issues } = await renderSubmission(row, loadTemplate);

      documents.push({ name: names[index], bytes });
      if (issues.length) {
        warnings.push(`${names[index]}: ${issues.map(({ message }) => message).join("; ")}`);
      }
    } catch (error) {
      failures.set(row, error instanceof Error ? error.message : "Could not rebuild this PDF.");
    }

    onProgress?.({ completed: index + 1, total: rows.length });
  }

  return {
    blob: documents.length ? await createZip(documents) : null,
    fileName:
      rows.length === 1 && !options.label
        ? names[0].replace(/\.pdf$/i, ".zip")
        : sanitizeFilename(`${label}_${deliveryDate.todayISODateString()}.zip`),
    documentCount: documents.length,
    warnings,
    failures,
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
  requested: number;
  exported: number;
  failures: string[];
  warnings: string[];
  retryFailed?: () => Promise<CompletedDownload>;
  retryParts: Array<{ label: string; retry: () => Promise<CompletedDownload> }>;
}

export const downloadCompletedForms = async (
  submissions: TefapSubmission[],
  forms: TefapForm[],
  onProgress?: (message: string) => void
): Promise<CompletedDownload> => {
  const parts = planDownloadParts(submissions, forms);
  if (!parts.length) throw new Error("There are no completed forms to export.");

  const failures = new Map<TefapExportRow, string>();
  const partWarnings = new Map<string, string[]>();
  for (const { rows } of parts) {
    // Keep collision suffixes stable when a retry contains only some of the PDFs.
    const names = uniqueFileNames(rows.map((row) => submissionFileName(row.submission)));
    rows.forEach((row, i) => {
      row.fileName = names[i];
    });
  }

  async function download(index: number, failedOnly = false) {
    const part = parts[index];
    const rows = failedOnly ? part.rows.filter((row) => failures.has(row)) : part.rows;
    if (!rows.length) return;
    const label = failedOnly ? `${part.label}_retry` : part.label;
    const prefix = `ZIP ${index + 1} of ${parts.length}: ${label}`;
    try {
      onProgress?.(`${prefix} — preparing…`);
      const result = await buildExport({
        rows,
        label: submissions.length > 1 ? label : undefined,
        onProgress: ({ completed, total }) => onProgress?.(`${prefix} — ${completed} of ${total}`),
      });
      if (result.blob) saveAs(result.blob, result.fileName);
      for (const row of rows) failures.delete(row);
      result.failures.forEach((reason, row) => failures.set(row, reason));
      const retained = failedOnly ? (partWarnings.get(part.label) ?? []) : [];
      partWarnings.set(part.label, [...retained, ...result.warnings]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Download failed.";
      for (const row of rows) failures.set(row, reason);
      if (!failedOnly) partWarnings.delete(part.label);
    }
  }

  async function downloadAll(failedOnly = false) {
    for (const index of parts.keys()) await download(index, failedOnly);
    return summary();
  }

  function summary(): CompletedDownload {
    return {
      requested: submissions.length,
      exported: submissions.length - failures.size,
      failures: Array.from(failures, ([row, reason]) => `${row.fileName}: ${reason}`),
      warnings: Array.from(partWarnings.values()).flat(),
      retryFailed: failures.size ? () => downloadAll(true) : undefined,
      // Browsers can silently block later ZIPs. Rebuild each on demand without retaining blobs.
      retryParts:
        parts.length > 1
          ? parts.map(({ label }, index) => ({
              label,
              retry: async () => {
                await download(index);
                return summary();
              },
            }))
          : [],
    };
  }
  return downloadAll();
};
