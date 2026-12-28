import { HttpsError } from "firebase-functions/v2/https";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import type { TefapForm, TefapSubmission } from "../src/types/tefap-types";
import { reconcileFieldsWithInspection, validateRequired } from "../src/utils/tefapFields";
import { fillPdf, inspectPdf } from "../src/utils/tefapPdf";

export const localOrigin = "http://localhost:3000";
export const hostedOrigins = [
  "https://app.foodforalldc.org",
  "https://food-for-all-dc-ffa.web.app",
];

export async function checkArchiveAttempt(
  db: Firestore,
  id: string,
  startedAt: Timestamp,
  revision: string | undefined,
  action: "check" | "confirm" | "fail",
  uploadStarted: boolean
) {
  const job = db.collection("tefapArchives").doc(id);
  const valid = await db.runTransaction(async (tx) => {
    const [current, submission] = await tx.getAll(job, db.collection("tefapSubmissions").doc(id));
    const sameRevision = submission.exists && submission.get("revision") === revision;
    if (
      !sameRevision ||
      current.get("status") !== "pending" ||
      !startedAt.isEqual(current.get("startedAt"))
    ) {
      // A superseded PATCH may have landed after a newer upload. Never report that copy as current.
      if (uploadStarted && !sameRevision && current.exists) {
        tx.update(job, { status: "outdated" });
      }
      return false;
    }
    if (action === "confirm") tx.update(job, { status: "archived", archivedAt: Timestamp.now() });
    if (action === "fail") tx.update(job, { status: "failed", failedAt: Timestamp.now() });
    return true;
  });
  if (!valid && action !== "fail") {
    throw new HttpsError(
      "aborted",
      "Archive attempt superseded. Refresh and retry the latest form."
    );
  }
}

export function archiveRequiresAdmin(origin: string | undefined, reviewed: boolean) {
  if (origin === localOrigin) return true;
  if (!origin || !hostedOrigins.includes(origin)) {
    throw new HttpsError("permission-denied", "Archive from the FFA application.");
  }
  return reviewed;
}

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
    )
  ) {
    throw new HttpsError("failed-precondition", "Review the template version and saved answers.");
  }
  const fields = reconcileFieldsWithInspection(form.fields, await inspectPdf(template));
  if (validateRequired(fields, record.values).length) {
    throw new HttpsError("failed-precondition", "Review the required answers before archiving.");
  }
  // Staff already reviewed the preview. Rendering warnings are not missing answers.
  const result = await fillPdf(template, fields, record.values);
  return result.bytes;
}
