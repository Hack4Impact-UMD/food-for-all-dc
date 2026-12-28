import React from "react";
import { Alert, AlertTitle, Box, Button } from "@mui/material";
import type { CompletedDownload } from "./tefapExport";

interface Props {
  result: CompletedDownload;
  busy: boolean;
  onRetry: (retry: () => Promise<CompletedDownload>) => void;
}

export default function DownloadSummary({ result, busy, onRetry }: Props) {
  const { requested, exported, failures, warnings, retryFailed, retryParts } = result;
  return (
    <Alert
      severity={!exported ? "error" : failures.length || warnings.length ? "warning" : "success"}
      sx={{ overflowWrap: "anywhere" }}
    >
      <AlertTitle>{exported ? "Export complete" : "No forms exported"}</AlertTitle>
      Requested: {requested} | Exported: {exported} | Failed: {failures.length}
      {failures.length > 0 && (
        <details>
          <summary style={{ cursor: "pointer" }}>View failed forms</summary>
          <Box component="ul" sx={{ maxHeight: 200, overflowY: "auto", pl: 3 }}>
            {failures.map((failure, i) => (
              <li key={i}>{failure}</li>
            ))}
          </Box>
        </details>
      )}
      {retryFailed && (
        <Button disabled={busy} onClick={() => onRetry(retryFailed)}>
          Retry failed forms
        </Button>
      )}
      {warnings.map((warning, i) => (
        <div key={i}>{warning}</div>
      ))}
      {retryParts.length > 0 && (
        <div>
          If your browser blocked any ZIPs, retry them individually.
          {retryParts.map(({ label, retry }) => (
            <Button key={label} disabled={busy} onClick={() => onRetry(retry)}>
              Retry {label}
            </Button>
          ))}
        </div>
      )}
    </Alert>
  );
}
