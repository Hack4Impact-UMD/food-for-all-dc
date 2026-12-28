import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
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
  TableSortLabel,
  TextField,
  Typography,
} from "@mui/material";
import ClearIcon from "@mui/icons-material/Clear";
import DownloadIcon from "@mui/icons-material/Download";
import FolderZipIcon from "@mui/icons-material/FolderZip";
import RefreshIcon from "@mui/icons-material/Refresh";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import UnfoldMoreIcon from "@mui/icons-material/UnfoldMore";
import { TableVirtuoso, type TableComponents } from "react-virtuoso";
import { Link as RouterLink } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { UserType } from "../../types";
import type { TefapForm, TefapSubmission } from "../../types/tefap-types";
import { tefapFormService } from "../../services/tefap-form-service";
import { listAllSubmissions } from "../../services/tefap-submission-service";
import { archiveSubmission, getArchiveStatuses } from "../../services/tefap-archive-service";
import { deliveryDate } from "../../utils/deliveryDate";
import { reconcileFieldsWithInspection, validateRequired } from "../../utils/tefapFields";
import { downloadCompletedForms, previewCompletedForm } from "./tefapExport";
import DownloadSummary from "./DownloadSummary";
import TefapDriveSettings from "./TefapDriveSettings";
import { pageContainerSx, pageTitleSx, primaryButtonSx, secondaryButtonSx } from "./tefapStyles";

type Statuses = Awaited<ReturnType<typeof getArchiveStatuses>>;
type DownloadResult = Awaited<ReturnType<typeof downloadCompletedForms>>;
type SortColumn = "Selection" | "Client" | "Form" | "Submitted" | "Archive";
const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const archiveLabel = (statuses: Statuses | null | undefined, id: string) => {
  if (!statuses) return statuses === null ? "Unknown" : "Loading…";
  return statuses[id] === "outdated" ? "Outdated PDF" : (statuses[id] ?? "Not archived");
};
const tableSx = { tableLayout: "fixed", borderCollapse: "separate", minWidth: 760 };

const columnWidths = (archive: boolean) => [
  "80px",
  "20%",
  undefined,
  "25%",
  ...(archive ? ["15%"] : []),
  "112px",
];

const tableComponents: TableComponents<TefapSubmission[], boolean> = {
  EmptyPlaceholder: ({ context }) => (
    <TableBody>
      <TableRow>
        <TableCell colSpan={context ? 6 : 5}>No matching submissions.</TableCell>
      </TableRow>
    </TableBody>
  ),
  Table: ({ context, children, style }) => (
    <Table
      size="small"
      aria-label="Completed TEFAP forms"
      style={style}
      sx={{
        ...tableSx,
        "& > thead th": {
          bgcolor: "var(--color-background-green-tint)",
          color: "var(--color-primary)",
          fontWeight: 700,
          borderBottom: "2px solid var(--color-border-medium)",
          py: 1.5,
          whiteSpace: "nowrap",
        },
        "& .MuiTableSortLabel-root": { fontWeight: "inherit", gap: 0.75 },
        "& > tbody > tr[data-index]": {
          "&:hover, &:has(input:checked)": {
            bgcolor: "var(--color-background-green-light)",
          },
          "&:hover": {
            outline: "2.5px solid var(--color-primary)",
            outlineOffset: "-2.5px",
          },
        },
        "& a": { color: "var(--color-primary-darker)", fontWeight: "bold" },
        "& .MuiLink-root": { color: "var(--color-primary-darker)", textDecoration: "none" },
        "& .MuiLink-root:hover": { textDecoration: "underline" },
      }}
    >
      <colgroup>
        {columnWidths(context).map((width, index) => (
          <col key={index} style={{ width }} />
        ))}
      </colgroup>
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
  TableRow: ({ context, item, ...props }) => (
    <TableRow
      {...props}
      sx={{ bgcolor: props["data-index"] % 2 === 0 ? "rgb(243, 243, 243)" : "rgb(249, 249, 249)" }}
    />
  ),
};
const formLabel = (s: TefapSubmission) => `${s.formName || s.formId} v${s.formVersion}`;
function surname(s: TefapSubmission) {
  if (s.clientLastName) return s.clientLastName;
  // Older submissions saved only the display name, sometimes with a family note.
  const name = s.clientName.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return name.slice(name.lastIndexOf(" ") + 1);
}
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
  errors,
  statuses,
  onClose,
  onApprove,
}: {
  selected: TefapSubmission[];
  forms: TefapForm[];
  errors: string[];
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
        {errors.map((message, index) => (
          <Alert key={index} severity="error">
            {message}
          </Alert>
        ))}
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
                  {reason === "Ready" && statuses[s.id] && ` (${archiveLabel(statuses, s.id)})`}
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
  const [sort, setSort] = useState<{ column: SortColumn; direction: "asc" | "desc" }>({
    column: "Client",
    direction: "asc",
  });
  const [selection, setSelection] = useState(new Set<string>());
  const [review, setReview] = useState<{ forms: TefapForm[]; errors: string[] }>();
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
        // Field-map edits archive the previous version but reuse its original PDF.
        const activePdfs = new Set(
          templates
            .filter((form) => form.status === "active" && form.storagePath)
            .map((form) => form.storagePath)
        );
        // Keep missing templates visible as errors and preserve historical Drive review.
        const hidden = new Set(
          templates
            .filter(
              (form) =>
                !manageArchive && form.status === "archived" && !activePdfs.has(form.storagePath)
            )
            .map((form) => form.id)
        );
        const visible = submissions.filter((s) => !hidden.has(s.formId));
        setRecords(visible.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime()));
        setFilters((current) =>
          current.form && !visible.some((s) => formKey(s) === current.form)
            ? { ...current, form: "" }
            : current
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
  const sortSelection = sort.column === "Selection" ? selection : undefined;
  const sortStatuses = sort.column === "Archive" ? statuses : undefined;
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
    const clients = Array.from(groups.values());
    if (sort.column === "Submitted" && sort.direction === "desc") return clients;
    const compare = (a: TefapSubmission, b: TefapSubmission) => {
      if (sort.direction === "desc") [a, b] = [b, a];
      switch (sort.column) {
        case "Selection":
          return Number(sortSelection?.has(a.id)) - Number(sortSelection?.has(b.id));
        case "Client":
          return (
            collator.compare(surname(a), surname(b)) || collator.compare(a.clientName, b.clientName)
          );
        case "Form":
          return collator.compare(formLabel(a), formLabel(b));
        case "Submitted":
          return a.submittedAt.getTime() - b.submittedAt.getTime();
        case "Archive":
          return collator.compare(
            archiveLabel(sortStatuses, a.id),
            archiveLabel(sortStatuses, b.id)
          );
      }
    };
    // Rank each client by the first form in its sorted group.
    if (sort.column !== "Client") {
      for (const group of clients) group.sort(compare);
    }
    return clients.sort((a, b) => compare(a[0], b[0]));
  }, [matches, sort, sortSelection, sortStatuses]);
  const selected = useMemo(() => matches.filter((s) => selection.has(s.id)), [matches, selection]);
  const filter = (key: keyof typeof filters, value: string) => {
    setFilters({ ...filters, [key]: value });
    setSelection(new Set());
    setResult(undefined);
  };

  function sortLabel(column: SortColumn) {
    const active = sort.column === column;
    const Arrow = !active
      ? UnfoldMoreIcon
      : sort.direction === "asc"
        ? KeyboardArrowUpIcon
        : KeyboardArrowDownIcon;
    return (
      <TableSortLabel
        active={active}
        direction={active ? sort.direction : "asc"}
        IconComponent={() => null}
        aria-label={column === "Selection" ? "Sort by selection" : column}
        onClick={() =>
          setSort({ column, direction: active && sort.direction === "asc" ? "desc" : "asc" })
        }
      >
        {column !== "Selection" && column}
        <Arrow fontSize="small" />
      </TableSortLabel>
    );
  }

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

  const prepareReview = () =>
    run("Checking templates…", async () => {
      const ids = new Set(
        selected.filter((s) => statuses?.[s.id] !== "archived").map((s) => s.formId)
      );
      const templates = [];
      const errors: string[] = [];
      for (const form of forms) {
        if (!ids.has(form.id)) continue;
        if (!form.storagePath) continue;
        try {
          const { inspectPdf } = await import("../../utils/tefapPdf");
          const inspection = await inspectPdf(await tefapFormService.getTemplateBytes(form));
          templates.push({
            ...form,
            fields: reconcileFieldsWithInspection(form.fields, inspection),
          });
        } catch (error) {
          errors.push(
            `${form.name} v${form.version}: ${error instanceof Error ? error.message : "Unable to inspect PDF."}`
          );
        }
      }
      setReview({ forms: templates, errors });
    });

  const archive = (ready: TefapSubmission[]) => {
    if (!manageArchive || !statuses || !review) return;
    setReview(undefined);
    setSummary("");
    void run("Starting archive…", async () => {
      let failed = 0;
      const reasons = new Set<string>();
      const updated = { ...statuses };
      for (const [index, submission] of ready.entries()) {
        setProgress(`Archiving ${index + 1} of ${ready.length}…`);
        try {
          await archiveSubmission(submission, true);
          updated[submission.id] = "archived";
        } catch (error) {
          if (error instanceof Error && error.message) reasons.add(error.message);
          failed++;
          updated[submission.id] = "failed";
        }
      }
      setStatuses(updated);
      setSummary(
        `${ready.length - failed} archived, ${selected.length - ready.length} skipped, ${failed} failed.` +
          (failed ? ` Review failed submissions. ${Array.from(reasons).join(" ")}` : "")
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
              <Button disabled={busy || !statuses || !selected.length} onClick={prepareReview}>
                Review selected for archive
              </Button>
            )}
          </Stack>
          {manageArchive && review && statuses && (
            <ArchiveReview
              selected={selected}
              forms={review.forms}
              errors={review.errors}
              statuses={statuses}
              onClose={() => setReview(undefined)}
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
          {result && (
            <DownloadSummary
              result={result}
              busy={busy}
              onRetry={(retry) => run("Retrying ZIP…", async () => setResult(await retry()))}
            />
          )}
          <Paper
            sx={{
              boxShadow: "0 4px 12px rgba(0,0,0,0.05)",
              borderRadius: "12px",
              overflow: "hidden",
            }}
          >
            <TableVirtuoso
              key={JSON.stringify([filters, sort])}
              style={{ height: matches.length ? tableHeight || "55vh" : 110, maxHeight: "55vh" }}
              totalListHeightChanged={setTableHeight}
              data={clientGroups}
              context={manageArchive}
              components={tableComponents}
              computeItemKey={(_, group) => group[0].id}
              overscan={200}
              fixedHeaderContent={() => (
                <TableRow>
                  <TableCell
                    padding="checkbox"
                    sortDirection={sort.column === "Selection" && sort.direction}
                  >
                    <Checkbox
                      inputProps={{ "aria-label": "Select all matching submissions" }}
                      disabled={busy || !matches.length}
                      checked={!!matches.length && selected.length === matches.length}
                      indeterminate={!!selected.length && selected.length < matches.length}
                      onChange={(_, checked) =>
                        setSelection(new Set(checked ? matches.map((s) => s.id) : []))
                      }
                    />
                    {sortLabel("Selection")}
                  </TableCell>
                  {(["Client", "Form", "Submitted", "Archive"] as const).map((column) =>
                    column === "Archive" && !manageArchive ? null : (
                      <TableCell
                        key={column}
                        sortDirection={sort.column === column && sort.direction}
                      >
                        {sortLabel(column)}
                      </TableCell>
                    )
                  )}
                  <TableCell>Download</TableCell>
                </TableRow>
              )}
              itemContent={(_, group) => {
                const cell =
                  group.length === 1
                    ? ({ component: "td" } as const)
                    : ({ component: "div", role: "cell" } as const);
                const cells = (s: TefapSubmission, index: number) => {
                  const form = templateFor(s, forms);
                  const label = `${s.clientName} ${formLabel(s)} (${s.id})`;
                  return (
                    <React.Fragment key={s.id}>
                      <TableCell {...cell} padding="checkbox">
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
                      <TableCell {...cell}>
                        {index === 0 &&
                          (s.clientId ? (
                            <Link
                              component={RouterLink}
                              to={`/profile/${encodeURIComponent(s.clientId)}`}
                            >
                              {s.clientName || "View client profile"}
                            </Link>
                          ) : (
                            s.clientName
                          ))}
                      </TableCell>
                      <TableCell {...cell}>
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
                      <TableCell {...cell}>
                        {s.submittedAt.toLocaleString("en-US", { timeZone: deliveryDate.zone })}
                      </TableCell>
                      {manageArchive && (
                        <TableCell {...cell}>{archiveLabel(statuses, s.id)}</TableCell>
                      )}
                      <TableCell {...cell}>
                        <IconButton
                          aria-label={`Download ZIP for ${label}`}
                          disabled={busy}
                          onClick={() => download([s])}
                        >
                          <DownloadIcon />
                        </IconButton>
                      </TableCell>
                    </React.Fragment>
                  );
                };
                if (group.length === 1) return cells(group[0], 0);
                // One virtual table row per client. Each grid line grows with its longest field.
                const widths = columnWidths(manageArchive);
                return (
                  <TableCell padding="none" colSpan={widths.length}>
                    <Box
                      role="table"
                      aria-label={`TEFAP forms for ${group[0].clientName || "client"}`}
                      sx={{
                        '& > [role="row"]': {
                          display: "grid",
                          gridTemplateColumns: widths
                            .map((width) => width ?? "minmax(0, 1fr)")
                            .join(" "),
                          alignItems: "center",
                        },
                        "& .MuiTableCell-root": {
                          border: 0,
                          width: "auto",
                          overflowWrap: "anywhere",
                        },
                      }}
                    >
                      {group.map((submission, index) => (
                        <Box key={submission.id} role="row">
                          {cells(submission, index)}
                        </Box>
                      ))}
                    </Box>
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
