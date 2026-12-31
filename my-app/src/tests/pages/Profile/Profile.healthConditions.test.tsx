import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Profile from "../../../pages/Profile/Profile";
import { deliveryDate } from "../../../utils/deliveryDate";

const mockGetDoc = jest.fn();
const mockGetDocs = jest.fn();
const mockSetDoc = jest.fn();

const today = deliveryDate.today();

const savedProfile = {
  uid: "client-1",
  firstName: "Belen",
  lastName: "A",
  address: "100 Main Street NW",
  address2: "",
  city: "Washington",
  state: "DC",
  zipCode: "20001",
  email: "",
  dob: "",
  phone: "202-555-0100",
  alternativePhone: "",
  adults: 1,
  children: 0,
  seniors: 0,
  total: 1,
  headOfHousehold: "Adult",
  gender: "Female",
  ethnicity: "Other",
  language: "English",
  startDate: today.minus({ months: 6 }).toFormat("MM/dd/yyyy"),
  endDate: today.plus({ years: 1 }).toFormat("MM/dd/yyyy"),
  recurrence: "Weekly",
  tags: [],
  ward: "Ward 2",
  quadrant: "NW",
  coordinates: [38.9, -77.0],
  tefapCert: false,
  referralEntity: { id: "case-worker-1", name: "CW", organization: "Org" },
  referredDate: "",
  notes: "",
  lifeChallenges: "",
  lifestyleGoals: "",
  deliveryDetails: { deliveryInstructions: "", dietaryRestrictions: { foodAllergens: [] } },
  physicalAilments: { other: true, otherText: "Saved ailment" },
  physicalDisability: { other: true, otherText: "Saved disability" },
  mentalHealthConditions: { other: true, otherText: "Saved condition" },
};

type HealthField = "physicalAilments" | "physicalDisability" | "mentalHealthConditions";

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

jest.mock("../../../auth/firebaseConfig", () => ({
  auth: { currentUser: { getIdToken: async () => "test-token" } },
  db: {},
}));
jest.mock("../../../config/apiKeys", () => ({ googleMapsApiKey: "test-google-maps-key" }));
jest.mock("../../../auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { uid: "staff-user", email: "staff@example.com" },
    name: "Staff Member",
    loading: false,
    userRole: "Admin",
  }),
}));
jest.mock("../../../context/ClientDataContext", () => ({
  useClientData: () => ({ refresh: async () => undefined, updateClient: async () => undefined }),
}));
jest.mock("../../../services/firebase-storage", () => ({
  getProfileFieldsConfigUrl: async () => "https://test.local/profile-fields.json",
}));
jest.mock("../../../services/client-service", () => ({
  clientService: { db: {}, clientsCollection: "clients" },
  normalizeBooleanField: (value: unknown) => Boolean(value),
}));
jest.mock("../../../services/delivery-service", () => {
  const instance = {
    getClientDeliveryHistory: async () => ({ pastDeliveries: [], futureDeliveries: [] }),
    getLatestScheduledDateForClient: async () => null,
    getRecurringSeriesSummariesForClient: async () => [],
    getEventsByClientId: async () => [],
    getDailyLimits: async () => [],
    enforceClientEndDate: async () => undefined,
    deleteMissedEventsByClientId: async () => undefined,
  };
  const DeliveryService = { getInstance: () => instance };
  return { __esModule: true, default: DeliveryService, DeliveryService };
});
jest.mock("../../../utils/deliveryEventEmitter", () => ({
  deliveryEventEmitter: { subscribe: () => () => undefined },
}));
jest.mock("../../../pages/Calendar/components/useLimits", () => ({ useLimits: () => [] }));
jest.mock("../../../components/CaseWorkerManagementModal", () => () => null);
jest.mock("../../../pages/Calendar/components/AddDeliveryDialog", () => () => null);
jest.mock("../../../pages/Profile/components/BasicInfoForm", () => () => null);
jest.mock("../../../pages/Profile/components/DeliveryInfoForm", () => () => null);
jest.mock("../../../pages/Profile/components/DeliveryLogForm", () => () => null);
jest.mock("../../../pages/Profile/components/DietaryPreferencesForm", () => () => null);
jest.mock("../../../pages/Profile/components/MiscellaneousForm", () => () => null);
jest.mock("../../../pages/Profile/components/ProfileHeader", () => () => null);
jest.mock("../../../pages/Profile/Tags/TagManager", () => () => null);

describe("Health Conditions 'Other' text boxes", () => {
  const originalFetch = global.fetch;
  const originalGoogle = window.google;

  beforeEach(() => {
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockSetDoc.mockReset();
    mockGetDoc.mockImplementation(async (reference: any) => {
      const id = reference.args[reference.args.length - 1];
      return {
        exists: () => true,
        data: () => (id === "client-1" ? savedProfile : { tags: [] }),
      };
    });
    mockGetDocs.mockImplementation(async () => ({
      docs: [],
      empty: true,
      forEach: () => undefined,
    }));
    mockSetDoc.mockImplementation(async () => undefined);
    window.google = {
      maps: {
        places: {
          Autocomplete: class {
            addListener() {
              return { remove: () => undefined };
            }
          },
        },
        event: { clearInstanceListeners: () => undefined },
      },
    } as any;
    global.fetch = jest.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("profile-fields.json"))
        return { ok: true, json: async () => ({ miscellaneousFields: [] }) } as Response;
      if (url.includes("geocode-addresses-endpoint"))
        return { ok: true, json: async () => ({ coordinates: [[38.91, -77.02]] }) } as Response;
      return {
        ok: true,
        json: async () => ({ features: [{ attributes: { NAME: "Ward 2", WARD: "2" } }] }),
      } as Response;
    }) as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.google = originalGoogle;
  });

  // Behavior contract: a multiline field reports type "textarea", not "text", so each handler must
  // accept it or everything typed is silently dropped.
  it.each([
    ["physicalAilments", "Please specify other physical ailments"],
    ["physicalDisability", "Please specify other physical disabilities"],
    ["mentalHealthConditions", "Please specify other mental health conditions"],
  ])(
    "saves and displays multi-line text typed into %s",
    async (field: HealthField, placeholder: string) => {
      const typedText = "First line of a long explanation\nSecond line";
      render(
        <MemoryRouter initialEntries={["/profile/client-1"]}>
          <Routes>
            <Route path="/profile/:clientId" element={<Profile />} />
          </Routes>
        </MemoryRouter>
      );

      await screen.findByText(savedProfile[field].otherText);
      fireEvent.click(screen.getAllByTestId("EditIcon")[0].closest("button")!);

      const textBox = screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement;
      expect(textBox.type).toBe("textarea");
      expect(textBox.value).toBe(savedProfile[field].otherText);

      fireEvent.change(textBox, { target: { value: typedText } });
      expect(textBox.value).toBe(typedText);

      fireEvent.click(screen.getAllByRole("button", { name: "save" })[0]);

      await waitFor(() => expect(mockSetDoc).toHaveBeenCalled());
      const savedClient = mockSetDoc.mock.calls
        .map(([, data]) => data as any)
        .find((data) => data?.[field]);
      expect(savedClient[field]).toEqual({ other: true, otherText: typedText });

      // Back in read-only mode the line breaks are kept, not collapsed into one line.
      await waitFor(() => expect(screen.queryByPlaceholderText(placeholder)).toBeNull());
      const displayed = screen.getByText(/First line of a long explanation/);
      expect(displayed.textContent).toBe(typedText);
      expect(window.getComputedStyle(displayed).whiteSpace).toBe("pre-wrap");
    }
  );
});
