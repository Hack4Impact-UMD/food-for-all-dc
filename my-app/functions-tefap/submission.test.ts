import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { Firestore, Timestamp } from "firebase-admin/firestore";
import { saveSubmission } from "./submission";

type Data = Record<string, any>;
let docs: Map<string, Data>;

// Just enough of Firestore for one save.
const snapshot = (path: string) => {
  const data = docs.get(path);
  return {
    id: path.split("/")[1],
    ref: { path },
    data: () => data,
    get: (key: string) => data?.[key],
  };
};
const write = (ref: { path: string }, data: Data) =>
  docs.set(ref.path, { ...data, submittedAt: Timestamp.now() });
const db = {
  collection: (name: string) => ({
    doc: (id: string) => ({ id, path: `${name}/${id}` }),
    where: (field: string, _op: string, value: unknown) => ({
      matching: () =>
        [...docs.keys()]
          .filter((path) => path.startsWith(`${name}/`) && docs.get(path)?.[field] === value)
          .map(snapshot),
    }),
  }),
  runTransaction: (run: (tx: unknown) => unknown) =>
    run({
      get: async (target: { path: string; matching?: () => unknown[] }) =>
        target.matching ? { docs: target.matching() } : snapshot(target.path),
      set: write,
      create: write,
      delete: (ref: { path: string }) => docs.delete(ref.path),
    }),
} as unknown as Firestore;

const template = (effectiveTo: string) =>
  docs.set("tefapForms/form", {
    name: "TEFAP",
    status: "active",
    version: 1,
    storagePath: "tefap-forms/form/blank.pdf",
    effectiveTo,
  });
const today = (day: string) => mock.timers.setTime(Date.parse(`${day}T16:00:00Z`));
const save = (certExpiresOn: string, value = "answer") =>
  saveSubmission(db, "staff", {
    clientId: "client",
    clientName: "Jordan Lee",
    formId: "form",
    formName: "TEFAP",
    formVersion: 1,
    values: [{ field: "size", value }],
    submittedBy: { uid: "staff", name: "Staff", email: "" },
    certExpiresOn,
  });
const saved = () =>
  [...docs]
    .filter(([path]) => path.startsWith("tefapSubmissions/"))
    .map(([, data]) => [data.templateYear, data.certExpiresOn, data.values[0].value]);
const outdatedTemplate = {
  code: "failed-precondition",
  message: /update the template's expiry date to the end of the new fiscal year/,
};

beforeEach(() => {
  docs = new Map();
  mock.timers.enable({ apis: ["Date"] });
});
afterEach(() => mock.timers.reset());

test("an expired template cannot replace last year's form with a renewal", async () => {
  template("2027-09-30");
  today("2027-03-01");
  await save("2027-09-30", "FY27");
  today("2027-10-05");
  const before = new Map(docs);
  // Later in the same calendar year is already the next fiscal year.
  for (const expiry of ["2028-09-30", "2027-10-31"]) {
    await assert.rejects(save(expiry, "FY28"), outdatedTemplate);
  }
  assert.deepEqual(docs, before);

  template("2028-09-30");
  await save("2028-09-30", "FY28");
  assert.deepEqual(saved(), [
    [2027, "2027-09-30", "FY27"],
    [2028, "2028-09-30", "FY28"],
  ]);
});

test("an undated template cannot certify for the coming year in September", async () => {
  template("");
  today("2027-03-01");
  await save("2027-09-30", "FY27");
  today("2027-09-20");
  const before = new Map(docs);
  await assert.rejects(save("2028-09-30", "FY28"), outdatedTemplate);
  assert.deepEqual(docs, before);

  today("2027-10-01");
  await save("2028-09-30", "FY28");
  assert.deepEqual(saved(), [
    [2027, "2027-09-30", "FY27"],
    [2028, "2028-09-30", "FY28"],
  ]);
});

test("default, corrected, early and shortened certifications still save", async () => {
  for (const [day, effectiveTo, expiry, year] of [
    ["2027-03-01", "2027-09-30", "2027-09-30", 2027],
    ["2027-03-01", "", "2027-09-30", 2027],
    ["2027-12-31", "", "2028-09-30", 2028],
    // Early renewal on next year's template.
    ["2027-08-15", "2028-09-30", "2028-09-30", 2028],
    // Correcting last year's answers without extending the certification.
    ["2027-10-05", "2027-09-30", "2027-09-30", 2027],
    ["2027-03-01", "2027-09-30", "2027-06-30", 2027],
    // Templates may expire on any date; their own default must always save.
    ["2027-03-01", "2027-06-30", "2027-09-30", 2027],
    ["2027-03-01", "2027-12-31", "2027-12-31", 2027],
  ] as const) {
    docs = new Map();
    template(effectiveTo);
    today(day);
    await save(expiry);
    assert.deepEqual(saved(), [[year, expiry, "answer"]], `${day} ${effectiveTo} ${expiry}`);
  }
});
