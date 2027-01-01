import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import * as basicInfoForm from "./components/BasicInfoForm";
import Profile, {
  extractLeadingHouseNumber,
  isDuplicateClient,
  isDuplicateClientName,
  shouldCheckForDuplicateClient,
} from "./Profile";

const mockGetDoc = jest.fn();
const mockGetDocs = jest.fn();
const mockSetDoc = jest.fn();
const mockRefresh = jest.fn();
const mockUpdateClient = jest.fn();
const mockClearInstanceListeners = jest.fn();
const mockRequireActual = jest.requireActual;
const autocompleteInstances: MockAutocomplete[] = [];
const savedCaseWorker = {
  id: "case-worker-1",
  name: "Case Worker",
  organization: "Test Agency",
  phone: "",
  email: "",
};

const savedProfile = {
  uid: "client-1",
  tefapSubmissionId: "previous-certification",
  tefapCertDate: "2026-09-30",
  firstName: "Test",
  lastName: "Client",
  address: "100 Main Street NW",
  address2: "",
  city: "Washington",
  state: "DC",
  zipCode: "20001",
  email: "",
  dob: "",
  deliveryFreq: "",
  phone: "202-555-0100",
  phoneType: "Cell",
  alternativePhone: "",
  adults: 1,
  children: 0,
  seniors: 0,
  total: 1,
  headOfHousehold: "Adult",
  gender: "Male",
  ethnicity: "",
  language: "English",
  startDate: "07/01/2026",
  endDate: "12/31/2026",
  recurrence: "None",
  tags: [],
  ward: "Ward 1",
  quadrant: "NW",
  coordinates: [38.9, -77.0],
  tefapCert: false,
  referralEntity: {
    id: savedCaseWorker.id,
    name: savedCaseWorker.name,
    organization: savedCaseWorker.organization,
  },
  referredDate: "",
  notes: "",
  lifeChallenges: "",
  lifestyleGoals: "",
  deliveryDetails: {
    deliveryInstructions: "",
    dietaryRestrictions: { foodAllergens: [] },
  },
  physicalAilments: {},
  physicalDisability: {},
  mentalHealthConditions: {},
};

class MockAutocomplete {
  input: HTMLInputElement;
  options?: google.maps.places.AutocompleteOptions;
  place: google.maps.places.PlaceResult = {};
  placeChanged: (() => Promise<void>) | null = null;

  constructor(input: HTMLInputElement, options?: google.maps.places.AutocompleteOptions) {
    this.input = input;
    this.options = options;
    autocompleteInstances.push(this);
  }

  addListener(eventName: string, callback: () => Promise<void>) {
    if (eventName === "place_changed") {
      this.placeChanged = callback;
    }
    return { remove: jest.fn() };
  }

  getPlace() {
    return this.place;
  }
}

jest.mock("firebase/firestore", () => ({
  addDoc: async () => undefined,
  collection: (...args: unknown[]) => ({ kind: "collection", args }),
  doc: (...args: unknown[]) => ({ kind: "doc", args }),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  limit: (...args: unknown[]) => ({ kind: "limit", args }),
  orderBy: (...args: unknown[]) => ({ kind: "orderBy", args }),
  query: (...args: unknown[]) => ({ kind: "query", args }),
  serverTimestamp: () => ({ _methodName: "serverTimestamp" }),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  updateDoc: async () => undefined,
  where: (...args: unknown[]) => ({ kind: "where", args }),
  Timestamp: class {
    toDate() {
      return new Date();
    }
  },
}));

jest.mock("../../auth/firebaseConfig", () => ({
  auth: { currentUser: { getIdToken: async () => "test-token" } },
  db: {},
}));

jest.mock("../../config/apiKeys", () => ({
  googleMapsApiKey: "test-google-maps-key",
}));

jest.mock("../../auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { uid: "staff-user", email: "staff@example.com" },
    name: "Staff Member",
    loading: false,
    userRole: "Admin",
  }),
}));

jest.mock("../../context/ClientDataContext", () => ({
  useClientData: () => ({
    refresh: (...args: unknown[]) => mockRefresh(...args),
    updateClient: (...args: unknown[]) => mockUpdateClient(...args),
  }),
}));

jest.mock("../../services/firebase-storage", () => ({
  getProfileFieldsConfigUrl: async () => "https://test.local/profile-fields.json",
}));

jest.mock("../../services/client-service", () => ({
  clientService: { db: {}, clientsCollection: "clients" },
  normalizeBooleanField: (value: unknown) => Boolean(value),
}));

const mockDeliveryService = {
  getClientDeliveryHistory: async () => ({ pastDeliveries: [], futureDeliveries: [] }),
  getLatestScheduledDateForClient: async () => null,
  getRecurringSeriesSummariesForClient: async () => [],
  getEventsByClientId: async () => [],
  getDailyLimits: async () => [],
  enforceClientEndDate: async () => undefined,
  deleteMissedEventsByClientId: async () => undefined,
};

jest.mock("../../services/delivery-service", () => ({
  __esModule: true,
  default: { getInstance: () => mockDeliveryService },
}));

jest.mock("../../utils/deliveryEventEmitter", () => ({
  deliveryEventEmitter: { subscribe: () => () => undefined },
}));

jest.mock("../Calendar/components/useLimits", () => ({ useLimits: () => [] }));
jest.mock("../../components/CaseWorkerManagementModal", () => () => null);
jest.mock("../../components/PopUp", () => () => null);
jest.mock("../../components/ErrorPopUp", () => () => null);
jest.mock("../Calendar/components/AddDeliveryDialog", () => () => null);
jest.mock("./components/DeliveryInfoForm", () => () => null);
jest.mock("./components/DietaryPreferencesForm", () => () => null);
jest.mock("./components/DeliveryLogForm", () => () => null);
jest.mock("./components/HealthConditionsForm", () => () => null);
jest.mock("./components/HealthCheckbox", () => () => null);
jest.mock("./components/MiscellaneousForm", () => ({
  __esModule: true,
  default: ({ renderField }: any) => renderField("tefapCertDate", "date"),
}));
jest.mock("./components/ProfileHeader", () => () => null);
jest.mock("./Tags/TagManager", () => () => null);

jest.mock("./components/BasicInfoForm", () => ({
  __esModule: true,
  default: ({
    clientProfile,
    renderField,
    addressInputRef,
    handleCaseWorkerChange,
    errors,
    addressError,
  }: any) => (
    <div>
      {renderField("firstName")}
      {renderField("lastName")}
      {renderField("address", "text", addressInputRef)}
      {renderField("address2")}
      {renderField("city")}
      {renderField("state")}
      {renderField("zipCode")}
      {renderField("quadrant", "text")}
      {renderField("ward")}
      {renderField("phone", "text")}
      {renderField("alternativePhone", "text")}
      {renderField("endDate")}
      {renderField("ethnicity")}
      {renderField("language")}
      {renderField("adults")}
      <button
        type="button"
        onClick={() =>
          handleCaseWorkerChange({
            id: "case-worker-1",
            name: "Case Worker",
            organization: "Test Agency",
          })
        }
      >
        Select referral entity
      </button>
      <output data-testid="address-fields">
        {[
          clientProfile.address,
          clientProfile.city,
          clientProfile.state,
          clientProfile.zipCode,
          clientProfile.quadrant,
          clientProfile.ward,
        ].join("|")}
      </output>
      <output data-testid="address-line-2">{clientProfile.address2}</output>
      <output data-testid="phone-fields">
        {[clientProfile.phone, clientProfile.alternativePhone].join("|")}
      </output>
      {errors.referralEntity && <div role="alert">{errors.referralEntity}</div>}
      {addressError && <div data-testid="address-error">{addressError}</div>}
    </div>
  ),
}));

jest.mock("./components/FormField", () => ({
  __esModule: true,
  default: (props: any) => {
    const { fieldPath, value, isEditing, handleChange, addressInputRef } = props;
    if (fieldPath === "tefapCertDate") {
      // The real date input reports MM/DD/YYYY on blur even when nothing changed.
      const { default: FormField } = mockRequireActual("./components/FormField") as any;
      return <FormField {...props} />;
    }
    return isEditing ? (
      <input
        aria-label={fieldPath}
        name={fieldPath}
        ref={fieldPath === "address" ? addressInputRef : undefined}
        value={String(value || "")}
        onChange={handleChange}
      />
    ) : (
      <span>{String(value || "")}</span>
    );
  },
}));

const emptySnapshot = {
  docs: [],
  empty: true,
  forEach: () => undefined,
};

const isZipScopedClientQuery = (reference: unknown): boolean => {
  const queryReference = reference as { kind?: string; args?: unknown[] };
  if (queryReference.kind !== "query") return false;

  const [collectionReference, ...constraints] = queryReference.args || [];
  const collectionArgs = (collectionReference as { args?: unknown[] })?.args || [];
  return (
    collectionArgs.includes("client-profile2") &&
    constraints.some((constraint) => {
      const whereConstraint = constraint as { kind?: string; args?: unknown[] };
      return (
        whereConstraint.kind === "where" &&
        whereConstraint.args?.[0] === "zipCode" &&
        whereConstraint.args?.[1] === "=="
      );
    })
  );
};

describe("isDuplicateClientName", () => {
  it("matches first and last name regardless of casing, spacing, or address", () => {
    expect(
      isDuplicateClientName(
        { firstName: "  TEST ", lastName: "CLIENT" },
        savedProfile.firstName,
        savedProfile.lastName
      )
    ).toBe(true);
  });

  it("requires both first and last name to match", () => {
    expect(
      isDuplicateClientName(
        { firstName: "Other", lastName: savedProfile.lastName },
        savedProfile.firstName,
        savedProfile.lastName
      )
    ).toBe(false);
  });
});

describe("isDuplicateClient", () => {
  const candidate = {
    ...savedProfile,
    uid: "client-2",
    firstName: " TEST ",
    lastName: "CLIENT",
    address: "100 Main St Northwest",
    address2: "",
    quadrant: "Northwest",
  } as any;

  it("matches normalized name, street, apartment, quadrant, and ZIP code", () => {
    expect(isDuplicateClient(candidate, savedProfile as any)).toBe(true);
  });

  it("matches an address that has no DC quadrant", () => {
    const noQuadrantProfile = {
      ...savedProfile,
      address: "5000 River Road",
      quadrant: "",
      zipCode: "20816",
    } as any;

    expect(
      isDuplicateClient(
        { ...noQuadrantProfile, uid: "client-2", address: "5000 River Rd" },
        noQuadrantProfile
      )
    ).toBe(true);
  });

  it.each([
    ["street", { address: "200 Main St NW" }],
    ["apartment", { address2: "Apt 524" }],
    ["quadrant", { address: "100 Main St NE", quadrant: "NE" }],
    ["ZIP code", { zipCode: "20002" }],
  ])("does not match when the %s differs", (_, changes) => {
    expect(isDuplicateClient({ ...candidate, ...changes }, savedProfile as any)).toBe(false);
  });

  it("only rechecks an existing client when its duplicate identity changes", () => {
    expect(shouldCheckForDuplicateClient(savedProfile as any, savedProfile as any, false)).toBe(
      false
    );
    expect(
      shouldCheckForDuplicateClient(
        { ...savedProfile, address: "200 Main Street NW" } as any,
        savedProfile as any,
        false
      )
    ).toBe(true);
    expect(shouldCheckForDuplicateClient(savedProfile as any, null, true)).toBe(true);
  });
});

const caseWorkerSnapshot = {
  docs: [],
  empty: false,
  forEach: (callback: (document: { id: string; data: () => typeof savedCaseWorker }) => void) =>
    callback({ id: savedCaseWorker.id, data: () => savedCaseWorker }),
};

describe("Profile address autocomplete lifecycle", () => {
  beforeEach(() => {
    autocompleteInstances.length = 0;
    mockClearInstanceListeners.mockReset();
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockSetDoc.mockReset();
    mockRefresh.mockReset();
    mockUpdateClient.mockReset();

    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return { exists: () => true, data: () => savedProfile };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });
    mockGetDocs.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args?: unknown[] }).args || [];
      return referenceArgs.includes("referral") ? caseWorkerSnapshot : emptySnapshot;
    });
    mockSetDoc.mockImplementation(async () => undefined);
    mockRefresh.mockImplementation(async () => undefined);

    window.google = {
      maps: {
        places: { Autocomplete: MockAutocomplete },
        event: { clearInstanceListeners: mockClearInstanceListeners },
      },
    } as any;

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("profile-fields.json")) {
        return { ok: true, json: async () => ({ miscellaneousFields: [] }) } as Response;
      }
      if (url.includes("geocode-addresses-endpoint")) {
        return { ok: true, json: async () => ({ coordinates: [[38.91, -77.02]] }) } as Response;
      }
      return {
        ok: true,
        json: async () => ({ features: [{ attributes: { NAME: "Ward 2", WARD: "2" } }] }),
      } as Response;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("requires a referral entity when updating a legacy client without one", async () => {
    const alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);
    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return {
          exists: () => true,
          data: () => ({ ...savedProfile, referralEntity: null }),
        };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    expect((await screen.findByRole("alert")).textContent).toBe("Referral entity is required");
    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining("Referral entity is required"));
    expect(mockSetDoc).not.toHaveBeenCalled();
  });

  it.each([
    ["leaves out an untouched TEFAP date", null],
    ["saves an edited TEFAP date", "2027-09-30"],
  ])("%s after tabbing through its field", async (_name, edited) => {
    const { container } = render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const input = container.querySelector<HTMLInputElement>('input[name="tefapCertDate"]')!;
    expect(input.value).toBe("2026-09-30");
    fireEvent.focus(input);
    if (edited) fireEvent.change(input, { target: { value: edited } });
    fireEvent.blur(input);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledTimes(2));
    const payload = mockSetDoc.mock.calls[0][1] as Record<string, any>;
    if (edited) {
      expect(payload.tefapCertDate.toISOString().slice(0, 10)).toBe(edited);
      expect(payload).toHaveProperty("tefapCert");
    } else {
      expect(payload).not.toHaveProperty("tefapCertDate");
      expect(payload).not.toHaveProperty("tefapCert");
    }
  });

  it("rebinds autocomplete after save and still populates the selected address", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const firstInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));
    expect(autocompleteInstances[0].input).toBe(firstInput);
    expect(autocompleteInstances[0].options).toEqual(
      expect.objectContaining({
        types: ["address"],
        componentRestrictions: { country: "us" },
        bounds: { north: 39.35, south: 38.3, east: -76.7, west: -77.8 },
        strictBounds: true,
      })
    );

    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);
    await waitFor(() => expect(mockSetDoc).toHaveBeenCalled());
    for (const [, payload] of mockSetDoc.mock.calls) {
      expect(payload).not.toHaveProperty("tefapSubmissionId");
      expect(payload).not.toHaveProperty("tefapCertDate");
      expect(payload).not.toHaveProperty("tefapCert");
    }
    expect(mockSetDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        updatedAt: { _methodName: "serverTimestamp" },
        updatedBy: {
          uid: "staff-user",
          name: "Staff Member",
          email: "staff@example.com",
        },
      }),
      { merge: true }
    );
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "address" })).toBeNull());
    expect(mockClearInstanceListeners).toHaveBeenCalledWith(autocompleteInstances[0]);

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const secondInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(2));
    expect(autocompleteInstances[1].input).toBe(secondInput);
    expect(secondInput).not.toBe(firstInput);

    autocompleteInstances[1].place = {
      formatted_address: "1600 Pennsylvania Avenue NW, Washington, DC 20006, USA",
      address_components: [
        { long_name: "1600", short_name: "1600", types: ["street_number"] },
        {
          long_name: "Pennsylvania Avenue Northwest",
          short_name: "Pennsylvania Ave NW",
          types: ["route"],
        },
        { long_name: "Washington", short_name: "Washington", types: ["locality"] },
        {
          long_name: "District of Columbia",
          short_name: "DC",
          types: ["administrative_area_level_1"],
        },
        { long_name: "20006", short_name: "20006", types: ["postal_code"] },
        { long_name: "suite 270", short_name: "suite 270", types: ["subpremise"] },
      ],
    } as google.maps.places.PlaceResult;

    await act(async () => {
      await autocompleteInstances[1].placeChanged?.();
    });

    expect(screen.getByTestId("address-fields").textContent).toBe(
      "1600 Pennsylvania Avenue NW|Washington|DC|20006|NW|2"
    );
    expect(screen.getByTestId("address-line-2").textContent).toBe("Suite 270");
  });

  it("does not restore a legacy client tag to the master tag list on save", async () => {
    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return {
          exists: () => true,
          data: () => ({ ...savedProfile, tags: ["HFA"] }),
        };
      }
      if (documentId === "oGuiR2dQQeOBXHCkhDeX") {
        return {
          exists: () => true,
          data: () => ({ tags: ["Saturday Delivery", "TEFAPOnFile"] }),
        };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });

    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() =>
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        { tags: ["Saturday Delivery", "TEFAPOnFile"] },
        { merge: true }
      )
    );
    const masterTagWrites = mockSetDoc.mock.calls.filter(([reference]) => {
      const args = (reference as { args?: unknown[] }).args || [];
      return args.includes("tags");
    });
    expect(masterTagWrites).toHaveLength(1);
    expect(masterTagWrites[0][1]).toEqual({
      tags: ["Saturday Delivery", "TEFAPOnFile"],
    });
  });

  it("leaves manually entered address lines unchanged when saving", async () => {
    const profileWithAddressDetails = {
      ...savedProfile,
      address2: "Building B\nRear entrance",
    };
    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return { exists: () => true, data: () => profileWithAddressDetails };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const addressInput = await screen.findByRole("textbox", { name: "address" });
    fireEvent.change(addressInput, {
      target: { name: "address", value: "100 Main Street, Apt 4" },
    });
    fireEvent.blur(addressInput);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          address: "100 Main Street, Apt 4",
          address2: "Building B\nRear entrance",
        }),
        { merge: true }
      );
    });
  });

  it("allows other edits when an existing client already has a duplicate", async () => {
    const duplicateClientDoc = {
      id: "client-2",
      data: () => ({
        ...savedProfile,
        uid: "client-2",
        address: "100 Main St Northwest",
        quadrant: "Northwest",
      }),
    };
    mockGetDocs.mockImplementation(async (reference: unknown) => {
      return isZipScopedClientQuery(reference)
        ? { ...emptySnapshot, docs: [duplicateClientDoc], empty: false }
        : emptySnapshot;
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "phone" }), {
      target: { name: "phone", value: "202-555-0199" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => expect(mockSetDoc).toHaveBeenCalled());
    expect(screen.queryByRole("dialog", { name: "Duplicate Client Detected" })).toBeNull();
    expect(mockGetDocs.mock.calls.some(([reference]) => isZipScopedClientQuery(reference))).toBe(
      false
    );
  });

  it("blocks an existing client from changing into another client's identity", async () => {
    const duplicateClientDoc = {
      id: "client-2",
      data: () => ({
        ...savedProfile,
        uid: "client-2",
        address: "200 Main St Northwest",
        quadrant: "Northwest",
      }),
    };
    mockGetDocs.mockImplementation(async (reference: unknown) =>
      isZipScopedClientQuery(reference)
        ? { ...emptySnapshot, docs: [duplicateClientDoc], empty: false }
        : emptySnapshot
    );

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "address" }), {
      target: { name: "address", value: "200 Main Street NW" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    const dialog = await screen.findByRole("dialog", { name: "Duplicate Client Detected" });
    expect(within(dialog).getByText("Test Client")).toBeTruthy();
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockGetDocs.mock.calls.some(([reference]) => isZipScopedClientQuery(reference))).toBe(
      true
    );
  });

  it("blocks creation when apartment formats and quadrant normalize to an existing client", async () => {
    const duplicateClientDoc = {
      id: "existing-client",
      data: () => ({
        ...savedProfile,
        uid: "existing-client",
        firstName: "New",
        lastName: "Person",
        address: "123 New Address Northwest Apartment #524",
        address2: "",
        quadrant: "Northwest",
      }),
    };
    mockGetDocs.mockImplementation(async (reference: unknown) => {
      return isZipScopedClientQuery(reference)
        ? { ...emptySnapshot, docs: [duplicateClientDoc], empty: false }
        : emptySnapshot;
    });

    render(
      <MemoryRouter
        initialEntries={["/profile"]}
      >
        <Routes>
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    const requiredFields: Record<string, string> = {
      firstName: "New",
      lastName: "Person",
      address: "123 New Address NW",
      address2: "Unit 524",
      city: "Washington",
      state: "DC",
      zipCode: "20001",
      phone: "202-555-0199",
      endDate: "12/31/2026",
      adults: "1",
    };
    for (const [name, value] of Object.entries(requiredFields)) {
      fireEvent.change(screen.getByRole("textbox", { name }), {
        target: { name, value },
      });
    }
    fireEvent.change(screen.getByPlaceholderText("Enter ethnicity"), {
      target: { name: "ethnicity", value: "Not specified" },
    });
    fireEvent.change(screen.getByPlaceholderText("Enter language"), {
      target: { name: "language", value: "English" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Select referral entity" }));
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    const dialog = await screen.findByRole("dialog", { name: "Duplicate Client Detected" });
    expect(within(dialog).getByText("This client already exists. Duplicate records cannot be saved.")).toBeTruthy();
    expect(within(dialog).getByText("New Person")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "123 New Address NW Apartment #524, Washington, DC 20001"
      )
    ).toBeTruthy();
    expect(within(dialog).queryByText("NW")).toBeNull();
    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save Anyway" })).toBeNull();
    expect(mockGetDocs.mock.calls.some(([reference]) => isZipScopedClientQuery(reference))).toBe(
      true
    );
  }, 10000);

  it("shows the quadrant derived from the address while it is being edited", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);

    expect(
      ((await screen.findByRole("textbox", { name: "quadrant" })) as HTMLInputElement).value
    ).toBe("NW");

    fireEvent.change(screen.getByRole("textbox", { name: "address" }), {
      target: { name: "address", value: "250 Elm Street SE" },
    });

    expect(
      (screen.getByRole("textbox", { name: "quadrant" }) as HTMLInputElement).value
    ).toBe("SE");
  });

  it("keeps the stored quadrant when the edited address has no quadrant token", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);

    fireEvent.change(await screen.findByRole("textbox", { name: "address" }), {
      target: { name: "address", value: "250 Elm Street" },
    });

    expect(
      (screen.getByRole("textbox", { name: "quadrant" }) as HTMLInputElement).value
    ).toBe("NW");
  });

  it("saves both real phone selectors and keeps a classification through a corrected typo", async () => {
    const actual = jest.requireActual("./components/BasicInfoForm") as typeof basicInfoForm;
    jest.spyOn(basicInfoForm, "default").mockImplementation(actual.default);
    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const primary = await screen.findByRole("textbox", { name: "phone" });
    const primaryType = screen.getByLabelText("Primary phone type");
    const alternative = screen.getByRole("textbox", { name: "alternativePhone" });
    const alternativeType = screen.getByLabelText("Alternative phone type");

    fireEvent.change(primary, { target: { value: "202-555-01009" } });
    fireEvent.change(primary, { target: { value: "(202) 555-0100" } });
    expect(primaryType).toHaveProperty("value", "Cell");
    fireEvent.change(primaryType, { target: { value: "Landline" } });
    fireEvent.change(alternative, { target: { value: "202-555-012" } });
    expect(alternativeType).toHaveProperty("disabled", true);
    fireEvent.change(alternative, { target: { value: "202-555-0123" } });
    expect(alternativeType).toHaveProperty("disabled", false);
    fireEvent.change(alternativeType, { target: { value: "Cell" } });
    fireEvent.change(alternative, { target: { value: "202-555-012" } });
    fireEvent.change(alternative, { target: { value: "202-555-0123" } });

    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);
    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        phone: "(202) 555-0100",
        phoneType: "Landline",
        alternativePhone: "(202) 555-0123",
        alternativePhoneType: "Cell",
      }),
      { merge: true }
    ));
  });

  it("formats profile phone numbers when saving while accepting allowed input formats", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "phone" }), {
      target: { name: "phone", value: "202.555.010" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "phone" }), {
      target: { name: "phone", value: "202.555.0101" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "alternativePhone" }), {
      target: { name: "alternativePhone", value: "+1 202-555-0102" },
    });

    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          phone: "(202) 555-0101",
          phoneType: "Unknown",
          alternativePhone: "(202) 555-0102",
        }),
        { merge: true }
      );
    });
  });

  it("removes invisible pasted characters from phone fields before display and save", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "phone" }), {
      target: { name: "phone", value: "202\u200B.555\u200E.0101\u2060" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "alternativePhone" }), {
      target: { name: "alternativePhone", value: "+1\u00A0202-555-0102\uFEFF" },
    });

    expect((screen.getByRole("textbox", { name: "phone" }) as HTMLInputElement).value).toBe(
      "202.555.0101"
    );
    expect(
      (screen.getByRole("textbox", { name: "alternativePhone" }) as HTMLInputElement).value
    ).toBe("+1 202-555-0102");

    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          phone: "(202) 555-0101",
          alternativePhone: "(202) 555-0102",
        }),
        { merge: true }
      );
    });
  });

  it("keeps visible invalid characters and blocks the save", async () => {
    const alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "alternativePhone" }), {
      target: { name: "alternativePhone", value: "call 202/555/0102" },
    });

    expect(
      (screen.getByRole("textbox", { name: "alternativePhone" }) as HTMLInputElement).value
    ).toBe("call 202/555/0102");
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining("invalid format"));
    });
    expect(mockSetDoc).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  it("clears an existing invisible-only alternative phone on save", async () => {
    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return {
          exists: () => true,
          data: () => ({ ...savedProfile, alternativePhone: "\u200B\u2060" }),
        };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ alternativePhone: "" }),
        { merge: true }
      );
    });
  });

  it("synchronizes a conflicting stored quadrant from the street before saving", async () => {
    mockGetDoc.mockImplementation(async (reference: unknown) => {
      const referenceArgs = (reference as { args: unknown[] }).args;
      const documentId = referenceArgs[referenceArgs.length - 1];
      if (documentId === "client-1") {
        return {
          exists: () => true,
          data: () => ({ ...savedProfile, quadrant: "SW" }),
        };
      }
      return { exists: () => true, data: () => ({ tags: [] }) };
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ quadrant: "NW", ward: "2" }),
        { merge: true }
      );
    });
  });

  it("rejects unsupported international phone prefixes before saving", async () => {
    const alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "phone" }), {
      target: { name: "phone", value: "+91 202-555-0101" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining("invalid format"));
    });
    expect(mockSetDoc).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  it("does not erase location data when geocoding fails during save", async () => {
    const alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);
    jest.mocked(global.fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("profile-fields.json")) {
        return { ok: true, json: async () => ({ miscellaneousFields: [] }) } as Response;
      }
      if (url.includes("geocode-addresses-endpoint")) {
        return { ok: true, json: async () => ({ coordinates: [[0, -77.02]] }) } as Response;
      }
      return { ok: true, json: async () => ({ features: [] }) } as Response;
    });

    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    fireEvent.change(await screen.findByRole("textbox", { name: "address" }), {
      target: { name: "address", value: "200 Valid Street" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining("profile was not saved"));
    });
    expect(mockSetDoc).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });

  it("standardizes Google Places dropdown direction words to DC quadrant abbreviations", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    const container = document.createElement("div");
    container.className = "pac-container";
    const item = document.createElement("div");
    item.className = "pac-item";
    item.textContent = "1600 Pennsylvania Avenue Northwest, Washington, DC";
    container.appendChild(item);

    await act(async () => {
      document.body.appendChild(container);
    });

    await waitFor(() => {
      expect(item.textContent).toBe("1600 Pennsylvania Avenue NW, Washington, DC");
    });

    document.body.removeChild(container);
  });

  it("stores quadrant abbreviation when neighborhood includes non-quadrant text", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    autocompleteInstances[0].place = {
      formatted_address: "1738 Massachusetts Avenue Southeast, Washington, DC 20003, USA",
      address_components: [
        { long_name: "1738", short_name: "1738", types: ["street_number"] },
        {
          long_name: "Massachusetts Avenue Southeast",
          short_name: "Massachusetts Ave SE",
          types: ["route"],
        },
        {
          long_name: "Barney Circle Southeast",
          short_name: "Barney Circle Southeast",
          types: ["neighborhood"],
        },
        { long_name: "Washington", short_name: "Washington", types: ["locality"] },
        {
          long_name: "District of Columbia",
          short_name: "DC",
          types: ["administrative_area_level_1"],
        },
        { long_name: "20003", short_name: "20003", types: ["postal_code"] },
      ],
    } as google.maps.places.PlaceResult;

    await act(async () => {
      await autocompleteInstances[0].placeChanged?.();
    });

    expect(screen.getByTestId("address-fields").textContent).toBe(
      "1738 Massachusetts Avenue SE|Washington|DC|20003|SE|2"
    );
  });

  it("normalizes autocomplete quadrants to NW/NE/SW/SE across direction variants", async () => {
    render(
      <MemoryRouter
        initialEntries={["/profile/client-1"]}
      >
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");

    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    const cases = [
      {
        streetNumber: "1",
        zip: "20001",
        route: "First Street Northwest",
        neighborhood: "Barney Circle Northwest",
        formattedAddress: "1 First Street Northwest, Washington, DC 20001, USA",
        expectedAddress: "1 First Street NW|Washington|DC|20001|NW|2",
      },
      {
        streetNumber: "2",
        zip: "20002",
        route: "Second Street Northeast",
        neighborhood: "Barney Circle Northeast",
        formattedAddress: "2 Second Street Northeast, Washington, DC 20002, USA",
        expectedAddress: "2 Second Street NE|Washington|DC|20002|NE|2",
      },
      {
        streetNumber: "3",
        zip: "20024",
        route: "Third Street Southwest",
        neighborhood: "Barney Circle Southwest",
        formattedAddress: "3 Third Street Southwest, Washington, DC 20024, USA",
        expectedAddress: "3 Third Street SW|Washington|DC|20024|SW|2",
      },
      {
        streetNumber: "1738",
        zip: "20003",
        route: "Massachusetts Avenue Southeast",
        neighborhood: "Barney Circle Southeast",
        formattedAddress: "1738 Massachusetts Avenue Southeast, Washington, DC 20003, USA",
        expectedAddress: "1738 Massachusetts Avenue SE|Washington|DC|20003|SE|2",
      },
    ];

    for (const entry of cases) {
      autocompleteInstances[0].place = {
        formatted_address: entry.formattedAddress,
        address_components: [
          {
            long_name: entry.streetNumber,
            short_name: entry.streetNumber,
            types: ["street_number"],
          },
          {
            long_name: entry.route,
            short_name: entry.route,
            types: ["route"],
          },
          {
            long_name: entry.neighborhood,
            short_name: entry.neighborhood,
            types: ["neighborhood"],
          },
          { long_name: "Washington", short_name: "Washington", types: ["locality"] },
          {
            long_name: "District of Columbia",
            short_name: "DC",
            types: ["administrative_area_level_1"],
          },
          {
            long_name: entry.zip,
            short_name: entry.zip,
            types: ["postal_code"],
          },
        ],
      } as google.maps.places.PlaceResult;

      await act(async () => {
        await autocompleteInstances[0].placeChanged?.();
      });

      expect(screen.getByTestId("address-fields").textContent).toBe(entry.expectedAddress);
    }
  });

  const streetOnlyPlace = {
    formatted_address: "Mitchell Street Northeast, Washington, DC 20002, USA",
    address_components: [
      {
        long_name: "Mitchell Street Northeast",
        short_name: "Mitchell St NE",
        types: ["route"],
      },
      { long_name: "Washington", short_name: "Washington", types: ["locality"] },
      {
        long_name: "District of Columbia",
        short_name: "DC",
        types: ["administrative_area_level_1"],
      },
      { long_name: "20002", short_name: "20002", types: ["postal_code"] },
    ],
  } as google.maps.places.PlaceResult;

  it("keeps the typed house number when the selected suggestion has no street_number", async () => {
    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const addressInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    fireEvent.change(addressInput, { target: { name: "address", value: "1234 Mitchell" } });
    autocompleteInstances[0].place = streetOnlyPlace;
    await act(async () => {
      await autocompleteInstances[0].placeChanged?.();
    });

    expect(screen.getByTestId("address-fields").textContent).toBe(
      "1234 Mitchell Street NE|Washington|DC|20002|NE|2"
    );
    expect(screen.queryByTestId("address-error")).toBeNull();
  });

  it("flags a street-only selection when no house number was typed", async () => {
    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const addressInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    fireEvent.change(addressInput, { target: { name: "address", value: "Mitchell" } });
    autocompleteInstances[0].place = streetOnlyPlace;
    await act(async () => {
      await autocompleteInstances[0].placeChanged?.();
    });

    expect(screen.getByTestId("address-fields").textContent).toBe(
      "Mitchell Street NE|Washington|DC|20002|NE|2"
    );
    expect(screen.getByTestId("address-error").textContent).toMatch(/no house number/i);

    // Typing the number clears the error.
    fireEvent.change(addressInput, {
      target: { name: "address", value: "1234 Mitchell Street NE" },
    });
    expect(screen.queryByTestId("address-error")).toBeNull();
  });

  it("keeps the error until a house number is typed and blocks saving without one", async () => {
    const alertSpy = jest.spyOn(window, "alert").mockImplementation(() => undefined);
    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const addressInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    fireEvent.change(addressInput, { target: { name: "address", value: "Mitchell" } });
    autocompleteInstances[0].place = streetOnlyPlace;
    await act(async () => {
      await autocompleteInstances[0].placeChanged?.();
    });

    // A keystroke that adds no house number keeps the error.
    fireEvent.change(addressInput, {
      target: { name: "address", value: "Mitchell Street NE " },
    });
    expect(screen.getByTestId("address-error").textContent).toMatch(/no house number/i);

    fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(expect.stringMatching(/no house number/i))
    );
    expect(mockSetDoc).not.toHaveBeenCalled();
  });

  it("ignores a selection whose ward lookup finishes after the user typed", async () => {
    let releaseGeocode: () => void = () => undefined;
    const geocodeHeld = new Promise<void>((resolve) => {
      releaseGeocode = resolve;
    });
    const baseFetch = global.fetch;
    let holdNextGeocode = false;
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (holdNextGeocode && String(input).includes("geocode-addresses-endpoint")) {
        holdNextGeocode = false;
        await geocodeHeld;
      }
      return baseFetch(input, init);
    }) as typeof fetch;

    render(
      <MemoryRouter initialEntries={["/profile/client-1"]}>
        <Routes>
          <Route path="/profile/:clientId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("100 Main Street NW");
    fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);
    const addressInput = await screen.findByRole("textbox", { name: "address" });
    await waitFor(() => expect(autocompleteInstances).toHaveLength(1));

    fireEvent.change(addressInput, { target: { name: "address", value: "Mitchell" } });
    autocompleteInstances[0].place = streetOnlyPlace;
    holdNextGeocode = true;
    let selection: Promise<void> | undefined;
    act(() => {
      selection = autocompleteInstances[0].placeChanged?.();
    });

    // The user types the number while the selection's ward lookup is still running.
    fireEvent.change(addressInput, {
      target: { name: "address", value: "1234 Mitchell Street NE" },
    });

    await act(async () => {
      releaseGeocode();
      await selection;
    });

    expect((addressInput as HTMLInputElement).value).toBe("1234 Mitchell Street NE");
    expect(screen.queryByTestId("address-error")).toBeNull();
  });
});

describe("extractLeadingHouseNumber", () => {
  it.each([
    ["1234 Mitchell", "1234"],
    ["  1234A Mitchell St", "1234A"],
    ["12-14 Main St", "12-14"],
    // Known limitation: a bare street number is read as a house number. "14th St NW"
    // is fine, but "14 St NW" + a "14th Street NW" suggestion saves "14 14th Street NW".
    ["14 St NW", "14"],
    ["14th St NW", ""],
    ["1234", ""],
    ["Mitchell St", ""],
    ["", ""],
  ])("%p -> %p", (input, expected) => {
    expect(extractLeadingHouseNumber(input)).toBe(expected);
  });
});
