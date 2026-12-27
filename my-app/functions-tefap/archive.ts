import { HttpsError } from "firebase-functions/v2/https";
import type { TefapForm, TefapSubmission } from "../src/types/tefap-types";
import { validateRequired } from "../src/utils/tefapFields";
import { fillPdf } from "../src/utils/tefapPdf";

export function staffRole(
  user: Record<string, unknown> | undefined,
  disabled: boolean,
  authTime: number,
  validSince: number
) {
  const role =
    typeof user?.role === "string" ? user.role.trim().toLowerCase().replace(/_/g, " ") : "";
  if (
    !user ||
    disabled ||
    (user.active !== undefined && user.active !== true) ||
    (user.disabled !== undefined && user.disabled !== false) ||
    (user.revoked !== undefined && user.revoked !== false) ||
    !(authTime >= validSince) ||
    !["admin", "manager", "client intake", "clientintake"].includes(role)
  ) {
    throw new HttpsError("permission-denied", "Active TEFAP staff access required.");
  }
  return role;
}

export async function templatePath(
  formId: string,
  version: number,
  path: unknown,
  loadOriginal: (id: string) => Promise<{ version?: unknown; storagePath?: unknown } | undefined>
): Promise<string> {
  const parts = typeof path === "string" && /^tefap-forms\/([^/]+)\/[^/]+$/.exec(path);
  if (parts && parts[1] !== "." && parts[1] !== "..") {
    const owner = parts[1];
    if (owner === formId) return parts[0];
    // New field-map versions share the PDF uploaded with version 1.
    if (version > 1) {
      const original = await loadOriginal(owner);
      if (original?.version === 1 && original.storagePath === path) return parts[0];
    }
  }
  throw new HttpsError("failed-precondition", "Original TEFAP template unavailable.");
}

export async function renderSubmission(
  template: Uint8Array,
  form: Pick<TefapForm, "version" | "fields">,
  record: Pick<TefapSubmission, "formVersion" | "values">
) {
  if (
    form.version !== record.formVersion ||
    !Array.isArray(record.values) ||
    !form.fields.some(
      (field) =>
        !field.hidden &&
        record.values.some(
          (answer) =>
            field.key === answer.field &&
            (answer.value === true || (typeof answer.value === "string" && answer.value.trim()))
        )
    ) ||
    validateRequired(form.fields, record.values).length
  ) {
    throw new HttpsError("failed-precondition", "Review the template version and saved answers.");
  }
  const result = await fillPdf(template, form.fields, record.values);
  if (result.warnings.length) {
    throw new HttpsError("failed-precondition", "Review PDF rendering warnings before archiving.");
  }
  return result.bytes;
}
