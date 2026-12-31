import { createHash, randomUUID } from "node:crypto";
import { FieldValue, Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import type { TefapSubmission } from "../src/types/tefap-types";
import { templatePath } from "./archive";

type Input = Omit<TefapSubmission, "id" | "submittedAt" | "supersedesId">;

function fiscalYear(date: Date) {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(date);
  return Number(day.slice(0, 4)) + (day.slice(5, 7) >= "10" ? 1 : 0);
}

export async function saveSubmission(db: Firestore, uid: string, input: Input) {
  const { clientId, formId, values, submittedBy, certExpiresOn } = input;
  if (
    submittedBy?.uid !== uid ||
    typeof input.clientName !== "string" ||
    typeof certExpiresOn !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(certExpiresOn) ||
    !Array.isArray(values) ||
    !values.length ||
    !values.every(
      (v) => typeof v?.field === "string" && ["string", "boolean"].includes(typeof v.value)
    )
  )
    throw new HttpsError(
      "invalid-argument",
      "Check the submission, answers and certification date."
    );

  const forms = db.collection("tefapForms");
  const submissions = db.collection("tefapSubmissions");
  const now = new Date();
  const revision = randomUUID();
  return db.runTransaction(async (tx) => {
    const form = (await tx.get(forms.doc(formId))).data();
    if (!form || form.status !== "active" || form.version !== input.formVersion) {
      throw new HttpsError("failed-precondition", "Reopen the active TEFAP template.");
    }
    const path = await templatePath(formId, form.version, form.storagePath, async (id) =>
      (await tx.get(forms.doc(id))).data()
    );
    // Field-map versions share the original PDF. Undated templates follow the federal FY.
    const year = form.effectiveTo ? Number(form.effectiveTo.slice(0, 4)) : fiscalYear(now);
    // A longer certification belongs to a later year and would replace this year's form.
    if (certExpiresOn > `${year}-09-30` && certExpiresOn > (form.effectiveTo || "")) {
      throw new HttpsError(
        "failed-precondition",
        "Not saved: this certification date is past the template's fiscal year. Check the date, or ask an admin to update the template's expiry date to the end of the new fiscal year under Upload TEFAP Forms."
      );
    }
    const versions = await tx.get(forms.where("storagePath", "==", path));
    const versionIds = new Set(versions.docs.map((v) => v.id));
    const previous = await tx.get(submissions.where("clientId", "==", clientId));
    const matches = previous.docs.filter((s) => {
      if (!versionIds.has(s.get("formId"))) return false;
      // Legacy expiry dates rolled forward and template dates can be edited after submission.
      const savedYear = s.get("templateYear") ?? fiscalYear(s.get("submittedAt").toDate());
      return savedYear === year;
    });
    matches.sort((a, b) => {
      const left = a.get("submittedAt");
      const right = b.get("submittedAt");
      return (
        right.seconds - left.seconds ||
        right.nanoseconds - left.nanoseconds ||
        b.id.localeCompare(a.id)
      );
    });
    // Reuse legacy random IDs; concurrent first saves must target the same document.
    const key = createHash("sha256")
      .update(JSON.stringify([clientId, path, year]))
      .digest("hex");
    const ref = matches[0]?.ref ?? submissions.doc(key);
    const job = db.collection("tefapArchives").doc(ref.id);
    const archive = (await tx.get(job)).data();
    if (archive?.status === "pending" && Date.now() - archive.startedAt.toMillis() < 190000) {
      throw new HttpsError("aborted", "The previous save is still archiving. Try again shortly.");
    }
    const record = {
      clientId,
      clientName: input.clientName,
      ...(input.clientLastName ? { clientLastName: input.clientLastName } : {}),
      ...(input.ward ? { ward: input.ward } : {}),
      formId,
      formName: form.name,
      formVersion: form.version,
      templateYear: year,
      values,
      submittedBy,
      submittedAt: FieldValue.serverTimestamp(),
      certExpiresOn,
      revision,
    };
    if (matches.length) tx.set(ref, record);
    else tx.create(ref, record);
    if (archive) {
      if (archive.fileId) tx.set(job, { status: "outdated", fileId: archive.fileId });
      else tx.delete(job);
    }
    return { id: ref.id, revision };
  });
}
