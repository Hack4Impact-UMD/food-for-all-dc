import { randomUUID } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { PDFDocument } from "pdf-lib";

export const folderId = "1SNMzYzAyRS2wWDzxXfUtjrn48_r0mFtW";
export const refreshSecret = "projects/490155753803/secrets/TEFAP_DRIVE_REFRESH_TOKEN";

export function isRefreshVersion(name: unknown): name is string {
  if (typeof name !== "string") return false;
  const canonical = name.replace(/^projects\/food-for-all-dc-ffa\//, "projects/490155753803/");
  const prefix = `${refreshSecret}/versions/`;
  return canonical.startsWith(prefix) && /^[1-9]\d*$/.test(canonical.slice(prefix.length));
}

const scope = "https://www.googleapis.com/auth/drive.file";
type Request = (path: string, options?: RequestInit) => Promise<Response>;

function driveError() {
  return new HttpsError(
    "failed-precondition",
    "Drive verification failed. Check the private folder and reconnect as its owner."
  );
}

export async function authorize(
  credentials: string,
  grant: { code: string; redirect_uri: string } | { refresh_token: string }
) {
  const { web } = JSON.parse(credentials);
  const params = new URLSearchParams({
    client_id: web.client_id,
    client_secret: web.client_secret,
    ...grant,
    grant_type: "code" in grant ? "authorization_code" : "refresh_token",
  });
  const result = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: params,
    signal: AbortSignal.timeout(15000),
  });
  if (!result.ok) throw driveError();
  const token = await result.json();
  if (!token.access_token || !token.scope?.split(" ").includes(scope)) throw driveError();
  const request: Request = (path, options) =>
    fetch(`https://www.googleapis.com/${path}`, {
      ...options,
      headers: { ...options?.headers, Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(45000),
    });
  return {
    request,
    refreshToken: token.refresh_token as string | undefined,
    accessToken: token.access_token as string,
  };
}

interface Folder {
  name: string;
  mimeType: string;
  ownedByMe: boolean;
  trashed: boolean;
  shared: boolean;
  capabilities?: { canAddChildren?: boolean };
  permissions?: { type: string; role: string }[];
}

export function checkFolder(folder: Folder) {
  if (
    folder.name !== "TEFAP Forms" ||
    folder.mimeType !== "application/vnd.google-apps.folder" ||
    !folder.ownedByMe ||
    folder.trashed !== false ||
    folder.shared !== false ||
    !folder.capabilities?.canAddChildren ||
    folder.permissions?.length !== 1 ||
    folder.permissions[0].role !== "owner" ||
    folder.permissions[0].type !== "user"
  ) {
    throw driveError();
  }
}

export async function verifyFolder(request: Request) {
  const result = await request(
    `drive/v3/files/${folderId}?fields=name,mimeType,ownedByMe,shared,trashed,permissions(type,role),capabilities(canAddChildren)`
  );
  if (!result.ok) throw driveError();
  checkFolder(await result.json());
}

export async function generateId(request: Request): Promise<string> {
  const result = await request("drive/v3/files/generateIds?count=1&space=drive");
  if (!result.ok) throw driveError();
  const id = (await result.json()).ids?.[0];
  if (!id) throw driveError();
  return id;
}

export function archiveFilename(clientName: string | undefined, submittedAt: Date, version: number) {
  const name = clientName?.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(submittedAt);
  return `${name || "Unknown client"} - TEFAP - ${date} - v${version}.pdf`;
}

export async function uploadOnce(
  request: Request,
  folder: string,
  id: string,
  submissionId: string,
  name: string,
  bytes: Uint8Array
) {
  const fields = "parents,appProperties,trashed,shared,ownedByMe,mimeType";
  const path = `drive/v3/files/${id}?fields=${fields}`;
  let response = await request(path);
  if (response.status === 404) {
    const boundary = randomUUID();
    const metadata = {
      id,
      name,
      mimeType: "application/pdf",
      parents: [folder],
      appProperties: { submissionId },
    };
    response = await request(`upload/drive/v3/files?uploadType=multipart&fields=${fields}`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    if (response.status === 409) response = await request(path);
  }
  if (!response.ok) throw driveError();
  const file = await response.json();
  if (
    !file.ownedByMe ||
    file.shared !== false ||
    file.trashed !== false ||
    file.mimeType !== "application/pdf" ||
    file.appProperties?.submissionId !== submissionId ||
    file.parents?.length !== 1 ||
    file.parents[0] !== folder
  )
    throw driveError();
}

export async function testFolder(request: Request) {
  await verifyFolder(request);
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Food For All DC - TEFAP archive connection test");
  const id = await generateId(request);
  await uploadOnce(request, folderId, id, "connection-test", "TEFAP-connection-test.pdf", await doc.save());
  const result = await request(`drive/v3/files/${id}`, { method: "DELETE" });
  if (!result.ok) throw driveError();
}
