import { auth, db } from "../auth/firebaseConfig";
import { phoneTypeFor } from "../utils/clientPhone";
import { ClientProfile } from "../types";
import type { RowData } from "../components/Spreadsheet/export";
import { LatLngTuple } from "leaflet";
import { retry } from "../utils/retry";
import { ServiceError, formatServiceError } from "../utils/serviceError";
import { computeClientActiveStatus } from "../utils/clientStatus";
import { deliveryDate } from "../utils/deliveryDate";
import { normalizeClientDatesForRead, normalizeClientDatesForWrite } from "../utils/clientDate";
import { toDateOrNull } from "../utils/dates";
import {
  batchGetClientDeliverySummaries,
  type ClientDeliverySummary,
} from "../utils/lastDeliveryDate";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  query,
  orderBy,
  limit as fbLimit,
  startAfter,
} from "firebase/firestore";
import { validateClientProfile } from "../utils/firestoreValidation";
import dataSources from "../config/dataSources";
import { buildClientAuditWriteMetadata } from "../utils/clientAudit";
import { normalizeGender } from "../utils/gender";

const getCurrentUserClientAuditMetadata = () => {
  const user = auth.currentUser;
  if (!user) {
    throw new ServiceError("You must be logged in to update a client.", "unauthenticated");
  }

  return buildClientAuditWriteMetadata(user);
};

const normalizeFirestoreDateValue = (value: unknown): unknown =>
  value && typeof value === "object" ? toDateOrNull(value) : value;

const normalizeDateStringField = (value: unknown): string => {
  const normalizedValue = normalizeFirestoreDateValue(value);
  return deliveryDate.tryToISODateString(
    normalizedValue as string | Date | null | undefined
  ) ?? "";
};

export const normalizeBooleanField = (value: unknown): boolean => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["false", "f", "no", "n", "0", ""].includes(normalized)) return false;
    return true;
  }
  return false;
};

const deriveClientActiveStatus = (raw: {
  startDate?: unknown;
  endDate?: unknown;
  autoInactiveReason?: unknown;
}): boolean =>
  computeClientActiveStatus(
    raw.startDate as Parameters<typeof computeClientActiveStatus>[0],
    raw.endDate as Parameters<typeof computeClientActiveStatus>[1],
    typeof raw.autoInactiveReason === "string" ? raw.autoInactiveReason : null
  );

export const mapClientDocToSpreadsheetBaseRow = (docId: string, raw: any): RowData => {
  const normalizedFamStartDate = normalizeFirestoreDateValue(raw.famStartDate);
  const famStartDate =
    deliveryDate.tryToISODateString(
      normalizedFamStartDate as string | Date | null | undefined
    ) ?? "";
  const activeStatus = deriveClientActiveStatus(raw);

  return {
    id: docId,
    uid: docId,
    clientid: raw.clientid || docId,
    firstName: raw.firstName || "",
    lastName: raw.lastName || "",
    email: raw.email || "",
    alternativePhone: raw.alternativePhone || "",
    alternativePhoneType: phoneTypeFor(raw.alternativePhone, raw.alternativePhoneType),
    phone: raw.phone || "",
    phoneType: phoneTypeFor(raw.phone, raw.phoneType),
    houseNumber: raw.houseNumber || 0,
    address: raw.address || "",
    address2: raw.address2 || "",
    deliveryDetails: {
      deliveryInstructions: raw.deliveryDetails?.deliveryInstructions || "",
      dietaryRestrictions: {
        lowSugar: raw.deliveryDetails?.dietaryRestrictions?.lowSugar || false,
        kidneyFriendly: raw.deliveryDetails?.dietaryRestrictions?.kidneyFriendly || false,
        vegan: raw.deliveryDetails?.dietaryRestrictions?.vegan || false,
        vegetarian: raw.deliveryDetails?.dietaryRestrictions?.vegetarian || false,
        halal: raw.deliveryDetails?.dietaryRestrictions?.halal || false,
        microwaveOnly: raw.deliveryDetails?.dietaryRestrictions?.microwaveOnly || false,
        softFood: raw.deliveryDetails?.dietaryRestrictions?.softFood || false,
        lowSodium: raw.deliveryDetails?.dietaryRestrictions?.lowSodium || false,
        heartFriendly: raw.deliveryDetails?.dietaryRestrictions?.heartFriendly || false,
        foodAllergens: raw.deliveryDetails?.dietaryRestrictions?.foodAllergens || [],
        otherText: raw.deliveryDetails?.dietaryRestrictions?.otherText || "",
        other: raw.deliveryDetails?.dietaryRestrictions?.other || false,
        dietaryPreferences: raw.deliveryDetails?.dietaryRestrictions?.dietaryPreferences || "",
      },
    },
    ethnicity: raw.ethnicity || "",
    city: raw.city || "",
    state: raw.state || "",
    quadrant: raw.quadrant || "",
    streetName: raw.streetName || "",
    headOfHousehold: raw.headOfHousehold || "",
    adults: raw.adults ?? null,
    children: raw.children ?? null,
    deliveryFreq: raw.deliveryFreq ?? "",
    gender: raw.gender ?? "",
    language: raw.language ?? "",
    lifeChallenges: raw.lifeChallenges ?? "",
    notes: raw.notes ?? "",
    famStartDate,
    startDate: normalizeDateStringField(raw.startDate),
    endDate: normalizeDateStringField(raw.endDate),
    referredDate: normalizeDateStringField(raw.referredDate),
    updatedAt: raw.updatedAt ?? null,
    tefapCert: normalizeBooleanField(raw.tefapCert),
    tefapCertDate: normalizeDateStringField(raw.tefapCertDate),
    dob: normalizeDateStringField(raw.dob),
    ward: raw.ward ?? "",
    zipCode: raw.zipCode ?? "",
    tags: raw.tags ?? [],
    referralEntity: raw.referralEntity ?? undefined,
    lastDeliveryDate: "",
    missedStrikeCount: 0,
    activeStatus,
    deliverySummaryReady: false,
  };
};

const mergeDeliverySummariesIntoRows = (
  clients: RowData[],
  deliverySummaries: Map<string, ClientDeliverySummary>
): RowData[] =>
  clients.map((client) => {
    const deliverySummary = deliverySummaries.get(client.uid);

    return {
      ...client,
      lastDeliveryDate: deliverySummary?.lastDeliveryDate ?? "",
      missedStrikeCount: deliverySummary?.missedStrikeCount ?? 0,
      deliverySummaryReady: true,
    };
  });

/**
 * Client Service - Handles all client-related operations with Firebase
 */
class ClientService {
  private static instance: ClientService;
  private db = db;
  private clientsCollection = dataSources.firebase.clientsCollection;
  private tagsCollection = dataSources.firebase.tagsCollection;
  private tagsDocId = dataSources.firebase.tagsDocId;

  // Private constructor to prevent direct instantiation
  // This is part of the singleton pattern
  private constructor() {
    // Intentionally empty - initialization happens with class properties
  }

  public static getInstance(): ClientService {
    if (!ClientService.instance) {
      ClientService.instance = new ClientService();
    }
    return ClientService.instance;
  }

  /**
   * Get a client by their UID
   */
  public async getClientById(uid: string): Promise<ClientProfile | null> {
    try {
      const docRef = doc(this.db, this.clientsCollection, uid);
      const docSnap = await retry(async () => {
        return await getDoc(docRef);
      });
      if (docSnap.exists()) {
        const data = docSnap.data() as ClientProfile;
        if (!validateClientProfile(data)) {
          return null;
        }

        // Consumers such as AddDeliveryDialog do string work on these fields.
        return normalizeClientDatesForRead({
          ...data,
          gender: normalizeGender(data.gender),
          tefapCert: normalizeBooleanField(data.tefapCert),
          activeStatus: deriveClientActiveStatus(data),
        });
      }
      return null;
    } catch (error) {
      throw formatServiceError(error, "Failed to get client by ID");
    }
  }

  /**
   * Get all clients with pagination support
   * @param pageSize Number of clients per page
   * @param lastDoc Last document from previous page (for pagination)
   */
  public async getAllClients(
    pageSize = 3000,
    lastDoc?: any
  ): Promise<{ clients: ClientProfile[]; lastDoc?: any }> {
    try {
      return await retry(async () => {
        let q = query(collection(this.db, this.clientsCollection), fbLimit(pageSize));
        if (lastDoc) {
          q = query(q, startAfter(lastDoc));
        }
        const snapshot = await getDocs(q);
        const clients = snapshot.docs.map((doc) => {
          const raw = doc.data() as any;
          const deliveryDetails = raw.deliveryDetails || {};
          const dietaryRestrictions = deliveryDetails.dietaryRestrictions || {};

          const activeStatus = deriveClientActiveStatus(raw);

          const mapped: ClientProfile = {
            uid: doc.id,
            firstName: raw.firstName || "",
            lastName: raw.lastName || "",
            zipCode: raw.zipCode || "",
            address: raw.address || "",
            address2: raw.address2 || "",
            email: raw.email || "",
            city: raw.city || "",
            state: raw.state || "",
            quadrant: raw.quadrant || "",
            dob: raw.dob || "",
            deliveryFreq: raw.deliveryFreq || "",
            phone: raw.phone || "",
            phoneType: phoneTypeFor(raw.phone, raw.phoneType),
            alternativePhone: raw.alternativePhone || "",
            alternativePhoneType: phoneTypeFor(raw.alternativePhone, raw.alternativePhoneType),
            adults: raw.adults || 0,
            children: raw.children || 0,
            total: raw.total || 0,
            gender: normalizeGender(raw.gender),
            ethnicity: raw.ethnicity || "",
            deliveryDetails: {
              deliveryInstructions: deliveryDetails.deliveryInstructions || "",
              dietaryRestrictions: {
                lowSugar: dietaryRestrictions.lowSugar || false,
                kidneyFriendly: dietaryRestrictions.kidneyFriendly || false,
                vegan: dietaryRestrictions.vegan || false,
                vegetarian: dietaryRestrictions.vegetarian || false,
                halal: dietaryRestrictions.halal || false,
                microwaveOnly: dietaryRestrictions.microwaveOnly || false,
                softFood: dietaryRestrictions.softFood || false,
                lowSodium: dietaryRestrictions.lowSodium || false,
                heartFriendly: dietaryRestrictions.heartFriendly || false,
                foodAllergens: dietaryRestrictions.foodAllergens || [],
                otherText: dietaryRestrictions.otherText || "",
                other: dietaryRestrictions.other || false,
              },
            },
            lifeChallenges: raw.lifeChallenges || "",
            notes: raw.notes || "",
            notesTimestamp: raw.notesTimestamp || null,
            deliveryInstructionsTimestamp: raw.deliveryInstructionsTimestamp || null,
            lifeChallengesTimestamp: raw.lifeChallengesTimestamp || null,
            lifestyleGoalsTimestamp: raw.lifestyleGoalsTimestamp || null,
            lifestyleGoals: raw.lifestyleGoals || "",
            language: raw.language || "",
            createdAt: raw.createdAt || null,
            updatedAt: raw.updatedAt || null,
            tags: raw.tags || [],
            ward: raw.ward || "",
            coordinates: raw.coordinates || [],
            seniors: raw.seniors || 0,
            headOfHousehold: raw.headOfHousehold || "Adult",
            referralEntity: raw.referralEntity || null,
            startDate: raw.startDate || "",
            endDate: raw.endDate || "",
            recurrence: raw.recurrence || "None",
            tefapCert: normalizeBooleanField(raw.tefapCert),
            tefapCertDate: normalizeDateStringField(raw.tefapCertDate),
            clusterID: raw.clusterID || undefined,
            autoInactiveReason: raw.autoInactiveReason ?? null,
            autoInactivePreviousEndDate: raw.autoInactivePreviousEndDate ?? null,
            autoInactiveStrikeDate: raw.autoInactiveStrikeDate ?? null,
            physicalAilments: raw.physicalAilments || "",
            physicalDisability: raw.physicalDisability || "",
            mentalHealthConditions: raw.mentalHealthConditions || "",
            activeStatus,
          };
          return mapped;
        });
        return { clients, lastDoc: snapshot.docs[snapshot.docs.length - 1] };
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to get all clients");
    }
  }

  /**
   * Get multiple clients by their UIDs - optimized for calendar lazy loading
   * @param uids Array of client UIDs to fetch
   */
  public async getClientsByIds(uids: string[]): Promise<ClientProfile[]> {
    try {
      if (uids.length === 0) return [];

      // For small batches, use parallel individual fetches
      if (uids.length <= 10) {
        const promises = uids.map((uid) => this.getClientById(uid));
        const results = await Promise.all(promises);
        return results.filter((client) => client !== null) as ClientProfile[];
      }

      // For larger batches, we'd need a more sophisticated approach
      // For now, fall back to individual fetches but could be optimized with Firestore 'in' queries
      const clients: ClientProfile[] = [];
      const batchSize = 10; // Firestore 'in' query limit

      for (let i = 0; i < uids.length; i += batchSize) {
        const batch = uids.slice(i, i + batchSize);
        const promises = batch.map((uid) => this.getClientById(uid));
        const batchResults = await Promise.all(promises);
        clients.push(...(batchResults.filter((client) => client !== null) as ClientProfile[]));
      }
      return clients;
    } catch (error) {
      throw formatServiceError(error, "Failed to get clients by IDs");
    }
  }

  /**
   * Search clients by name for autocomplete (lightweight, returns minimal data)
   * @param searchTerm Name to search for
   * @param limitCount Maximum results to return
   */
  public async searchClientsByName(
    searchTerm: string,
    limitCount = 50
  ): Promise<
    Pick<ClientProfile, "uid" | "firstName" | "lastName" | "address" | "activeStatus">[]
  > {
    try {
      if (!searchTerm.trim()) {
        const emptyQuery = query(collection(this.db, this.clientsCollection), fbLimit(limitCount));
        const snapshot = await getDocs(emptyQuery);
        const mapped = snapshot.docs.map((doc) => {
          const data = doc.data() as any;
          const activeStatus = deriveClientActiveStatus(data);
          return {
            uid: doc.id,
            firstName: data.firstName || "",
            lastName: data.lastName || "",
            address: data.address || "",
            activeStatus,
          };
        });

        return mapped.sort((a, b) => {
          const lastCompare = (a.lastName || "").localeCompare(b.lastName || "", undefined, {
            sensitivity: "base",
          });
          if (lastCompare !== 0) return lastCompare;
          return (a.firstName || "").localeCompare(b.firstName || "", undefined, {
            sensitivity: "base",
          });
        });
      }

      const searchLower = searchTerm.toLowerCase();
      const snapshot = await getDocs(collection(this.db, this.clientsCollection));

      const mapped = snapshot.docs
        .map((doc) => {
          const data = doc.data() as any;
          const activeStatus = deriveClientActiveStatus(data);
          return {
            uid: doc.id,
            firstName: data.firstName || "",
            lastName: data.lastName || "",
            address: data.address || "",
            activeStatus,
          };
        });

      const results = mapped
        .filter((client) => {
          const fullName = `${client.firstName} ${client.lastName}`.toLowerCase();
          return fullName.includes(searchLower);
        })
        .sort((a, b) => {
          const lastCompare = (a.lastName || "").localeCompare(b.lastName || "", undefined, {
            sensitivity: "base",
          });
          if (lastCompare !== 0) return lastCompare;
          return (a.firstName || "").localeCompare(b.firstName || "", undefined, {
            sensitivity: "base",
          });
        })
        .slice(0, limitCount);

      return results;
    } catch (error) {
      throw formatServiceError(error, "Failed to search clients by name");
    }
  }

  public async getBaseClientsForSpreadsheet(
    pageSize = 3000,
    lastDoc?: any
  ): Promise<{ clients: RowData[]; lastDoc?: any }> {
    try {
      return await retry(async () => {
        let q = query(collection(this.db, this.clientsCollection), fbLimit(pageSize));
        if (lastDoc) {
          q = query(q, startAfter(lastDoc));
        }

        const snapshot = await getDocs(q);
        const clients = snapshot.docs.map((doc) =>
          mapClientDocToSpreadsheetBaseRow(doc.id, doc.data() as any)
        );

        return { clients, lastDoc: snapshot.docs[snapshot.docs.length - 1] };
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to get base clients for spreadsheet");
    }
  }

  public async getClientDeliverySummaries(
    clientIds: string[]
  ): Promise<Map<string, ClientDeliverySummary>> {
    try {
      return await retry(async () => batchGetClientDeliverySummaries(clientIds));
    } catch (error) {
      throw formatServiceError(error, "Failed to get client delivery summaries");
    }
  }

  // For Spreadsheet only: returns RowData[]
  public async getAllClientsForSpreadsheet(
    pageSize = 3000,
    lastDoc?: any
  ): Promise<{ clients: RowData[]; lastDoc?: any }> {
    try {
      const result = await this.getBaseClientsForSpreadsheet(pageSize, lastDoc);
      const deliverySummaries = await this.getClientDeliverySummaries(
        result.clients.map((client) => client.uid)
      );

      return {
        clients: mergeDeliverySummariesIntoRows(result.clients, deliverySummaries),
        lastDoc: result.lastDoc,
      };
    } catch (error) {
      throw formatServiceError(error, "Failed to get all clients for spreadsheet");
    }
  }
  /**
   * Subscribe to all clients (real-time updates)
   */
  public subscribeToAllClients(
    onData: (clients: ClientProfile[]) => void,
    onError?: (error: ServiceError) => void
  ): () => void {
    const unsubscribe = onSnapshot(
      collection(this.db, this.clientsCollection),
      (snapshot) => {
        const clients = snapshot.docs.map((doc) => ({
          ...(doc.data() as ClientProfile),
          uid: doc.id,
        }));
        onData(clients);
      },
      (error) => {
        if (onError) onError(formatServiceError(error, "Real-time clients listener error"));
      }
    );
    return unsubscribe;
  }

  /**
   * Update an existing client
   */
  public async updateClient(uid: string, data: Partial<ClientProfile>): Promise<void> {
    try {
      await retry(async () => {
        await updateDoc(
          doc(this.db, this.clientsCollection, uid),
          normalizeClientDatesForWrite({
            ...data,
            ...getCurrentUserClientAuditMetadata(),
          })
        );
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to update client");
    }
  }

  /**
   * Delete a client
   */
  public async deleteClient(uid: string): Promise<void> {
    try {
      // Delete all deliveries for this client first
      const DeliveryService = (await import("./delivery-service")).default.getInstance();
      await DeliveryService.deleteEventsByClientId(uid);
      // Now delete the client
      await retry(async () => {
        await deleteDoc(doc(this.db, this.clientsCollection, uid));
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to delete client");
    }
  }

  /**
   * Get all tags
   */
  public async getAllTags(): Promise<string[]> {
    try {
      return await retry(async () => {
        const tagsDoc = await getDoc(doc(this.db, this.tagsCollection, this.tagsDocId));
        if (tagsDoc.exists()) {
          return tagsDoc.data().tags || [];
        }
        return [];
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to get tags");
    }
  }

  /**
   * Update tags
   */
  public async updateTags(tags: string[]): Promise<void> {
    try {
      await retry(async () => {
        const sortedTags = [...tags].sort((a, b) => a.localeCompare(b));
        await setDoc(
          doc(this.db, this.tagsCollection, this.tagsDocId),
          { tags: sortedTags },
          { merge: true }
        );
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to update tags");
    }
  }

  /**
   * Update client's cluster ID
   */
  public async updateClientCluster(uid: string, clusterId: string): Promise<void> {
    try {
      await retry(async () => {
        await setDoc(
          doc(this.db, this.clientsCollection, uid),
          { clusterID: clusterId, ...getCurrentUserClientAuditMetadata() },
          { merge: true }
        );
      });
    } catch (error) {
      throw formatServiceError(error, `Failed to update cluster for client ${uid}`);
    }
  }

  /**
   * Update the coordinates for a specific client
   */
  public async updateClientCoordinates(clientId: string, coordinates: LatLngTuple): Promise<void> {
    if (!clientId) {
      throw new ServiceError("Client ID is required to update coordinates.", "invalid-argument");
    }
    if (!coordinates || !Array.isArray(coordinates) || coordinates.length !== 2) {
      throw new ServiceError("Invalid coordinates format provided.", "invalid-argument");
    }
    const clientRef = doc(this.db, this.clientsCollection, clientId);
    try {
      await retry(async () => {
        await updateDoc(clientRef, {
          coordinates: coordinates,
          ...getCurrentUserClientAuditMetadata(),
        });
      });
    } catch (error) {
      throw formatServiceError(error, `Failed to update coordinates for client ${clientId}`);
    }
  }

  /**
   * Update coordinates for many clients in one Firestore batch.
   */
  public async updateClientCoordinatesBatch(
    clientUpdates: Array<{ clientId: string; coordinates: LatLngTuple }>
  ): Promise<void> {
    try {
      const validUpdates = clientUpdates.filter(
        (update): update is { clientId: string; coordinates: LatLngTuple } =>
          Boolean(update.clientId) &&
          Array.isArray(update.coordinates) &&
          update.coordinates.length === 2
      );

      if (validUpdates.length === 0) {
        return;
      }

      await retry(async () => {
        const batch = writeBatch(this.db);
        const auditMetadata = getCurrentUserClientAuditMetadata();

        validUpdates.forEach(({ clientId, coordinates }) => {
          batch.update(doc(this.db, this.clientsCollection, clientId), {
            coordinates,
            ...auditMetadata,
          });
        });

        await batch.commit();
      });
    } catch (error) {
      throw formatServiceError(error, "Failed to update client coordinates in batch");
    }
  }
}

export const clientService = ClientService.getInstance();
