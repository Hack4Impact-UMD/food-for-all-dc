import React, { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import type { TefapForm, TefapSubmission } from "../../types/tefap-types";
import { tefapSubmissionService } from "../../services/tefap-submission-service";
import { useNotifications } from "../../components/NotificationProvider";
import { type CompletedDownload, ZIP_DOCUMENT_LIMIT, downloadCompletedForms } from "./tefapExport";
import { primaryButtonSx, quietButtonSx } from "./tefapStyles";
import DownloadSummary from "./DownloadSummary";

interface BulkDownloadDialogProps {
  open: boolean;
  forms: TefapForm[];
  onClose: () => void;
}

const ALL_FORMS = "__all__";

const BulkDownloadDialog: React.FC<BulkDownloadDialogProps> = ({ open, forms, onClose }) => {
  const { showError } = useNotifications();

  const [formId, setFormId] = useState<string>(ALL_FORMS);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [latestOnly, setLatestOnly] = useState(true);
  const [submissions, setSubmissions] = useState<TefapSubmission[]>([]);
  const [counting, setCounting] = useState(false);
  const [progress, setProgress] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CompletedDownload | null>(null);

  useEffect(() => {
    setResult(null);
    setSubmissions([]);
    if (!open) return;

    let cancelled = false;
    setCounting(true);

    void (async () => {
      try {
        const found = await tefapSubmissionService.listSubmissions({
          formId: formId === ALL_FORMS ? undefined : formId,
          from: from || undefined,
          to: to || undefined,
          latestPerClient: latestOnly,
        });
        if (!cancelled) setSubmissions(found);
      } catch (error) {
        if (!cancelled) {
          showError(error instanceof Error ? error.message : "Failed to count completed forms.");
        }
      } finally {
        if (!cancelled) setCounting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [formId, from, latestOnly, open, showError, to]);

  const handleExport = async (retry?: () => Promise<CompletedDownload>) => {
    setRunning(true);
    try {
      if (!retry) setResult(null);
      setResult(
        retry ? await retry() : await downloadCompletedForms(submissions, forms, setProgress)
      );
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to build the export.");
    } finally {
      setRunning(false);
      setProgress("");
    }
  };

  return (
    <Dialog open={open} onClose={running ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600, color: "var(--color-primary)" }}>
        Download completed forms
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            select
            disabled={running}
            label="Form"
            value={formId}
            onChange={(event) => setFormId(event.target.value)}
            fullWidth
          >
            <MenuItem value={ALL_FORMS}>All forms</MenuItem>
            {forms.map((form) => (
              <MenuItem key={form.id} value={form.id}>
                {form.name} (v{form.version})
              </MenuItem>
            ))}
          </TextField>

          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              label="From"
              disabled={running}
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <TextField
              label="To"
              disabled={running}
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
          </Stack>

          <FormControlLabel
            control={
              <Switch
                disabled={running}
                checked={latestOnly}
                onChange={(event) => setLatestOnly(event.target.checked)}
                sx={{
                  "& .Mui-checked": { color: "var(--color-primary)" },
                  "& .Mui-checked + .MuiSwitch-track": {
                    backgroundColor: "var(--color-primary)",
                  },
                }}
              />
            }
            label="Only each client's most recent form"
          />

          <Box>
            <Typography variant="body2">
              {counting ? "Counting..." : `${submissions.length} completed form(s) selected.`}
            </Typography>
            <Typography variant="body2">ZIP containing only individual PDFs.</Typography>
            {submissions.length > ZIP_DOCUMENT_LIMIT && (
              <Alert severity="info" sx={{ mt: 1 }}>
                Allow multiple downloads. Forms are grouped by saved ward in ZIPs of up to{" "}
                {ZIP_DOCUMENT_LIMIT} forms each.
              </Alert>
            )}
          </Box>

          {result && <DownloadSummary result={result} busy={running} onRetry={handleExport} />}
          {progress && (
            <Box>
              <LinearProgress />
              <Typography role="status" variant="caption">
                {progress}
              </Typography>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={running} sx={quietButtonSx}>
          {result ? "Close" : "Cancel"}
        </Button>
        <Button
          variant="contained"
          startIcon={<DownloadIcon />}
          onClick={() => void handleExport()}
          disabled={running || counting || submissions.length === 0}
          sx={primaryButtonSx}
        >
          {running ? "Building..." : "Download"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default BulkDownloadDialog;
