import { httpsCallable } from "firebase/functions";
import { functions } from "../auth/firebaseConfig";
import type { TefapSubmission } from "../types/tefap-types";

type ArchiveStatuses = Record<string, "pending" | "archived" | "failed">;

export async function getArchiveStatuses(): Promise<ArchiveStatuses> {
  return (await httpsCallable<void, ArchiveStatuses>(functions, "tefapArchiveStatuses")()).data;
}

export async function archiveSubmission(
  submission: TefapSubmission,
  reviewed = false
): Promise<void> {
  await httpsCallable(functions, "archiveTefapSubmission", { timeout: 190000 })({
    submissionId: submission.id,
    reviewed,
  });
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
