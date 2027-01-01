// One current submission per client, template PDF and fiscal year.
//
// Only the answers are stored, never a filled PDF. The document is regenerated
// on demand from (template bytes + field map + answers), which keeps Storage
// holding nothing but the handful of blank templates.

import {
  type QueryConstraint,
  Timestamp,
  collection,
  getDocs,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "../auth/firebaseConfig";
import dataSources from "../config/dataSources";
import { retry } from "../utils/retry";
import { ServiceError, formatServiceError } from "../utils/serviceError";
import { toDateOrNull } from "../utils/dates";
import { deliveryDate } from "../utils/deliveryDate";
import { tefapFormCertExpiry } from "../utils/tefapCert";
import type { TefapActor, TefapFieldValue, TefapForm, TefapSubmission } from "../types/tefap-types";

export interface CreateTefapSubmissionInput {
  clientId: string;
  clientName: string;
  clientLastName?: string;
  ward?: string;
  form: Pick<TefapForm, "id" | "name" | "version">;
  values: TefapFieldValue[];
  /** ISO date the resulting certification lapses on. */
  certExpiresOn?: string;
}

export interface TefapSubmissionQuery {
  formId?: string;
  clientId?: string;
  /** Inclusive ISO date bounds on submittedAt. */
  from?: string;
  to?: string;
  /** Keep only each client's most recent submission. */
  latestPerClient?: boolean;
}

const mapSubmission = (id: string, raw: Record<string, unknown>): TefapSubmission => ({
  id,
  revision: typeof raw.revision === "string" ? raw.revision : undefined,
  clientId: (raw.clientId as string) ?? "",
  clientName: (raw.clientName as string) ?? "",
  clientLastName: typeof raw.clientLastName === "string" ? raw.clientLastName.trim() : undefined,
  ward: typeof raw.ward === "string" ? raw.ward.trim() || undefined : undefined,
  formId: (raw.formId as string) ?? "",
  formName: (raw.formName as string) ?? "",
  formVersion: (raw.formVersion as number) ?? 1,
  values: Array.isArray(raw.values) ? (raw.values as TefapFieldValue[]) : [],
  submittedAt: toDateOrNull(raw.submittedAt) ?? new Date(),
  submittedBy: (raw.submittedBy as TefapActor) ?? { uid: "", name: "", email: "" },
  certExpiresOn: (raw.certExpiresOn as string) || undefined,
  supersedesId: (raw.supersedesId as string) || undefined,
});

/**
 * Default expiry for a certification made on `form`: the date set on the
 * template, or for templates without one the end of the fiscal year
 * containing `from` (today by default). Exported so the fill dialog can show
 * the same date it will save.
 */
export const defaultCertExpiry = (
  form?: Pick<TefapForm, "effectiveTo"> | null,
  from: Date = new Date()
): string => tefapFormCertExpiry(form, from);

class TefapSubmissionService {
  private static instance: TefapSubmissionService;
  private db = db;
  private submissionsCollection = dataSources.firebase.tefapSubmissionsCollection;

  private constructor() {
    // Intentionally empty - initialization happens with class properties.
  }

  public static getInstance(): TefapSubmissionService {
    if (!TefapSubmissionService.instance) {
      TefapSubmissionService.instance = new TefapSubmissionService();
    }
    return TefapSubmissionService.instance;
  }

  public async createSubmission(
    input: CreateTefapSubmissionInput,
    actor: TefapActor
  ): Promise<TefapSubmission> {
    if (!input.clientId) {
      throw new ServiceError("A TEFAP form must be attached to a client.", "tefap/missing-client");
    }
    if (!input.form.id) {
      throw new ServiceError("Choose a TEFAP form before saving.", "tefap/missing-form");
    }

    const record = {
      clientId: input.clientId,
      clientName: input.clientName,
      ...(input.clientLastName?.trim() ? { clientLastName: input.clientLastName.trim() } : {}),
      ...(input.ward?.trim() ? { ward: input.ward.trim() } : {}),
      formId: input.form.id,
      formName: input.form.name,
      formVersion: input.form.version,
      values: input.values,
      certExpiresOn: input.certExpiresOn ?? "",
      submittedBy: actor,
    };

    try {
      const save = httpsCallable<typeof record, { id: string; revision: string }>(
        functions,
        "saveTefapSubmission"
      );
      const { data } = await save(record);
      return mapSubmission(data.id, {
        ...record,
        revision: data.revision,
        submittedAt: new Date(),
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "functions/unauthenticated") {
        throw formatServiceError(
          error,
          "The TEFAP form was not saved because your session has expired. Sign in again and retry."
        );
      }
      if (
        error instanceof Error &&
        "code" in error &&
        [
          "functions/aborted",
          "functions/failed-precondition",
          "functions/invalid-argument",
          "functions/permission-denied",
        ].includes(String(error.code))
      ) {
        throw formatServiceError(error, error.message);
      }
      throw formatServiceError(error, "Failed to save the TEFAP form.");
    }
  }

  /**
   * Submissions matching a filter, newest first.
   *
   * Firestore is asked for the narrowest indexed slice it can serve - one
   * equality plus the submittedAt range - and any remaining narrowing happens
   * in memory, so this needs only the two composite indexes rather than one
   * per combination of filters.
   */
  public async listSubmissions(filter: TefapSubmissionQuery = {}): Promise<TefapSubmission[]> {
    try {
      const constraints: QueryConstraint[] = [];

      if (filter.formId) {
        constraints.push(where("formId", "==", filter.formId));
      } else if (filter.clientId) {
        constraints.push(where("clientId", "==", filter.clientId));
      }

      if (filter.from) {
        // Bound by the start of the day. tryToJSDate normalises to Eastern
        // midday, so using it directly would drop every submission made in the
        // morning of the start date, silently and without a count discrepancy.
        const parsed = deliveryDate.tryToJSDate(filter.from);
        if (parsed) {
          const start = deliveryDate.getDayBounds(parsed).start;
          constraints.push(where("submittedAt", ">=", Timestamp.fromDate(start.toJSDate())));
        }
      }

      if (filter.to) {
        // Inclusive of the end date, so bound by the start of the next day.
        const bounds = deliveryDate.getDayBounds(filter.to);
        constraints.push(
          where("submittedAt", "<", Timestamp.fromDate(bounds.endExclusive.toJSDate()))
        );
      }

      const snapshot = await retry(() =>
        getDocs(
          query(
            collection(this.db, this.submissionsCollection),
            ...constraints,
            orderBy("submittedAt", "desc")
          )
        )
      );

      let submissions = snapshot.docs.map((entry) => mapSubmission(entry.id, entry.data()));

      // Whichever equality the query could not use is applied here.
      if (filter.formId && filter.clientId) {
        submissions = submissions.filter((entry) => entry.clientId === filter.clientId);
      }

      return filter.latestPerClient ? keepLatestPerClient(submissions) : submissions;
    } catch (error) {
      throw formatServiceError(error, "Failed to load TEFAP submissions.");
    }
  }

  /** Every submission a client has made, newest first. */
  public listForClient(clientId: string): Promise<TefapSubmission[]> {
    return this.listSubmissions({ clientId });
  }
}

/**
 * Keeps each client's most recent submission. Relies on the caller's ordering
 * being newest-first, which every query here guarantees.
 */
export const keepLatestPerClient = (submissions: TefapSubmission[]): TefapSubmission[] => {
  const seen = new Set<string>();

  return submissions.filter((submission) => {
    if (seen.has(submission.clientId)) return false;
    seen.add(submission.clientId);
    return true;
  });
};

export const tefapSubmissionService = TefapSubmissionService.getInstance();
export const listAllSubmissions = (): Promise<TefapSubmission[]> =>
  tefapSubmissionService.listSubmissions();
export default TefapSubmissionService;
