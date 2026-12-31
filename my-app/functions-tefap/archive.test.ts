import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { archiveFilename, checkFolder, isRefreshVersion, uploadOnce, verifyFolder } from "./drive";
import { archiveRequiresAdmin, renderSubmission, staffRole, templatePath } from "./archive";
import type { TefapForm, TefapSubmission } from "../src/types/tefap-types";

test("accepts the canonical and named project paths only for pinned Drive refresh versions", () => {
  const path = "projects/490155753803/secrets/TEFAP_DRIVE_REFRESH_TOKEN/versions/2";
  assert.ok(isRefreshVersion(path));
  assert.ok(isRefreshVersion(path.replace("490155753803", "food-for-all-dc-ffa")));
  assert.ok(!isRefreshVersion(path.replace("490155753803", "123")));
  assert.ok(!isRefreshVersion(path.replace("REFRESH_TOKEN", "OAUTH_CREDENTIALS")));
  assert.ok(!isRefreshVersion(path.replace("/2", "/latest")));
  assert.ok(!isRefreshVersion(undefined));
});

test("new field maps can reuse only the original template's registered PDF", async () => {
  const path = "tefap-forms/original/blank.pdf";
  const original = async (id: string) =>
    id === "original" ? { version: 1, storagePath: path } : undefined;
  assert.equal(await templatePath("original", 1, path, original), path);
  assert.equal(await templatePath("remapped", 2, path, original), path);
  await assert.rejects(templatePath("remapped", 1, path, original));
  await assert.rejects(templatePath("remapped", 2, "tefap-forms/original/other.pdf", original));
  await assert.rejects(templatePath("remapped", 2, "tefap-forms/missing/blank.pdf", original));
  await assert.rejects(templatePath("remapped", 2, "other/original/blank.pdf", original));
});

test("localhost uploads and historical review require an admin", () => {
  assert.equal(archiveRequiresAdmin("http://localhost:3000", false), true);
  assert.equal(archiveRequiresAdmin("https://app.foodforalldc.org", false), false);
  assert.equal(archiveRequiresAdmin("https://app.foodforalldc.org", true), true);
  assert.throws(() => archiveRequiresAdmin(undefined, false));
  assert.throws(() => archiveRequiresAdmin("https://example.org", false));
});

test("only active staff can access archives, even with stale claims", () => {
  for (const role of ["Admin", "Manager", "Client Intake"]) {
    assert.equal(staffRole({ role }, false, 100, 99), role.toLowerCase());
  }
  for (const role of ["Driver", "unknown", undefined]) {
    assert.throws(() => staffRole({ role }, false, 100, 99));
  }
  assert.throws(() => staffRole({ role: "Admin" }, true, 100, 99));
  assert.throws(() => staffRole({ role: "Admin" }, false, 98, 99));
  assert.throws(() => staffRole({ role: "Admin", active: false }, false, 100, 99));
  assert.throws(() => staffRole({ role: "Admin", revoked: true }, false, 100, 99));
  assert.equal(staffRole({ role: "Client_Intake" }, false, 100, 99), "client intake");
  assert.equal(staffRole({ role: "ClientIntake" }, false, 100, 99), "clientintake");
});

test("Drive filenames use the saved name, Eastern submission day and template version", () => {
  const date = new Date("2026-12-28T02:00:00Z");
  assert.equal(
    archiveFilename(" Jordan / Lee ", date, 2),
    "Jordan Lee - TEFAP - 2026-12-27 - v2.pdf"
  );
  assert.equal(archiveFilename("", date, 1), "Unknown client - TEFAP - 2026-12-27 - v1.pdf");
});

test("a lost create response and a retry use one reserved file ID", async () => {
  let created = false;
  let uploads = 0;
  const request = async (path: string, options?: RequestInit) => {
    if (options?.method === "POST") {
      uploads++;
      assert.match(String(options.body), /"id":"reserved"/);
      assert.match(String(options.body), /"name":"Jordan Lee - TEFAP - 2026-12-27 - v2.pdf"/);
      assert.match(String(options.body), /"appProperties":\{"submissionId":"s"\}/);
      created = true;
      throw new Error("lost response");
    }
    assert.match(path, /^drive\/v3\/files\/reserved\?/);
    if (!created) return new Response(null, { status: 404 });
    return Response.json({
      appProperties: { submissionId: "s" },
      parents: ["folder"],
      trashed: false,
      ownedByMe: true,
      shared: false,
      mimeType: "application/pdf",
    });
  };
  const upload = () =>
    uploadOnce(
      request,
      "folder",
      "reserved",
      "s",
      "Jordan Lee - TEFAP - 2026-12-27 - v2.pdf",
      new Uint8Array([1])
    );
  await assert.rejects(upload(), /lost response/);
  await upload();
  assert.equal(uploads, 1);
});

test("re-saving replaces the private PDF and retries revision cleanup without another upload", async () => {
  let patched = false;
  let attempts = 0;
  const request = async (path: string, options?: RequestInit) => {
    if (options?.method === "PATCH") {
      assert.match(path, /^upload\/drive\/v3\/files\/reserved\?/);
      assert.match(String(options.body), /"revision":"new"/);
      assert.equal(patched, false);
      patched = true;
    } else if (options?.method === "DELETE") {
      assert.equal(path, "drive/v3/files/reserved/revisions/old");
      return new Response(null, { status: ++attempts === 1 ? 503 : 204 });
    } else if (path.includes("/revisions?")) {
      return Response.json({ revisions: [{ id: "old" }, { id: "current" }] });
    } else {
      assert.match(path, /^drive\/v3\/files\/reserved\?/);
    }
    return Response.json({
      appProperties: { submissionId: "s", revision: patched ? "new" : undefined },
      headRevisionId: patched ? "current" : "old",
      parents: ["folder"],
      trashed: false,
      shared: false,
      ownedByMe: true,
      mimeType: "application/pdf",
    });
  };
  const save = () =>
    uploadOnce(request, "folder", "reserved", "s", "form.pdf", new Uint8Array([2]), "new");
  await assert.rejects(
    uploadOnce(request, "folder", "reserved", "other", "form.pdf", new Uint8Array([2]), "new")
  );
  assert.equal(patched, false);
  await assert.rejects(save());
  await save();
  assert.equal(attempts, 2);
});

test("an attempt superseded during Drive lookup cannot upload", async () => {
  const calls: string[] = [];
  await assert.rejects(
    uploadOnce(
      async (path) => {
        calls.push(path);
        return new Response(null, { status: 404 });
      },
      "folder",
      "reserved",
      "s",
      "form.pdf",
      new Uint8Array([1]),
      "old",
      async () => {
        throw new Error("superseded");
      }
    ),
    /superseded/
  );
  assert.equal(calls.length, 1);
});

test("Drive throttling and service failures are retryable, unlike permission errors", async () => {
  for (const status of [429, 500, 503, 403]) {
    await assert.rejects(
      uploadOnce(
        async () => new Response(null, { status }),
        "folder",
        "id",
        "s",
        "form.pdf",
        new Uint8Array([1])
      ),
      {
        code: status === 403 ? "failed-precondition" : "unavailable",
        details: { httpStatus: status },
      }
    );
  }
});

test("Drive rate limits sent as 403 are retryable without exposing the response", async () => {
  const consumed = Response.json({}, { status: 403 });
  await consumed.text();
  const forbidden = (error: unknown) => Response.json({ error }, { status: 403 });
  for (const [response, code] of [
    [forbidden({ errors: [{ reason: "rateLimitExceeded" }] }), "unavailable"],
    [forbidden({ errors: [{ reason: "userRateLimitExceeded" }] }), "unavailable"],
    [forbidden({ errors: [{ reason: "insufficientFilePermissions" }] }), "failed-precondition"],
    [forbidden({ errors: "rateLimitExceeded" }), "failed-precondition"],
    [forbidden("access_denied"), "failed-precondition"],
    [Response.json(null, { status: 403 }), "failed-precondition"],
    [new Response("<html>", { status: 403 }), "failed-precondition"],
    [consumed, "failed-precondition"],
  ] as const) {
    await assert.rejects(
      verifyFolder(async () => response),
      {
        code,
        message:
          code === "unavailable"
            ? "Google Drive is temporarily unavailable. Retry shortly."
            : /^Drive verification failed/,
        details: { httpStatus: 403 },
      }
    );
  }
});

test("reject a shared, trashed, non-owned or read-only folder", () => {
  const folder = {
    name: "TEFAP Forms",
    mimeType: "application/vnd.google-apps.folder",
    trashed: false,
    ownedByMe: true,
    shared: false,
    capabilities: { canAddChildren: true },
    permissions: [{ type: "user", role: "owner" }],
  };
  checkFolder(folder);
  for (const change of [
    { shared: true },
    { trashed: true },
    { ownedByMe: false },
    { capabilities: {} },
    { permissions: [...folder.permissions, { type: "anyone", role: "reader" }] },
  ]) {
    assert.throws(() => checkFolder({ ...folder, ...change }));
  }
});

test("retry after interrupted upload recognizes only the original private file", async () => {
  const calls: string[] = [];
  const request = async (path: string) => {
    calls.push(path);
    return Response.json({
      appProperties: { submissionId: "abc" },
      parents: ["folder"],
      trashed: false,
      shared: false,
      mimeType: "application/pdf",
      ownedByMe: true,
    });
  };
  await uploadOnce(request, "folder", "file", "abc", "test.pdf", new Uint8Array([1]));
  assert.equal(calls.length, 1);
  await assert.rejects(
    uploadOnce(request, "other", "file", "abc", "test.pdf", new Uint8Array([1]))
  );
  await assert.rejects(
    uploadOnce(request, "folder", "file", "xyz", "test.pdf", new Uint8Array([1]))
  );
});

test("archive renderer uses the saved answer and refuses incomplete or mismatched records", async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const template = await doc.save();
  const form: Pick<TefapForm, "version" | "fields"> = {
    version: 1,
    fields: [
      {
        key: "name",
        type: "text",
        label: "Name",
        required: true,
        order: 1,
        placement: {
          kind: "overlay",
          page: 1,
          x: 10,
          y: 10,
          width: 200,
          height: 25,
          fontSize: 12,
          align: "left",
        },
        prefill: { source: "none" },
      },
    ],
  };
  const record: Pick<TefapSubmission, "formVersion" | "values"> = {
    formVersion: 1,
    values: [{ field: "name", value: "Saved answer" }],
  };
  const bytes = await renderSubmission(template, form, record);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  await assert.rejects(renderSubmission(template, form, { ...record, formVersion: 2 }));
  await assert.rejects(renderSubmission(template, form, { ...record, values: [] }));
  const longAnswer = [{ field: "name", value: "Long name ".repeat(100) }];
  const warned = await renderSubmission(template, form, { ...record, values: longAnswer });
  assert.equal((await PDFDocument.load(warned)).getPageCount(), 1);
});

test("legacy required checkboxes mapped to radio groups use the saved option", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const group = doc.getForm().createRadioGroup("choice");
  group.addOptionToPage("First", page);
  group.addOptionToPage("Second", page);
  const template = await doc.save();
  const fields: TefapForm["fields"] = [
    {
      key: "choice",
      type: "checkbox",
      label: "Choice",
      required: true,
      order: 1,
      placement: { kind: "acroform", pdfFieldName: "choice" },
      prefill: { source: "none" },
    },
  ];
  const bytes = await renderSubmission(
    template,
    { fields, version: 1 },
    {
      formVersion: 1,
      values: [{ field: "choice", value: "First" }],
    }
  );
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});
