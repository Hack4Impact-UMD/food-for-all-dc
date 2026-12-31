import { httpsCallable } from "firebase/functions";
import { functions } from "../auth/firebaseConfig";
import type { TefapSubmission } from "../types/tefap-types";
import { formatServiceError } from "../utils/serviceError";

type ArchiveStatuses = Record<string, "pending" | "archived" | "failed" | "outdated">;

export async function getArchiveStatuses(): Promise<ArchiveStatuses> {
  return (await httpsCallable<void, ArchiveStatuses>(functions, "tefapArchiveStatuses")()).data;
}

function archiveErrorMessage(error: unknown) {
  const { code, message } = error as { code?: string; message?: string };
  if (code === "functions/unauthenticated") return "Your session has expired. Sign in again.";
  // Without a reply from the server, Firebase's message is just the code, such as "internal".
  if (!message || code === `functions/${message.toLowerCase()}`) {
    return "The archive service could not finish. Check your internet connection and try again.";
  }
  return message;
}

export async function archiveSubmission(
  submission: TefapSubmission,
  reviewed = false
): Promise<void> {
  if (
    window.location.hostname === "localhost" &&
    (!process.env.REACT_APP_GOOGLE_DRIVE_CLIENT_ID?.trim() ||
      !process.env.REACT_APP_GOOGLE_PICKER_API_KEY?.trim() ||
      !process.env.REACT_APP_GOOGLE_CLOUD_PROJECT_NUMBER?.trim())
  ) {
    throw Object.assign(
      new Error("Local Drive uploads require the three Drive browser settings."),
      {
        code: "functions/failed-precondition",
      }
    );
  }
  try {
    await httpsCallable(functions, "archiveTefapSubmission", { timeout: 190000 })({
      submissionId: submission.id,
      ...(submission.revision ? { revision: submission.revision } : {}),
      reviewed,
    });
  } catch (error) {
    throw formatServiceError(error, archiveErrorMessage(error));
  }
}

export async function driveConnected(): Promise<boolean> {
  const result = await httpsCallable<void, { connected: boolean }>(functions, "tefapDriveStatus")();
  return result.data.connected;
}

export async function beginDrive(code: string) {
  return (
    await httpsCallable<{ code: string }, { accessToken: string; setupId: string }>(
      functions,
      "beginTefapDrive"
    )({ code })
  ).data;
}

export async function connectDrive(setupId: string, folderId: string): Promise<void> {
  await httpsCallable(functions, "connectTefapDrive", { timeout: 190000 })({ setupId, folderId });
}
