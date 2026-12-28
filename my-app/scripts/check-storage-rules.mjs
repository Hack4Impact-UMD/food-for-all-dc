#!/usr/bin/env node
// firebase emulators:exec --project demo-tefap-rules --only firestore,storage "npm run check:rules"
// Synthetic users, local emulators only; no Auth emulator or prior seed required.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { deleteApp, initializeApp } from "firebase/app";
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  setDoc,
  setLogLevel,
  updateDoc,
} from "firebase/firestore";
import {
  connectStorageEmulator,
  deleteObject,
  getBytes,
  getStorage,
  ref,
  uploadBytes,
} from "firebase/storage";

const projectId = process.env.GCLOUD_PROJECT ?? "demo-tefap-rules";
const host = "127.0.0.1";
assert.ok(["127.0.0.1:8080", "localhost:8080"].includes(process.env.FIRESTORE_EMULATOR_HOST));
const backend = createRequire(new URL("../functions-tefap/package.json", import.meta.url));
const adminApp = backend("firebase-admin/app").initializeApp({ projectId });
const { getFirestore: adminFirestore, Timestamp } = backend("firebase-admin/firestore");
const server = adminFirestore(adminApp);
const { saveSubmission } = backend("./dist/functions-tefap/submission");
const { checkArchiveAttempt } = backend("./dist/functions-tefap/archive");
const id = randomUUID();
const apps = [];
const form = `tefapForms/${id}`;
const submission = `tefapSubmissions/${id}`;
const template = `tefap-forms/${id}/form.pdf`;
const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
setLogLevel("error");

async function client(name, data) {
  const uid = `${name}-${id}`;
  if (data) {
    const response = await fetch(
      `http://${host}:8080/v1/projects/${projectId}/databases/(default)/documents/users/${uid}`,
      {
        method: "PATCH",
        headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: Object.fromEntries(
            Object.entries(data).map(([key, value]) => [
              key,
              typeof value === "string" ? { stringValue: value } : { booleanValue: value },
            ])
          ),
        }),
      }
    );
    assert.equal(response.status, 200, `Could not seed ${name}`);
  }
  const app = initializeApp({ projectId, storageBucket: `${projectId}.firebasestorage.app` }, uid);
  apps.push(app);
  const db = getFirestore(app);
  const storage = getStorage(app);
  // A stale admin claim must not override the current Firestore role.
  const options = name === "anonymous" ? {} : { mockUserToken: { sub: uid, role: "Admin" } };
  connectFirestoreEmulator(db, host, 8080, options);
  connectStorageEmulator(storage, host, 9199, options);
  return {
    uid,
    read: (path) => getDocFromServer(doc(db, path)),
    list: (path) => getDocsFromServer(collection(db, path)),
    write: (path, value) => setDoc(doc(db, path), value),
    edit: (path, value) => updateDoc(doc(db, path), value),
    remove: (path) => deleteDoc(doc(db, path)),
    upload: (path, contentType = "application/pdf") =>
      uploadBytes(ref(storage, path), pdf, { contentType }),
    download: () => getBytes(ref(storage, template)),
    deleteFile: (path) => deleteObject(ref(storage, path)),
  };
}

const denied = (promise) => assert.rejects(promise, { code: "permission-denied" });
const storageDenied = (promise) => assert.rejects(promise, { code: "storage/unauthorized" });
const record = (actor) => ({
  submittedBy: { uid: actor.uid },
  clientName: "Synthetic",
  formId: id,
  formVersion: 1,
  clientId: id,
  certExpiresOn: "2026-01-01",
  values: [{ field: "size", value: "1" }],
});

try {
  const admin = await client("admin", { role: "Admin" });
  const manager = await client("manager", { role: "manager" });
  const intake = await client("intake", { role: "Client Intake" });
  const compact = await client("compact", { role: "ClientIntake" });
  await admin.upload(template);
  await admin.write(form, {
    version: 1,
    name: "Test",
    storagePath: template,
    effectiveTo: "2026-09-30",
  });
  await admin.edit(form, { status: "active" });
  await storageDenied(admin.upload(template));
  await storageDenied(admin.deleteFile(template));
  await storageDenied(admin.upload(`tefap-forms/${id}/bad.txt`, "text/plain"));
  await storageDenied(admin.upload(`other/${id}.pdf`));
  const orphan = `tefap-forms/${id}-orphan/file.pdf`;
  await admin.upload(orphan);
  await admin.deleteFile(orphan);

  const legacy = {
    ...record(intake),
    submittedAt: Timestamp.fromDate(new Date("2026-10-01T03:59:59Z")),
    certExpiresOn: "2027-09-30",
  };
  await server.doc(submission).set(legacy);
  for (const actor of [admin, manager, intake, compact]) {
    await actor.download();
    await actor.read(form);
    await actor.list("tefapSubmissions");
    await denied(actor.write(`${submission}-${actor.uid}`, record(actor)));
    await denied(actor.edit(submission, { values: ["changed"] }));
    await denied(actor.remove(submission));
    if (actor !== admin) {
      await denied(actor.edit(form, { status: "archived" }));
      await storageDenied(actor.upload(`tefap-forms/${id}/${actor.uid}.pdf`));
    }
    for (const root of ["tefapArchives", "tefapDrive"]) {
      await denied(actor.list(root));
      for (const path of [`${root}/${id}`, `${root}/${id}/jobs/one`]) {
        await denied(actor.read(path));
        await denied(actor.write(path, { status: "archived" }));
      }
    }
  }
  await denied(intake.write(`${submission}-forged`, record(admin)));
  await intake.write(`client-profile2/${id}`, { name: "Synthetic" });
  await denied(manager.edit(`client-profile2/${id}`, { tefapSubmissionId: id }));
  await intake.edit(`client-profile2/${id}`, {
    tefapSubmissionId: id,
    tefapCertDate: new Date("2026-01-01T05:00:00Z"),
  });
  await denied(intake.edit(`client-profile2/${id}`, { tefapSubmissionId: "missing" }));
  const next = { ...record(manager), formId: `${id}-new`, certExpiresOn: "2027-09-30" };
  await admin.edit(form, { effectiveTo: next.certExpiresOn });
  await admin.write(`${form}-new`, {
    ...(await admin.read(form)).data(),
    version: 2,
    effectiveTo: next.certExpiresOn,
  });
  const saved = await saveSubmission(server, manager.uid, { ...next, formVersion: 2 });
  assert.notEqual(saved.id, id);
  assert.equal((await server.doc(submission).get()).get("submittedBy.uid"), intake.uid);
  await admin.edit(form, { effectiveTo: "2026-09-30" });
  await manager.edit(`client-profile2/${id}`, { tefapSubmissionId: saved.id });
  await denied(manager.edit(`client-profile2/${id}`, { tefapSubmissionId: id }));
  await manager.edit(`client-profile2/${id}`, { phone: "2025550100" });
  assert.equal((await manager.read(`client-profile2/${id}`)).get("tefapSubmissionId"), saved.id);
  const job = server.doc(`tefapArchives/${id}`);
  await job.set({ status: "archived", fileId: "reserved" });
  await admin.write(`${form}-remap`, { ...(await admin.read(form)).data(), version: 2 });
  const corrected = {
    ...record(manager),
    formId: `${id}-remap`,
    formVersion: 2,
    values: [{ field: "size", value: "4" }],
  };
  const duplicate = server.doc(`tefapSubmissions/0-${id}`);
  await duplicate.set({ ...legacy, submittedAt: Timestamp.fromDate(new Date("2026-09-01")) });
  const updated = await saveSubmission(server, manager.uid, corrected);
  assert.equal(updated.id, id);
  assert.deepEqual((await duplicate.get()).get("values"), legacy.values);
  assert.deepEqual((await manager.read(submission)).get("values"), corrected.values);
  assert.deepEqual((await job.get()).data(), { status: "outdated", fileId: "reserved" });
  const repeated = await saveSubmission(server, manager.uid, corrected);
  assert.equal(repeated.id, id);
  assert.notEqual(repeated.revision, updated.revision);
  assert.equal(
    (await server.collection("tefapSubmissions").where("clientId", "==", id).get()).size,
    3
  );
  await job.update({ status: "pending", startedAt: Timestamp.now() });
  await assert.rejects(saveSubmission(server, manager.uid, corrected), /still archiving/);
  const stalled = Timestamp.fromMillis(Date.now() - 200000);
  await job.update({ startedAt: stalled });
  await checkArchiveAttempt(server, id, stalled, repeated.revision, "check", false);
  const current = await saveSubmission(server, manager.uid, corrected);
  const started = Timestamp.now();
  await job.update({ status: "pending", startedAt: started });
  await assert.rejects(
    checkArchiveAttempt(server, id, stalled, current.revision, "check", false),
    /superseded/
  );
  await assert.rejects(
    checkArchiveAttempt(server, id, started, repeated.revision, "check", false),
    /superseded/
  );
  await checkArchiveAttempt(server, id, started, current.revision, "confirm", true);
  await checkArchiveAttempt(server, id, stalled, repeated.revision, "fail", false);
  assert.equal((await job.get()).get("status"), "archived");
  await assert.rejects(
    checkArchiveAttempt(server, id, stalled, repeated.revision, "confirm", true),
    /superseded/
  );
  assert.equal((await job.get()).get("status"), "outdated");
  await admin.edit(`${form}-new`, { effectiveTo: "2028-09-30" });
  const renewal = await saveSubmission(server, manager.uid, {
    ...next,
    formVersion: 2,
    certExpiresOn: "2028-09-30",
  });
  assert.notEqual(renewal.id, saved.id);
  assert.equal(
    (await server.collection("tefapSubmissions").doc(saved.id).get()).get("templateYear"),
    2027
  );
  await denied(intake.edit(`users/${intake.uid}`, { role: "Admin" }));
  await denied(manager.edit(`users/${manager.uid}`, { role: "Admin" }));
  await denied(manager.edit(`users/${admin.uid}`, { role: "Client Intake" }));
  await denied(admin.write(`users/new-${id}`, { role: "Admin" }));
  await denied(admin.remove(`users/${intake.uid}`));
  await manager.edit(`users/${admin.uid}`, { phone: "202-555-0100" });
  await manager.edit(`users/${intake.uid}`, { name: "Test", role: "Client Intake" });
  await admin.edit(`users/${intake.uid}`, { role: "Manager" });

  for (const [name, data] of Object.entries({
    driver: { role: "Driver" },
    unknown: { role: "Unrecognized" },
    inactive: { role: "Admin", active: false },
    disabled: { role: "Manager", disabled: true },
    revoked: { role: "Client Intake", revoked: true },
    missing: null,
    anonymous: null,
  })) {
    const actor = await client(name, data);
    await denied(actor.read(form));
    await denied(actor.read(submission));
    await denied(actor.write(`${submission}-${name}`, record(actor)));
    await denied(actor.write(`users/${actor.uid}`, { role: "Admin" }));
    await storageDenied(actor.download());
    await storageDenied(actor.upload(`tefap-forms/${id}/${name}.pdf`));
  }
  console.log("Firestore and Storage rules checks passed.");
} finally {
  await backend("firebase-admin/app").deleteApp(adminApp);
  await Promise.all(apps.map((app) => deleteApp(app)));
}
