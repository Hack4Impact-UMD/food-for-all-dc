import React, { useEffect, useState } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { beginDrive, connectDrive, driveConnected } from "../../services/tefap-archive-service";

const scope = "https://www.googleapis.com/auth/drive.file";

interface FolderView {
  setIncludeFolders(include: boolean): FolderView;
  setSelectFolderEnabled(enabled: boolean): FolderView;
  setMimeTypes(types: string): FolderView;
}
interface PickerBuilder {
  setAppId(id: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  addView(view: FolderView): PickerBuilder;
  setCallback(
    callback: (result: { action: string; docs?: { id: string }[] }) => void
  ): PickerBuilder;
  build(): { setVisible(show: boolean): void };
}
interface GoogleDriveApis {
  gapi: {
    load(
      name: string,
      options: { callback(): void; onerror(): void; timeout: number; ontimeout(): void }
    ): void;
  };
  google: {
    picker: { DocsView: new () => FolderView; PickerBuilder: new () => PickerBuilder };
    accounts: {
      oauth2: {
        initCodeClient(config: {
          client_id: string;
          scope: string;
          ux_mode: "popup";
          include_granted_scopes: boolean;
          callback(result: { code?: string }): void;
          error_callback(): void;
        }): { requestCode(): void };
      };
    };
  };
}

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function loadGoogle() {
  const apis = window as typeof window & GoogleDriveApis;
  await Promise.all([
    apis.google?.accounts || loadScript("https://accounts.google.com/gsi/client"),
    apis.gapi || loadScript("https://apis.google.com/js/api.js"),
  ]);
  await new Promise<void>((resolve, reject) =>
    apis.gapi.load("picker", {
      callback: resolve,
      onerror: reject,
      timeout: 15000,
      ontimeout: reject,
    })
  );
  return apis.google;
}

export default function TefapDriveSettings() {
  const clientId = process.env.REACT_APP_GOOGLE_DRIVE_CLIENT_ID;
  const apiKey = process.env.REACT_APP_GOOGLE_PICKER_API_KEY;
  const project = process.env.REACT_APP_GOOGLE_CLOUD_PROJECT_NUMBER;
  const [connected, setConnected] = useState<boolean>();
  const [google, setGoogle] = useState<GoogleDriveApis["google"]>();
  const [setup, setSetup] = useState<Awaited<ReturnType<typeof beginDrive>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    driveConnected()
      .then(setConnected)
      .catch(() => setError("Could not check Drive connection."));
  }, []);

  const fail = () => {
    setBusy(false);
    setError(
      "Drive authorization did not finish. Allow popups and use the folder owner's account."
    );
  };
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      setGoogle(await loadGoogle());
      setBusy(false);
    } catch {
      fail();
    }
  };

  const authorize = () => {
    if (!google || !clientId || !apiKey || !project) return;
    setBusy(true);
    setError("");
    const config = {
      client_id: clientId,
      scope,
      include_granted_scopes: false,
      error_callback: fail,
    };
    if (setup) {
      const view = new google.picker.DocsView()
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true)
        .setMimeTypes("application/vnd.google-apps.folder");
      new google.picker.PickerBuilder()
        .setAppId(project)
        .setDeveloperKey(apiKey)
        .setOAuthToken(setup.accessToken)
        .addView(view)
        .setCallback(async ({ action, docs }) => {
          if (action === "cancel") setBusy(false);
          if (action !== "picked") return;
          try {
            if (!docs?.[0]) throw new Error("Select the TEFAP Forms folder.");
            await connectDrive(setup.setupId, docs[0].id);
            setConnected(true);
            setSetup(undefined);
            setGoogle(undefined);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Drive verification failed.");
          } finally {
            setBusy(false);
          }
        })
        .build()
        .setVisible(true);
    } else {
      google.accounts.oauth2
        .initCodeClient({
          ...config,
          ux_mode: "popup",
          callback: async ({ code }) => {
            if (!code) return fail();
            try {
              setSetup(await beginDrive(code));
            } catch (e) {
              setError(e instanceof Error ? e.message : "Drive verification failed.");
            } finally {
              setBusy(false);
            }
          },
        })
        .requestCode();
    }
  };

  return (
    <Stack spacing={1} alignItems="start">
      <Typography variant="subtitle1">
        Private Google Drive archive
        {connected === undefined ? "" : connected ? " (configured)" : " (not connected)"}
      </Typography>
      {error && <Alert severity="warning">{error}</Alert>}
      {!clientId || !apiKey || !project ? (
        <Alert severity="warning">Drive browser configuration is missing.</Alert>
      ) : !google ? (
        <Button disabled={busy} onClick={start}>
          {connected ? "Reconnect" : "Connect"} Google Drive
        </Button>
      ) : (
        <>
          <Typography variant="body2">
            Authorize automatic archiving as the FFA owner, then select the restricted TEFAP Forms
            folder within ten minutes. Verification writes and removes a test PDF.
          </Typography>
          <Button disabled={busy} onClick={authorize}>
            {setup ? "Select and verify folder" : "Authorize Google Drive"}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setSetup(undefined);
              setGoogle(undefined);
            }}
          >
            Cancel setup
          </Button>
        </>
      )}
    </Stack>
  );
}
