import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import type { QueryFilter } from "../types/query-tool-types";

type MockDocSnapshot = { id: string; data: () => Record<string, unknown> };

const mockGetDocs = jest.fn<any, any>();
const mockCollection = jest.fn((..._args: unknown[]) => ({ mocked: "collection" }));
const mockWhere = jest.fn((...args: unknown[]) => ({ mocked: "where", args }));
const mockQuery = jest.fn((...args: unknown[]) => ({ mocked: "query", args }));

jest.mock("../auth/firebaseConfig", () => ({ db: {} }));

jest.mock("../config/dataSources", () => ({
  __esModule: true,
  default: {
    firebase: {
      clientsCollection: "client-profile2",
      calendarCollection: "events",
      clustersCollection: "clusters",
      usersCollection: "users",
    },
  },
}));

const mockGetDoc = jest.fn(async (..._args: unknown[]) => ({
  exists: () => false as boolean,
  data: () => ({} as Record<string, unknown>),
}));

jest.mock("firebase/firestore", () => ({
  collection: (...args: unknown[]) => mockCollection(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  where: (...args: unknown[]) => mockWhere(...args),
  doc: (..._args: unknown[]) => ({ mocked: "doc" }),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  Timestamp: class MockTimestamp {
    static fromDate(date: Date) {
      return { mocked: "timestamp", date };
    }
  },
}));

jest.mock("../utils/lastDeliveryDate", () => ({
  batchGetClientDeliverySummaries: async () => new Map(),
}));

const mockMapClientDocToSpreadsheetBaseRow = (id: string, raw: any) => ({
  id,
  uid: id,
  firstName: raw.firstName ?? "",
  lastName: raw.lastName ?? "",
  // The real mapper runs client dates through normalizeDateStringField, which
  // yields a yyyy-MM-dd string for a Timestamp and "" for anything unreadable.
  dob:
    raw.dob && typeof raw.dob.toDate === "function"
      ? raw.dob.toDate().toISOString().slice(0, 10)
      : (raw.dob ?? ""),
  ward: raw.ward ?? "",
  zipCode: raw.zipCode ?? "",
  tags: raw.tags ?? [],
  deliveryFreq: raw.deliveryFreq ?? "",
  activeStatus: Boolean(raw.activeStatus),
});
jest.mock("./client-service", () => ({
  mapClientDocToSpreadsheetBaseRow: (id: string, raw: any) =>
    mockMapClientDocToSpreadsheetBaseRow(id, raw),
}));

import {
  buildFirestoreConstraints,
  getComputedFilters,
  getFirestoreFilters,
  runClientQuery,
} from "./client-query-service";

const makeFilter = (field: string, operator: string, value: unknown): QueryFilter => ({
  id: field,
  field,
  operator: operator as QueryFilter["operator"],
  value,
});

const createSnapshot = (docs: MockDocSnapshot[]) => ({ docs });

describe("client-query-service", () => {
  beforeEach(() => {
    mockGetDocs.mockReset();
    mockCollection.mockClear();
    mockWhere.mockClear();
    mockQuery.mockClear();
    mockGetDoc.mockReset();
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => ({}) });
  });

  it("builds an activeStatus == true constraint client-side (computed field, not sent to Firestore)", () => {
    const filters = [makeFilter("activeStatus", "==", true)];
    expect(getFirestoreFilters("clients", filters)).toHaveLength(0);
    expect(getComputedFilters("clients", filters)).toHaveLength(1);
    expect(buildFirestoreConstraints("clients", filters)).toHaveLength(0);
  });

  it("builds a native ward constraint and normalizes typed labels", () => {
    const filters = [makeFilter("ward", "==", "Ward 3")];
    buildFirestoreConstraints("clients", filters);
    expect(getFirestoreFilters("clients", filters)).toHaveLength(1);
    expect(getComputedFilters("clients", filters)).toHaveLength(0);
    expect(mockWhere).toHaveBeenCalledWith("ward", "in", ["3", "Ward 3"]);
  });

  it("normalizes ward list filters before querying Firestore", () => {
    const filters = [makeFilter("ward", "in", ["Ward 1", "2"])];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("ward", "in", ["1", "Ward 1", "2", "Ward 2"]);
  });

  it("does not collapse scalar ward filters left with an array value", () => {
    const filters = [makeFilter("ward", "==", ["1", "2"])];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("ward", "in", ["1", "2"]);
  });

  it("preserves non-empty ward values without digits instead of querying an empty string", () => {
    const filters = [makeFilter("ward", "==", "No address")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("ward", "==", "No address");
  });

  it("normalizes ward comparisons on the OR/client-side path", async () => {
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "stored-digit", data: () => ({ ward: "3", zipCode: "10000" }) },
        { id: "stored-label", data: () => ({ ward: "Ward 3", zipCode: "10000" }) },
        { id: "other", data: () => ({ ward: "4", zipCode: "10000" }) },
      ])
    );

    const filters = [
      makeFilter("ward", "==", "Ward 3"),
      { ...makeFilter("zipCode", "==", "20001"), logic: "OR" as const },
    ];

    const result = await runClientQuery("clients", filters);

    expect(result.rows.map((row) => row.id)).toEqual(["stored-digit", "stored-label"]);
  });

  it("builds a tags array-contains constraint", () => {
    const filters = [makeFilter("tags", "array-contains", "Halal")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("tags", "array-contains", "Halal");
  });

  it("builds a total >= constraint", () => {
    const filters = [makeFilter("total", ">=", 3)];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("total", ">=", 3);
  });

  it("converts a numeric option value to a number before querying Firestore", () => {
    const filters = [makeFilter("total", "==", "4")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith("total", "==", 4);
  });

  it("matches phone filters against every supported stored format", async () => {
    const filters = [makeFilter("phone", "==", "(202) 489-8676")];
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "digits", data: () => ({ phone: "2024898676" }) },
        { id: "punctuation", data: () => ({ phone: "202-489-8676" }) },
        { id: "country-code", data: () => ({ phone: "+1 (202) 489-8676" }) },
        { id: "different", data: () => ({ phone: "5713301121" }) },
      ])
    );

    expect(getFirestoreFilters("users", filters)).toHaveLength(0);
    expect(getComputedFilters("users", filters)).toHaveLength(1);
    expect(buildFirestoreConstraints("users", filters)).toHaveLength(0);

    const result = await runClientQuery("users", filters);

    expect(result.rows.map((row) => row.id)).toEqual(["digits", "punctuation", "country-code"]);
    expect(mockWhere).not.toHaveBeenCalled();
  });

  it("normalizes each value in a not-in phone filter", async () => {
    const filters = [
      makeFilter("phone", "not-in", ["(571) 330-1121", "2024898676"]),
    ];
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "excluded-formatted", data: () => ({ phone: "571-330-1121" }) },
        { id: "excluded-digits", data: () => ({ phone: "2024898676" }) },
        { id: "included", data: () => ({ phone: "3015550100" }) },
      ])
    );

    const result = await runClientQuery("users", filters);

    expect(result.rows.map((row) => row.id)).toEqual(["included"]);
  });

  it("keeps role filtering in Firestore while applying phone filtering client-side", () => {
    const filters = [
      makeFilter("role", "==", "Manager"),
      makeFilter("phone", "==", "2024898676"),
    ];

    buildFirestoreConstraints("users", filters);

    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(mockWhere).toHaveBeenCalledWith("role", "==", "Manager");
  });

  it("converts a date-only updatedAt filter into a start-of-day Firestore Timestamp", () => {
    const filters = [makeFilter("updatedAt", ">=", "2024-01-01")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith(
      "updatedAt",
      ">=",
      expect.objectContaining({
        mocked: "timestamp",
        date: new Date(2024, 0, 1, 0, 0, 0, 0),
      })
    );
  });

  it("uses a Date from the picker for timestamp filters", () => {
    const date = new Date(2027, 7, 24);
    const filters = [makeFilter("updatedAt", ">=", date)];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith(
      "updatedAt",
      ">=",
      expect.objectContaining({
        mocked: "timestamp",
        date: new Date(2027, 7, 24, 0, 0, 0, 0),
      })
    );
  });

  it("expands a client date filter from the picker into a whole-day range", () => {
    const filters = [makeFilter("dob", "==", new Date(2027, 7, 24))];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith(
      "dob",
      ">=",
      expect.objectContaining({ date: new Date(2027, 7, 24, 0, 0, 0, 0) })
    );
    expect(mockWhere).toHaveBeenCalledWith(
      "dob",
      "<",
      expect.objectContaining({ date: new Date(2027, 7, 25, 0, 0, 0, 0) })
    );
    expect(mockWhere).toHaveBeenCalledTimes(2);
  });

  it("supports range operators on client dates now that they are timestamps", () => {
    const filters = [makeFilter("startDate", ">=", new Date(2027, 7, 24))];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith(
      "startDate",
      ">=",
      expect.objectContaining({ mocked: "timestamp" })
    );
  });

  // Firestore orders every String above every Timestamp, so a range constraint
  // alone would also return unmigrated string values.
  it("keeps !=/in/not-in off the Firestore query for timestamp fields", () => {
    expect(getFirestoreFilters("clients", [makeFilter("startDate", "!=", "2027-08-24")])).toEqual(
      []
    );
    expect(getComputedFilters("clients", [makeFilter("startDate", "in", ["2027-08-24"])])).toHaveLength(
      1
    );
  });

  it("expands an == timestamp filter into a whole-day range instead of an exact instant", () => {
    const filters = [makeFilter("updatedAt", "==", "2024-01-01")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledWith(
      "updatedAt",
      ">=",
      expect.objectContaining({ date: new Date(2024, 0, 1, 0, 0, 0, 0) })
    );
    expect(mockWhere).toHaveBeenCalledWith(
      "updatedAt",
      "<",
      expect.objectContaining({ date: new Date(2024, 0, 2, 0, 0, 0, 0) })
    );
    expect(mockWhere).toHaveBeenCalledTimes(2);
  });

  it("combines multiple compatible filters into separate where clauses", () => {
    const filters = [makeFilter("ward", "==", "Ward 3"), makeFilter("language", "==", "English")];
    buildFirestoreConstraints("clients", filters);
    expect(mockWhere).toHaveBeenCalledTimes(2);
  });

  it("does not cap the number of results returned", async () => {
    mockGetDocs.mockResolvedValue(createSnapshot([]));
    await runClientQuery("clients", [makeFilter("ward", "==", "Ward 3")]);
    expect(mockQuery).toHaveBeenCalled();
    const queryArgs = mockQuery.mock.calls[0];
    expect(queryArgs.some((arg: any) => arg?.mocked === "limit")).toBe(false);
  });

  it("checks both numbers for reminder calls without assuming legacy phones are landlines", async () => {
    const phone = "2025550100";
    const landline = { phone, phoneType: "Landline" };
    mockGetDocs.mockResolvedValue(createSnapshot([
      { id: "legacy", data: () => ({ phone }) },
      { id: "home", data: () => landline },
      { id: "both", data: () => ({ ...landline, alternativePhone: "2025550101", alternativePhoneType: "Cell" }) },
      { id: "unsure", data: () => ({ ...landline, alternativePhone: "2025550102" }) },
    ]));
    const ids = async (field: string, value: boolean | string) =>
      (await runClientQuery("clients", [makeFilter(field, "==", value)])).rows.map((row) => row.uid);
    expect(await ids("landlineOnly", true)).toEqual(["home"]);
    expect(await ids("hasCellPhone", false)).toEqual(["legacy", "home", "unsure"]);
    expect(await ids("hasUnknownPhoneType", true)).toEqual(["legacy", "unsure"]);
    expect(await ids("alternativePhoneType", "Cell")).toEqual(["both"]);
    expect(await ids("phoneType", "Unknown")).toEqual(["legacy"]);
  });

  it("filters TEFAP Certified on the cert date, not the stored flag", async () => {
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "a", data: () => ({ firstName: "Current", tefapCert: true, tefapCertDate: "2999-09-30" }) },
        // ETL-migrated client: flag stored true, FY26 cert long since lapsed.
        { id: "b", data: () => ({ firstName: "Lapsed", tefapCert: true, tefapCertDate: "2026-03-15" }) },
        { id: "c", data: () => ({ firstName: "None", tefapCert: false }) },
      ])
    );
    expect(buildFirestoreConstraints("clients", [makeFilter("tefapCert", "==", true)])).toEqual([]);

    const certified = await runClientQuery("clients", [makeFilter("tefapCert", "==", true)]);
    expect(certified.rows.map((row) => row.firstName)).toEqual(["Current"]);

    const uncertified = await runClientQuery("clients", [makeFilter("tefapCert", "==", false)]);
    expect(uncertified.rows.map((row) => row.firstName)).toEqual(["Lapsed", "None"]);
  });

  it("applies the computed activeStatus filter to already-fetched rows", async () => {
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "a", data: () => ({ firstName: "Active", activeStatus: true }) },
        { id: "b", data: () => ({ firstName: "Inactive", activeStatus: false }) },
      ])
    );
    const result = await runClientQuery("clients", [makeFilter("activeStatus", "==", true)]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].firstName).toBe("Active");
  });

  // The unmigrated-string guard compensates for a range Firestore actually ran.
  // Under OR logic no constraints are sent, so applying it there would turn the
  // date branch into an AND and silently drop the other branch's matches.
  it("keeps OR matches whose date field never migrated to a Timestamp", async () => {
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        {
          id: "a",
          data: () => ({
            firstName: "Matches the date branch",
            dob: { toDate: () => new Date(Date.UTC(1950, 0, 1)) },
            ward: "Ward 1",
          }),
        },
        {
          id: "b",
          // dob was cleared to null by the backfill; only the ward branch applies.
          data: () => ({ firstName: "Matches the ward branch", dob: null, ward: "Ward 5" }),
        },
        {
          id: "c",
          data: () => ({ firstName: "Matches neither", dob: null, ward: "Ward 2" }),
        },
      ])
    );

    const result = await runClientQuery("clients", [
      makeFilter("dob", "==", "1950-01-01"),
      { ...makeFilter("ward", "==", "Ward 5"), logic: "OR" } as QueryFilter,
    ]);

    expect(result.rows.map((row) => row.firstName)).toEqual([
      "Matches the date branch",
      "Matches the ward branch",
    ]);
  });

  it("preserves every allowlisted client field needed by results and exports", async () => {
    const updatedAt = { seconds: 1786752000, nanoseconds: 0 };
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        {
          id: "client-1",
          data: () => ({
            firstName: "Ada",
            city: "Washington",
            state: "DC",
            quadrant: "NW",
            recurrence: "Monthly",
            total: 4,
            seniors: 1,
            updatedAt,
          }),
        },
      ])
    );

    const result = await runClientQuery("clients", [
      makeFilter("city", "==", "Washington"),
    ]);

    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        city: "Washington",
        state: "DC",
        quadrant: "NW",
        recurrence: "Monthly",
        total: 4,
        seniors: 1,
        updatedAt,
      })
    );
  });

  it("treats deliveries without a status as Scheduled", async () => {
    const filters = [makeFilter("deliveryStatus", "==", "Scheduled")];
    mockGetDocs.mockResolvedValue(
      createSnapshot([
        { id: "normal", data: () => ({ clientName: "Normal delivery" }) },
        {
          id: "restored",
          data: () => ({ clientName: "Restored delivery", deliveryStatus: "Scheduled" }),
        },
        {
          id: "missed",
          data: () => ({ clientName: "Missed delivery", deliveryStatus: "Missed" }),
        },
      ])
    );

    expect(getFirestoreFilters("deliveries", filters)).toHaveLength(0);
    const result = await runClientQuery("deliveries", filters);

    expect(result.rows.map((row) => row.id)).toEqual(["normal", "restored"]);
  });

  it("filters routes by driver after enriching cluster assignments", async () => {
    const filters = [makeFilter("assignedDriverName", "==", "Driver One")];
    mockGetDocs
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "client-1",
            data: () => ({
              clientId: "client-1",
              clientName: "First Client",
              deliveryDate: "2026-08-16",
            }),
          },
          {
            id: "client-2",
            data: () => ({
              clientId: "client-2",
              clientName: "Second Client",
              deliveryDate: "2026-08-16",
            }),
          },
        ])
      )
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "routes-2026-08-16",
            data: () => ({
              date: "2026-08-16",
              clusters: [
                { id: "1", deliveries: ["client-1"], driver: "Driver One" },
                { id: "2", deliveries: ["client-2"], driver: "Driver Two" },
              ],
            }),
          },
        ])
      );

    expect(getFirestoreFilters("deliveries", filters)).toHaveLength(0);

    const result = await runClientQuery("deliveries", filters);

    expect(result.rows.map((row) => row.id)).toEqual(["client-1"]);
    expect(result.rows[0].assignedDriverName).toBe("Driver One");
  });

  it("joins deliveries to the related client and adds joined columns", async () => {
    mockGetDocs.mockResolvedValue(
      createSnapshot([{ id: "evt-1", data: () => ({ clientId: "client-1", clientName: "Jane Doe" }) }])
    );
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ ward: "Ward 3", zipCode: "20001", tags: ["Halal"] }),
    });

    const result = await runClientQuery("deliveries", [
      makeFilter("clientName", "==", "Jane Doe"),
    ]);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]["join.ward"]).toBe("Ward 3");
    expect(result.rows[0]["join.zipCode"]).toBe("20001");
    expect(result.rows[0]["join.tags"]).toEqual(["Halal"]);
  });

  it("only enriches a route from the matching delivery date", async () => {
    mockGetDocs
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "evt-1",
            data: () => ({
              clientId: "client-1",
              clientName: "Jane Doe",
              deliveryDate: new Date("2026-08-15T12:00:00Z"),
            }),
          },
        ])
      )
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "same-day",
            data: () => ({
              date: { toDate: () => new Date("2026-08-15T12:00:00Z") },
              clusters: [{ id: "1", deliveries: ["another-client"] }],
            }),
          },
          {
            id: "previous-day",
            data: () => ({
              date: { toDate: () => new Date("2026-08-14T12:00:00Z") },
              clusters: [{ id: "9", deliveries: ["client-1"], driver: "Wrong Driver", time: "3" }],
            }),
          },
        ])
      );

    const result = await runClientQuery("deliveries", [
      makeFilter("deliveryDate", "==", "2026-08-15"),
    ]);

    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        cluster: undefined,
        assignedDriverName: undefined,
        time: undefined,
      })
    );
  });

  it("applies a driver filter after route assignments are enriched", async () => {
    const filters = [makeFilter("assignedDriverName", "==", "DoorDash")];
    expect(getFirestoreFilters("deliveries", filters)).toHaveLength(0);
    expect(getComputedFilters("deliveries", filters)).toHaveLength(1);

    mockGetDocs
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "evt-1",
            data: () => ({
              clientId: "client-1",
              clientName: "Jane Doe",
              deliveryDate: new Date("2026-08-15T12:00:00Z"),
            }),
          },
        ])
      )
      .mockResolvedValueOnce(
        createSnapshot([
          {
            id: "same-day",
            data: () => ({
              date: { toDate: () => new Date("2026-08-15T12:00:00Z") },
              clusters: [{ id: "2", deliveries: ["client-1"], driver: "DoorDash" }],
            }),
          },
        ])
      );

    const result = await runClientQuery("deliveries", filters);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].assignedDriverName).toBe("DoorDash");
  });

  it("throws a friendly error when Firestore reports a missing index", async () => {
    mockGetDocs.mockRejectedValue(
      Object.assign(new Error("The query requires an index. https://console..."), {
        code: "failed-precondition",
      })
    );
    await expect(
      runClientQuery("clients", [makeFilter("ward", "==", "Ward 3")])
    ).rejects.toThrow(/additional database index/);
  });
});
