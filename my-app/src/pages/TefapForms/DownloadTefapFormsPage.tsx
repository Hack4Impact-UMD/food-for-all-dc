import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import ClearIcon from "@mui/icons-material/Clear";
import DownloadIcon from "@mui/icons-material/Download";
import FolderZipIcon from "@mui/icons-material/FolderZip";
import RefreshIcon from "@mui/icons-material/Refresh";
import { TableVirtuoso, type TableComponents } from "react-virtuoso";
import { Link as RouterLink } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { UserType } from "../../types";
import type { TefapForm, TefapSubmission } from "../../types/tefap-types";
import { tefapFormService } from "../../services/tefap-form-service";
import { listAllSubmissions } from "../../services/tefap-submission-service";
import { archiveSubmission, getArchiveStatuses } from "../../services/tefap-archive-service";
import { deliveryDate } from "../../utils/deliveryDate";
import { validateRequired } from "../../utils/tefapFields";
import { downloadCompletedForms, previewCompletedForm } from "./tefapExport";
import TefapDriveSettings from "./TefapDriveSettings";
import {
  cardSx,
  pageContainerSx,
  pageTitleSx,
  primaryButtonSx,
  secondaryButtonSx,
} from "./tefapStyles";

type Statuses = Awaited<ReturnType<typeof getArchiveStatuses>>;
type DownloadResult = Awaited<ReturnType<typeof downloadCompletedForms>>;
const tableSx = { tableLayout: "fixed", borderCollapse: "separate", minWidth: 760 };

function Columns({ archive }: { archive: boolean }) {
  return (
    <colgroup>
      <col style={{ width: 48 }} />
      <col style={{ width: "20%" }} />
      <col />
      <col style={{ width: "25%" }} />
      {archive && <col style={{ width: "15%" }} />}
      <col style={{ width: 112 }} />
    </colgroup>
  );
}

const tableComponents: TableComponents<TefapSubmission[], boolean> = {
  EmptyPlaceholder: ({ context }) => (
    <TableBody>
      <TableRow>
        <TableCell colSpan={context ? 6 : 5}>No matching submissions.</TableCell>
      </TableRow>
    </TableBody>
  ),
  Table: ({ context, children, style }) => (
    <Table size="small" aria-label="Completed TEFAP forms" style={style} sx={tableSx}>
      <Columns archive={context} />
      {children}
    </Table>
  ),
  TableHead: React.forwardRef(function Header({ children, style }, ref) {
    return (
      <TableHead ref={ref} style={style} sx={{ bgcolor: "background.paper" }}>
        {children}
      </TableHead>
    );
  }),
  TableBody: React.forwardRef(function Body({ context, ...props }, ref) {
    return <TableBody {...props} ref={ref} />;
  }),
};
const formLabel = (s: TefapSubmission) => `${s.formName || s.formId} v${s.formVersion}`;
const formKey = (s: TefapSubmission) => `${s.formId}:${s.formVersion}`;
const templateFor = (s: TefapSubmission, forms: TefapForm[]) =>
  forms.find((f) => f.id === s.formId && f.version === s.formVersion) ??
  forms.find((f) => f.id === s.formId);

function reviewReason(s: TefapSubmission, form: TefapForm | undefined, statuses: Statuses) {
  if (statuses[s.id] === "archived") return "Already archived";
  if (!form?.storagePath) return "Unavailable template";
  if (form.version !== s.formVersion) return "Version mismatch";
  if (
    !s.clientId ||
    !s.values.some(
      ({ field, value }) =>
        form.fields.some((f) => !f.hidden && f.key === field) &&
        (value === true || (typeof value === "string" && value.trim()))
    ) ||
    validateRequired(form.fields, s.values).length
  )
    return "Possibly incomplete";
  return "Ready";
}

function ArchiveReview({
  selected,
  forms,
  statuses,
  onClose,
  onApprove,
}: {
  selected: TefapSubmission[];
  forms: TefapForm[];
  statuses: Statuses;
  onClose: () => void;
  onApprove: (ready: TefapSubmission[]) => void;
}) {
  const rows = selected.map((s) => ({
    s,
    reason: reviewReason(s, templateFor(s, forms), statuses),
  }));
  const ready = rows.filter((row) => row.reason === "Ready").map((row) => row.s);
  return (
    <Dialog open onClose={onClose} fullWidth aria-labelledby="archive-title">
      <DialogTitle id="archive-title">Review {rows.length} selected submissions</DialogTitle>
      <DialogContent dividers>
        <Alert severity="warning">
          Confirm that both save steps succeeded for each ready submission before uploading to
          Drive. Saved answers cannot confirm a profile update or a signature added offline. Pending
          and failed archives will be retried. All other flagged rows will be skipped.
        </Alert>
        {[
          "Ready",
          "Already archived",
          "Unavailable template",
          "Version mismatch",
          "Possibly incomplete",
        ].map((reason) => (
          <Typography key={reason}>
            {reason}: {rows.filter((row) => row.reason === reason).length}
          </Typography>
        ))}
        <Table size="small" aria-label="Archive review">
          <TableBody>
            {rows.map(({ s, reason }) => (
              <TableRow key={s.id}>
                <TableCell>
                  {s.clientName} ({s.clientId})<br />
                  {formLabel(s)} · {deliveryDate.tryToISODateString(s.submittedAt)}
                  <br />
                  {s.id}
                </TableCell>
                <TableCell>
                  {reason}
                  {reason === "Ready" && statuses[s.id] && ` (${statuses[s.id]})`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button disabled={!ready.length} onClick={() => onApprove(ready)}>
          Approve and archive {ready.length}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function DownloadTefapFormsPage({
  archiveAdmin = false,
}: {
  archiveAdmin?: boolean;
}) {
  const { userRole } = useAuth();
  const manageArchive = archiveAdmin && userRole === UserType.Admin;
  const [refresh, setRefresh] = useState(0);
  const [records, setRecords] = useState<TefapSubmission[]>([]);
  const [forms, setForms] = useState<TefapForm[]>([]);
  const [statuses, setStatuses] = useState<Statuses | null>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filters, setFilters] = useState({ client: "", form: "", from: "", to: "" });
  const [tableHeight, setTableHeight] = useState(0);
  const [selection, setSelection] = useState(new Set<string>());
  const [review, setReview] = useState(false);
  const [summary, setSummary] = useState("");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<DownloadResult>();
  const busy = !!progress;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setStatuses(undefined);
    Promise.all([listAllSubmissions(), tefapFormService.listForms(true)])
      .then(([submissions, templates]) => {
        if (!active) return;
        setRecords(
          [...submissions].sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime())
        );
        setForms(templates);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    if (manageArchive) {
      getArchiveStatuses().then(
        (data) => {
          if (active) setStatuses(data);
        },
        () => {
          if (active) setStatuses(null);
        }
      );
    }
    return () => {
      active = false;
    };
  }, [refresh, manageArchive]);

  const options = useMemo(() => new Map(records.map((s) => [formKey(s), formLabel(s)])), [records]);
  const matches = useMemo(() => {
    const query = filters.client.trim().toLowerCase();
    return records.filter((s) => {
      if (filters.form && formKey(s) !== filters.form) return false;
      if (query && !s.clientName?.toLowerCase().includes(query)) return false;
      if (!filters.from && !filters.to) return true;
      const day = deliveryDate.tryToISODateString(s.submittedAt);
      return day && day >= filters.from && (!filters.to || day <= filters.to);
    });
  }, [filters, records]);
  const clientGroups = useMemo(() => {
    const groups = new Map<string, TefapSubmission[]>();
    for (const submission of matches) {
      const key = submission.clientId
        ? `client:${submission.clientId}`
        : `submission:${submission.id}`;
      const group = groups.get(key);
      if (group) group.push(submission);
      else groups.set(key, [submission]);
    }
    return Array.from(groups.values());
  }, [matches]);
  const selected = useMemo(() => matches.filter((s) => selection.has(s.id)), [matches, selection]);
  const filter = (key: keyof typeof filters, value: string) => {
    setFilters({ ...filters, [key]: value });
    setSelection(new Set());
    setResult(undefined);
  };

  async function run(message: string, operation: () => Promise<void>) {
    setProgress(message);
    setError("");
    try {
      await operation();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The operation failed. Please retry.");
    } finally {
      setProgress("");
    }
  }

  const download = (rows: TefapSubmission[]) =>
    run("Preparing ZIP…", async () => {
      setResult(undefined);
      setResult(await downloadCompletedForms(rows, forms, setProgress));
    });

  const archive = (ready: TefapSubmission[]) => {
    if (!manageArchive || !statuses || !review) return;
    setReview(false);
    setSummary("");
    void run("Starting archive…", async () => {
      let failed = 0;
      const updated = { ...statuses };
      for (const [index, submission] of ready.entries()) {
        setProgress(`Archiving ${index + 1} of ${ready.length}…`);
        try {
          await archiveSubmission(submission, true);
          updated[submission.id] = "archived";
        } catch {
          failed++;
          updated[submission.id] = "failed";
        }
      }
      setStatuses(updated);
      setSummary(
        `${ready.length - failed} archived, ${selected.length - ready.length} skipped, ${failed} failed.` +
          (failed ? " Review failed submissions to retry." : "")
      );
    });
  };

  return (
    <Stack sx={pageContainerSx} spacing={2}>
      <Typography variant="h5" component="h1" sx={pageTitleSx}>
        {manageArchive ? "TEFAP Archive Settings" : "Download TEFAP Forms"}
      </Typography>
      {manageArchive && <TefapDriveSettings />}
      <Typography>
        {manageArchive
          ? "New forms archive automatically when saved on a client profile. Review only older forms or failed uploads here."
          : "Open a form in a new tab or download ZIP files. Dates are Eastern time."}
      </Typography>
      <Stack
        direction="row"
        gap={1}
        flexWrap="wrap"
        sx={{ "& > .MuiFormControl-root": { mb: "0 !important" } }}
      >
        <TextField
          size="small"
          label="Client Name"
          disabled={busy}
          value={filters.client}
          onChange={(e) => filter("client", e.target.value)}
        />
        <TextField
          size="small"
          select
          label="Form"
          disabled={busy}
          value={filters.form}
          SelectProps={{ native: true }}
          InputLabelProps={{ shrink: true }}
          onChange={(e) => filter("form", e.target.value)}
        >
          <option value="">All forms</option>
          {Array.from(options, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </TextField>
        {(["from", "to"] as const).map((key) => (
          <TextField
            size="small"
            key={key}
            label={key === "from" ? "From" : "Through"}
            type="date"
            disabled={busy}
            value={filters[key]}
            InputLabelProps={{ shrink: true }}
            onChange={(e) => filter(key, e.target.value)}
          />
        ))}
        <Button
          sx={{ "&&": { width: "auto", height: "auto", alignSelf: "stretch", mt: 0, px: 3 } }}
          startIcon={<RefreshIcon />}
          disabled={busy || loading}
          onClick={() => {
            setSelection(new Set());
            setResult(undefined);
            setSummary("");
            setError("");
            setRefresh((n) => n + 1);
          }}
        >
          Refresh
        </Button>
      </Stack>
      {loading ? (
        <Typography role="status">Loading submissions…</Typography>
      ) : loadFailed ? (
        <Alert severity="error">Could not load submissions or templates. Refresh to retry.</Alert>
      ) : (
        <>
          {manageArchive && statuses === null && (
            <Alert severity="warning">
              Archive status unavailable. Downloads still work. Refresh to retry.
            </Alert>
          )}
          <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
            <Typography>{matches.length} matching</Typography>
            <Typography>{selected.length} selected</Typography>
            {manageArchive && (
              <Button
                disabled={busy || !statuses || !selected.length}
                onClick={() => setReview(true)}
              >
                Review selected for archive
              </Button>
            )}
          </Stack>
          {manageArchive && review && statuses && (
            <ArchiveReview
              selected={selected}
              forms={forms}
              statuses={statuses}
              onClose={() => setReview(false)}
              onApprove={archive}
            />
          )}
          {summary && (
            <Alert severity="info" onClose={() => setSummary("")}>
              {summary}
            </Alert>
          )}
          {progress && <Typography role="status">{progress}</Typography>}
          {error && (
            <Alert severity="error" onClose={() => setError("")}>
              {error}
            </Alert>
          )}
          {!!result?.warnings.length && (
            <Alert severity="warning">
              {result.warnings.map((warning, i) => (
                <div key={i}>{warning}</div>
              ))}
            </Alert>
          )}
          {!!result?.retryParts.length && (
            <Alert severity="info">
              If your browser blocked any ZIPs, retry them individually.
              {result.retryParts.map((part) => (
                <Button
                  key={part.label}
                  disabled={busy}
                  onClick={() => run("Retrying ZIP…", part.retry)}
                >
                  Retry {part.label}
                </Button>
              ))}
            </Alert>
          )}
          <Paper variant="outlined" sx={cardSx}>
            <TableVirtuoso
              key={JSON.stringify(filters)}
              style={{ height: matches.length ? tableHeight || "55vh" : 110, maxHeight: "55vh" }}
              totalListHeightChanged={setTableHeight}
              data={clientGroups}
              context={manageArchive}
              components={tableComponents}
              computeItemKey={(_, group) => group[0].id}
              overscan={200}
              fixedHeaderContent={() => (
                <TableRow>
                  <TableCell padding="checkbox">
                    <Checkbox
                      inputProps={{ "aria-label": "Select all matching submissions" }}
                      disabled={busy || !matches.length}
                      checked={!!matches.length && selected.length === matches.length}
                      indeterminate={!!selected.length && selected.length < matches.length}
                      onChange={(_, checked) =>
                        setSelection(new Set(checked ? matches.map((s) => s.id) : []))
                      }
                    />
                  </TableCell>
                  <TableCell>Client</TableCell>
                  <TableCell>Form</TableCell>
                  <TableCell>Submitted</TableCell>
                  {manageArchive && <TableCell>Archive</TableCell>}
                  <TableCell>Download</TableCell>
                </TableRow>
              )}
              itemContent={(_, group) => {
                const cells = (s: TefapSubmission, index: number) => {
                  const form = templateFor(s, forms);
                  const label = `${s.clientName} ${formLabel(s)} (${s.id})`;
                  return (
                    <>
                      <TableCell padding="checkbox">
                        <Checkbox
                          inputProps={{ "aria-label": `Select ${label}` }}
                          disabled={busy}
                          checked={selection.has(s.id)}
                          onChange={(_, checked) => {
                            const next = new Set(selection);
                            if (checked) next.add(s.id);
                            else next.delete(s.id);
                            setSelection(next);
                          }}
                        />
                      </TableCell>
                      {index === 0 && (
                        <TableCell rowSpan={group.length}>
                          {s.clientId ? (
                            <Link
                              component={RouterLink}
                              to={`/profile/${encodeURIComponent(s.clientId)}`}
                            >
                              {s.clientName || "View client profile"}
                            </Link>
                          ) : (
                            s.clientName
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        {form && form.version === s.formVersion ? (
                          <Link
                            component="button"
                            disabled={busy}
                            title="Open PDF in a new tab"
                            onClick={() => run("Opening PDF…", () => previewCompletedForm(s, form))}
                          >
                            {formLabel(s)}
                          </Link>
                        ) : (
                          <>
                            {formLabel(s)} · {form ? "Version mismatch" : "Unavailable template"}
                          </>
                        )}
                        {s.supersedesId && " (correction)"}
                      </TableCell>
                      <TableCell>
                        {s.submittedAt.toLocaleString("en-US", { timeZone: deliveryDate.zone })}
                      </TableCell>
                      {manageArchive && (
                        <TableCell>
                          {statuses
                            ? (statuses[s.id] ?? "Not archived")
                            : statuses === null
                              ? "Unknown"
                              : "Loading…"}
                        </TableCell>
                      )}
                      <TableCell>
                        <IconButton
                          aria-label={`Download ZIP for ${label}`}
                          disabled={busy}
                          onClick={() => download([s])}
                        >
                          <DownloadIcon />
                        </IconButton>
                      </TableCell>
                    </>
                  );
                };
                if (group.length === 1) return cells(group[0], 0);
                // Keep the row-spanning client cell inside one measured virtual item.
                return (
                  <TableCell padding="none" colSpan={manageArchive ? 6 : 5} sx={{ border: 0 }}>
                    <Table size="small" sx={tableSx}>
                      <Columns archive={manageArchive} />
                      <TableBody>
                        {group.map((s, index) => (
                          <TableRow key={s.id}>{cells(s, index)}</TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableCell>
                );
              }}
            />
          </Paper>
          <Stack
            direction="row"
            gap={1}
            sx={{
              "& > .MuiButton-root": {
                flex: 1,
                minWidth: 0,
                mt: 0,
                height: "auto",
                minHeight: "var(--button-height)",
                px: { xs: 0.5, sm: 2 },
                overflowWrap: "anywhere",
                whiteSpace: "normal",
                flexDirection: { xs: "column", sm: "row" },
                "& .MuiButton-startIcon": { mx: { xs: 0, sm: 1 } },
              },
            }}
          >
            <Button
              startIcon={<ClearIcon />}
              disabled={busy || !selected.length}
              onClick={() => setSelection(new Set())}
            >
              Clear selection
            </Button>
            <Button
              variant="contained"
              sx={primaryButtonSx}
              startIcon={<DownloadIcon />}
              disabled={busy || !selected.length}
              onClick={() => download(selected)}
            >
              Download Selected
            </Button>
            <Button
              variant="outlined"
              sx={secondaryButtonSx}
              startIcon={<FolderZipIcon />}
              disabled={busy || !matches.length}
              onClick={() => download(matches)}
            >
              Download All
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
