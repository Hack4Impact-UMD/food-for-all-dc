import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { initializeApp } from "firebase/app";
import { getFunctions } from "firebase/functions";
import { archiveSubmission } from "./tefap-archive-service";
import type { TefapSubmission } from "../types/tefap-types";

const mockFetch = jest.fn<Promise<unknown>, unknown[]>();

// The real SDK, so the errors are the ones staff would get.
const mockFunctions = getFunctions(initializeApp({ projectId: "demo-tefap" }));
jest.mock("../auth/firebaseConfig", () => ({
  get functions() {
    return mockFunctions;
  },
}));

const rejectedWith = (status: number, error: unknown) =>
  mockFetch.mockResolvedValue({ status, json: async () => ({ error }) });

describe("archiveSubmission errors", () => {
  beforeEach(() => {
    process.env.REACT_APP_GOOGLE_DRIVE_CLIENT_ID = "test";
    process.env.REACT_APP_GOOGLE_PICKER_API_KEY = "test";
    process.env.REACT_APP_GOOGLE_CLOUD_PROJECT_NUMBER = "test";
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  const failure = () => archiveSubmission({ id: "s1" } as TefapSubmission).catch((error) => error);

  it.each([
    ["a dropped connection", () => mockFetch.mockRejectedValue(new TypeError("Failed to fetch"))],
    ["an unhandled server error", () => rejectedWith(500, { message: "INTERNAL" })],
  ])("replaces the raw text of %s", async (_name, fail) => {
    fail();
    expect(await failure()).toMatchObject({
      code: "functions/internal",
      message:
        "The archive service could not finish. Check your internet connection and try again.",
    });
  });

  it("asks staff to sign in again when their session has expired", async () => {
    rejectedWith(401, { status: "UNAUTHENTICATED", message: "Unauthenticated" });
    expect(await failure()).toMatchObject({
      code: "functions/unauthenticated",
      message: "Your session has expired. Sign in again.",
    });
  });

  it("keeps the server's own explanation", async () => {
    const message = "Admin review required for historical or incomplete submissions.";
    rejectedWith(400, { status: "FAILED_PRECONDITION", message });
    expect(await failure()).toMatchObject({ code: "functions/failed-precondition", message });
  });
});
