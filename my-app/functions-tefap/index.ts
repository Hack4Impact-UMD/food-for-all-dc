import { SecretManagerServiceClient } from "@google-cloud/secret-manager";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { defineSecret } from "firebase-functions/params";
import { CallableRequest, HttpsError, onCall } from "firebase-functions/v2/https";
import { saveSubmission } from "./submission";
import {
  archiveRequiresAdmin,
  checkArchiveAttempt,
  hostedOrigins,
  localOrigin,
  renderSubmission,
  staffRole,
  templatePath,
} from "./archive";
import {
  archiveFilename,
  authorize,
  folderId,
  generateId,
  isRefreshVersion,
  refreshSecret,
  testFolder,
  uploadOnce,
  verifyFolder,
} from "./drive";

initializeApp();
const db = getFirestore();
const config = db.doc("tefapDrive/connection");
const archives = db.collection("tefapArchives");
const credentials = defineSecret("TEFAP_DRIVE_OAUTH_CREDENTIALS");
const options = {
  region: "us-central1",
  serviceAccount: "ffa-functions-runtime@food-for-all-dc-ffa.iam.gserviceaccount.com",
  invoker: "public" as const,
  cors: [...hostedOrigins, localOrigin],
};
const driveOptions = {
  ...options,
  secrets: [credentials],
  timeoutSeconds: 180,
  memory: "1GiB" as const,
};

async function requireStaff(req: CallableRequest, adminOnly = false) {
  if (!req.auth) throw new HttpsError("unauthenticated", "Sign in to access TEFAP forms.");
  const { uid, token } = req.auth;
  const [account, user] = await Promise.all([
    getAuth().getUser(uid),
    db.collection("users").doc(uid).get(),
  ]);
  const role = staffRole(
    user.data(),
    account.disabled,
    token.auth_time,
    Date.parse(account.tokensValidAfterTime ?? "") / 1000
  );
  if (adminOnly && role !== "admin")
    throw new HttpsError("permission-denied", "Admin access required.");
  return uid;
}

export const tefapArchiveStatuses = onCall(options, async (req) => {
  await requireStaff(req);
  const snapshots = await archives.select("status").get();
  return Object.fromEntries(
    snapshots.docs.map((doc) => [
      doc.id,
      doc.get("status") === "unarchived" ? "outdated" : doc.get("status"),
    ])
  );
});

export const tefapDriveStatus = onCall(options, async (req) => {
  await requireStaff(req, true);
  return { connected: (await config.get()).exists };
});

function checkEnvironment() {
  if (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    process.env.GCLOUD_PROJECT !== "food-for-all-dc-ffa"
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Live TEFAP Drive writes are disabled in this environment."
    );
  }
}

export const beginTefapDrive = onCall(driveOptions, async (req) => {
  const uid = await requireStaff(req, true);
  checkEnvironment();
  const origin = req.rawRequest.get("origin");
  if (
    !origin ||
    !options.cors.includes(origin) ||
    typeof req.data?.code !== "string" ||
    !req.data.code
  ) {
    throw new HttpsError("invalid-argument", "Start authorization from the FFA application.");
  }
  const { accessToken, refreshToken } = await authorize(credentials.value(), {
    code: req.data.code,
    redirect_uri: origin,
  });
  if (!refreshToken)
    throw new HttpsError(
      "failed-precondition",
      "Revoke the previous Google Drive connection and authorize again for offline access."
    );
  const secrets = new SecretManagerServiceClient();
  const [version] = await secrets.addSecretVersion({
    parent: refreshSecret,
    payload: { data: Buffer.from(refreshToken) },
  });
  if (!version.name) throw new HttpsError("internal", "Unable to store Drive authorization.");
  const setup = config.collection("setup").doc();
  await setup.set({
    uid,
    version: version.name,
    expiresAt: Timestamp.fromMillis(Date.now() + 600000),
  });
  return { accessToken, setupId: setup.id };
});

export const connectTefapDrive = onCall(driveOptions, async (req) => {
  const uid = await requireStaff(req, true);
  checkEnvironment();
  if (req.data?.folderId !== folderId || !validId(req.data.setupId)) {
    throw new HttpsError("invalid-argument", "Select the designated TEFAP Forms folder.");
  }
  const setup = config.collection("setup").doc(req.data.setupId);
  const pending = (await setup.get()).data();
  if (!pending || pending.uid !== uid || pending.expiresAt.toMillis() <= Date.now()) {
    throw new HttpsError("failed-precondition", "Authorization expired. Restart connection setup.");
  }
  const request = await refreshDrive(pending.version);
  await testFolder(request);
  const batch = db.batch();
  batch.set(config, {
    folderId,
    version: pending.version,
    connectedAt: Timestamp.now(),
    connectedBy: uid,
  });
  batch.delete(setup);
  await batch.commit();
  return { connected: true };
});

async function authorizedDrive() {
  const settings = (await config.get()).data();
  if (settings?.folderId !== folderId || !isRefreshVersion(settings.version)) {
    throw new HttpsError(
      "failed-precondition",
      "An admin must first connect the TEFAP Forms folder."
    );
  }
  const request = await refreshDrive(settings.version);
  await verifyFolder(request);
  return request;
}

async function refreshDrive(name: string) {
  const secrets = new SecretManagerServiceClient();
  const [version] = await secrets.accessSecretVersion({ name });
  const refresh = version.payload?.data;
  if (!refresh) throw new HttpsError("failed-precondition", "Reconnect the TEFAP Forms folder.");
  const { request } = await authorize(credentials.value(), {
    refresh_token: Buffer.from(refresh).toString(),
  });
  return request;
}

function validId(id: unknown): id is string {
  return typeof id === "string" && !!id && !id.includes("/") && id !== "." && id !== "..";
}

function certDate(value: unknown) {
  if (!(value instanceof Timestamp)) return value;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(value.toDate());
}

export const saveTefapSubmission = onCall(options, async (req) => {
  const uid = await requireStaff(req);
  if (!validId(req.data?.clientId) || !validId(req.data?.formId)) {
    throw new HttpsError("invalid-argument", "Client and form required.");
  }
  return saveSubmission(db, uid, req.data);
});

export const archiveTefapSubmission = onCall(driveOptions, async (req) => {
  const reviewed = req.data?.reviewed === true;
  const uid = await requireStaff(req, archiveRequiresAdmin(req.rawRequest.get("origin"), reviewed));
  checkEnvironment();
  const id = req.data?.submissionId;
  if (!validId(id)) throw new HttpsError("invalid-argument", "Submission ID required.");
  const submission = db.collection("tefapSubmissions").doc(id);
  const snapshot = await submission.get();
  const record = snapshot.data();
  if (
    !record ||
    !validId(record.formId) ||
    !validId(record.clientId) ||
    !(record.submittedAt instanceof Timestamp)
  ) {
    throw new HttpsError("failed-precondition", "Missing or incomplete submission.");
  }
  const job = archives.doc(id);
  const startedAt = Timestamp.now();
  const status = await db.runTransaction(async (tx) => {
    const current = await tx.get(submission);
    if (
      !current.updateTime?.isEqual(snapshot.updateTime!) ||
      req.data.revision !== record.revision
    ) {
      throw new HttpsError("aborted", "A newer submission was saved. Refresh the form.");
    }
    const previous = (await tx.get(job)).data();
    if (previous?.status === "archived") return previous;
    if (previous?.status === "pending" && Date.now() - previous.startedAt.toMillis() < 190000) {
      throw new HttpsError("aborted", "Archiving is already in progress. Check again shortly.");
    }
    if (
      !reviewed &&
      (!previous || previous.status === "unarchived" || previous.status === "outdated")
    ) {
      const profile = await tx.get(db.collection("client-profile2").doc(record.clientId));
      if (
        record.submittedBy?.uid !== uid ||
        Date.now() - record.submittedAt.toMillis() > 3600000 ||
        profile.get("tefapSubmissionId") !== id ||
        !record.certExpiresOn ||
        certDate(profile.get("tefapCertDate")) !== record.certExpiresOn
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Admin review required for historical or incomplete submissions."
        );
      }
    }
    tx.set(job, { status: "pending", startedAt, requestedBy: uid, reviewed }, { merge: true });
    return previous;
  });
  if (status?.status === "archived") return { status: "archived" };
  let stage = "Drive authorization";
  let uploadStarted = false;
  const guard = (action: "check" | "confirm" | "fail") =>
    checkArchiveAttempt(db, id, startedAt, record.revision, action, uploadStarted);
  try {
    const request = await authorizedDrive();
    stage = "template lookup";
    const forms = db.collection("tefapForms");
    const form = (await forms.doc(record.formId).get()).data();
    if (!form || !Array.isArray(form.fields) || !Number.isInteger(form.version)) {
      throw new HttpsError("failed-precondition", "Original TEFAP template unavailable.");
    }
    const path = await templatePath(record.formId, form.version, form.storagePath, async (owner) =>
      (await forms.doc(owner).get()).data()
    );
    stage = "template download";
    const [template] = await getStorage().bucket().file(path).download();
    stage = "PDF rendering";
    const bytes = await renderSubmission(
      template,
      { fields: form.fields, version: form.version },
      { values: record.values, formVersion: record.formVersion }
    );
    // Persist the pre-generated ID before the upload so a lost response cannot create a duplicate.
    stage = "file reservation";
    let fileId = status?.fileId;
    if (!fileId) {
      const candidate = await generateId(request);
      fileId = await db.runTransaction(async (tx) => {
        const attempt = await tx.get(job);
        if (attempt.get("status") !== "pending" || !startedAt.isEqual(attempt.get("startedAt"))) {
          throw new HttpsError("aborted", "Archive attempt superseded.");
        }
        const current = attempt.get("fileId");
        if (current) return current;
        tx.update(job, { fileId: candidate });
        return candidate;
      });
    }
    stage = "Drive upload";
    const name = archiveFilename(
      record.clientName,
      record.submittedAt.toDate(),
      record.formVersion
    );
    await uploadOnce(
      request,
      folderId,
      fileId,
      id,
      name,
      bytes,
      record.revision,
      async (method) => {
        await guard("check");
        if (method !== "DELETE") uploadStarted = true;
      }
    );
    stage = "archive confirmation";
    await guard("confirm");
    return { status: "archived" };
  } catch (error) {
    // Do not log Drive responses, form answers, or client filenames.
    console.error("TEFAP archive failed", {
      stage,
      type: error instanceof Error ? error.name : "unknown",
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
      httpStatus:
        error instanceof HttpsError &&
        error.details &&
        typeof error.details === "object" &&
        "httpStatus" in error.details
          ? error.details.httpStatus
          : undefined,
    });
    await guard("fail");
    if (error instanceof HttpsError) throw error;
    throw new HttpsError(
      "unavailable",
      `Archive failed during ${stage}. Check the connection and template, then retry.`
    );
  }
});
