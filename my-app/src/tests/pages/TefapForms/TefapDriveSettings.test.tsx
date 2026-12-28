import React from "react";
import { afterEach, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react";
import TefapDriveSettings from "../../../pages/TefapForms/TefapDriveSettings";
import { beginDrive, connectDrive, driveConnected } from "../../../services/tefap-archive-service";

jest.mock("../../../auth/firebaseConfig", () => ({ functions: {} }));
jest.mock("../../../services/tefap-archive-service");

const originalEnv = process.env;
const globals = ["google", "gapi"].map((key) => ({
  key,
  descriptor: Object.getOwnPropertyDescriptor(window, key),
}));

afterEach(() => {
  process.env = originalEnv;
  for (const { key, descriptor } of globals) {
    if (descriptor) Object.defineProperty(window, key, descriptor);
    else Reflect.deleteProperty(window, key);
  }
});

it("configures Drive only after the server verifies the chosen folder", async () => {
  process.env = {
    ...originalEnv,
    REACT_APP_GOOGLE_DRIVE_CLIENT_ID: "browser",
    REACT_APP_GOOGLE_PICKER_API_KEY: "picker",
    REACT_APP_GOOGLE_CLOUD_PROJECT_NUMBER: "123",
  };
  jest.mocked(driveConnected).mockResolvedValue(false);
  jest.mocked(beginDrive).mockResolvedValue({ setupId: "setup", accessToken: "synthetic" });
  jest
    .mocked(connectDrive)
    .mockRejectedValueOnce(new Error("Restricted folder required"))
    .mockResolvedValueOnce(undefined);
  type Picked = { action: string; docs: { id: string }[] };
  const setCallback = jest.fn<unknown, [(result: Picked) => void]>().mockReturnThis();
  const picker = {
    setIncludeFolders: jest.fn().mockReturnThis(),
    setSelectFolderEnabled: jest.fn().mockReturnThis(),
    setMimeTypes: jest.fn().mockReturnThis(),
    setAppId: jest.fn().mockReturnThis(),
    setDeveloperKey: jest.fn().mockReturnThis(),
    setOAuthToken: jest.fn().mockReturnThis(),
    addView: jest.fn().mockReturnThis(),
    setCallback,
    build: jest.fn().mockReturnThis(),
    setVisible: jest.fn(() =>
      setCallback.mock.calls[0][0]({ action: "picked", docs: [{ id: "chosen" }] })
    ),
  };
  const initCodeClient = jest.fn(({ callback }) => ({
    requestCode: () => callback({ code: "code" }),
  }));
  Object.defineProperty(window, "google", {
    configurable: true,
    value: {
      accounts: { oauth2: { initCodeClient } },
      picker: { DocsView: jest.fn(() => picker), PickerBuilder: jest.fn(() => picker) },
    },
  });
  Object.defineProperty(window, "gapi", {
    configurable: true,
    value: {
      load: jest.fn((_, { callback }) => callback()),
    },
  });
  render(<TefapDriveSettings />);
  fireEvent.click(await screen.findByText("Connect Google Drive"));
  fireEvent.click(await screen.findByText("Authorize Google Drive"));
  fireEvent.click(await screen.findByText("Select and verify folder"));
  await screen.findByText("Restricted folder required");
  expect(initCodeClient).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: "https://www.googleapis.com/auth/drive.file",
      include_granted_scopes: false,
    })
  );
  expect(connectDrive).toHaveBeenCalledWith("setup", "chosen");
  expect(screen.queryByText(/\(configured\)/)).toBeNull();
  fireEvent.click(screen.getByText("Select and verify folder"));
  await screen.findByText(/\(configured\)/);
  expect(beginDrive).toHaveBeenCalledTimes(1);
});
