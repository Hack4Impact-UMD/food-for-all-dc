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

function driveError(httpStatus?: number, rateLimited = httpStatus === 429) {
  if (rateLimited || (httpStatus && httpStatus >= 500)) {
    return new HttpsError(
      "unavailable",
      "Google Drive is temporarily unavailable. Retry shortly.",
      { httpStatus }
    );
  }
  return new HttpsError(
    "failed-precondition",
    "Drive verification failed. Check the private folder and reconnect as its owner.",
    httpStatus ? { httpStatus } : undefined
  );
}

// Drive sends some rate limits as 403, which otherwise means a permission problem.
async function responseError(response: Response) {
  if (response.status !== 403) return driveError(response.status);
  const body = await response.json().catch(() => undefined);
  const errors: unknown = body?.error?.errors;
  return driveError(
    403,
    Array.isArray(errors) &&
      errors.some((e) => ["rateLimitExceeded", "userRateLimitExceeded"].includes(e?.reason))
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
  if (!result.ok) throw driveError(result.status);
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
  if (!result.ok) throw await responseError(result);
  checkFolder(await result.json());
}

export async function generateId(request: Request): Promise<string> {
  const result = await request("drive/v3/files/generateIds?count=1&space=drive");
  if (!result.ok) throw await responseError(result);
  const id = (await result.json()).ids?.[0];
  if (!id) throw driveError();
  return id;
}

export function archiveFilename(
  clientName: string | undefined,
  submittedAt: Date,
  version: number
) {
  const name = clientName
    ?.replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(
    submittedAt
  );
  return `${name || "Unknown client"} - TEFAP - ${date} - v${version}.pdf`;
}

export async function uploadOnce(
  request: Request,
  folder: string,
  id: string,
  submissionId: string,
  name: string,
  bytes: Uint8Array,
  revision?: string,
  beforeWrite?: (method: "POST" | "PATCH" | "DELETE") => Promise<void>
) {
  const fields = "parents,appProperties,trashed,shared,ownedByMe,mimeType,headRevisionId";
  const path = `drive/v3/files/${id}?fields=${fields}`;
  const readFile = async (response: Response) => {
    if (!response.ok) throw await responseError(response);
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
    return file;
  };
  const existing = await request(path);
  let file = existing.status === 404 ? undefined : await readFile(existing);
  if (!file || (revision && file.appProperties.revision !== revision)) {
    const boundary = randomUUID();
    const metadata = {
      ...(file ? {} : { id, parents: [folder] }),
      name,
      mimeType: "application/pdf",
      appProperties: { submissionId, revision },
    };
    const method = file ? "PATCH" : "POST";
    await beforeWrite?.(method);
    const response = await request(
      `upload/drive/v3/files${file ? `/${id}` : ""}?uploadType=multipart&fields=${fields}`,
      {
        method,
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      }
    );
    file = await readFile(response.status === 409 ? await request(path) : response);
  }
  if (!revision) return;
  if (file.appProperties.revision !== revision || !file.headRevisionId) throw driveError();
  // Repeat cleanup on retries even when the PATCH succeeded but its response was lost.
  const revisions = `drive/v3/files/${id}/revisions`;
  let token = "";
  const obsolete: string[] = [];
  do {
    const response = await request(`${revisions}?fields=nextPageToken,revisions(id)${token}`);
    if (!response.ok) throw await responseError(response);
    const page = await response.json();
    for (const entry of page.revisions) {
      if (entry.id !== file.headRevisionId) obsolete.push(entry.id);
    }
    token = page.nextPageToken ? `&pageToken=${encodeURIComponent(page.nextPageToken)}` : "";
  } while (token);
  for (const old of obsolete) {
    await beforeWrite?.("DELETE");
    const removed = await request(`${revisions}/${encodeURIComponent(old)}`, { method: "DELETE" });
    if (!removed.ok && removed.status !== 404) throw await responseError(removed);
  }
}

export async function testFolder(request: Request) {
  await verifyFolder(request);
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Food For All DC - TEFAP archive connection test");
  const id = await generateId(request);
  await uploadOnce(
    request,
    folderId,
    id,
    "connection-test",
    "TEFAP-connection-test.pdf",
    await doc.save()
  );
  const result = await request(`drive/v3/files/${id}`, { method: "DELETE" });
  if (!result.ok) throw await responseError(result);
}
