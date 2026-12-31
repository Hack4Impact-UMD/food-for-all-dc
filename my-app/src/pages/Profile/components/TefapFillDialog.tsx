import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Tooltip,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { submissionFileName, zipCompletedPdf } from "../../TefapForms/tefapExport";
import type {
  TefapActor,
  TefapForm,
  TefapPdfInspection,
  TefapSubmission,
} from "../../../types/tefap-types";
import type { ClientProfile } from "../../../types/client-types";
import { tefapFormService } from "../../../services/tefap-form-service";
import { archiveSubmission } from "../../../services/tefap-archive-service";
import {
  defaultCertExpiry,
  tefapSubmissionService,
} from "../../../services/tefap-submission-service";
import { isTefapCertValid } from "../../../utils/tefapCert";
import { buildInitialValues } from "../../../utils/tefapPrefill";
import {
  applyExclusivity,
  reconcileFieldsWithInspection,
  toValueList,
  toValueMap,
  validateRequired,
} from "../../../utils/tefapFields";
import { useAuth } from "../../../auth/AuthProvider";
import { useNotifications } from "../../../components/NotificationProvider";
import { deliveryDate } from "../../../utils/deliveryDate";
import { sanitizeFilename } from "../../../utils/csvExport";
import {
  cardSx,
  fieldNameSx,
  metaChipSx,
  metaTextSx,
  primaryButtonSx,
  quietButtonSx,
  secondaryButtonSx,
  selectableCardSx,
} from "../../TefapForms/tefapStyles";

const TefapPdfForm = React.lazy(async () => {
  const PromiseConstructor = Promise as typeof Promise & {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  };

  if (!PromiseConstructor.withResolvers) {
    PromiseConstructor.withResolvers = <T,>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      return { promise, resolve, reject };
    };
  }

  return import("./TefapPdfForm");
});

interface TefapFillDialogProps {
  open: boolean;
  clientId: string;
  client: ClientProfile;
  onClose: () => void;
  /** Fires after a submission is saved, with the new certification expiry. */
  onSubmitted: (certExpiresOn: string) => void;
}

const STEPS = ["Choose form", "Fill in", "Review & save"];

/** Save failures tell staff what to do next, so leave time to read them. */
const NOTIFICATION_MS = 10000;

export const buildFilledFileName = (
  client: Pick<ClientProfile, "firstName" | "lastName">,
  formName: string,
  when: Date
): string =>
  sanitizeFilename(
    `${client.lastName || "client"}_${client.firstName || ""}_${formName}_` +
      `${deliveryDate.toISODateString(when)}.pdf`
  );

const TefapFillDialog: React.FC<TefapFillDialogProps> = ({
  open,
  clientId,
  client,
  onClose,
  onSubmitted,
}) => {
  const { user, name } = useAuth();
  const { showError, showSuccess, showWarning } = useNotifications();

  const [step, setStep] = useState(0);
  const [forms, setForms] = useState<TefapForm[]>([]);
  const [history, setHistory] = useState<TefapSubmission[]>([]);
  const [selectedForm, setSelectedForm] = useState<TefapForm | null>(null);
  const [templateBytes, setTemplateBytes] = useState<Uint8Array | null>(null);
  const [inspection, setInspection] = useState<TefapPdfInspection | null>(null);
  const [values, setValues] = useState<Map<string, string | boolean>>(new Map());
  const [certExpiresOn, setCertExpiresOn] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [filledBytes, setFilledBytes] = useState<Uint8Array | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const objectUrlRef = useRef("");

  // Retain the saved snapshot so retries resume at the first unfinished step.
  const [recorded, setRecorded] = useState<TefapSubmission | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [archiveError, setArchiveError] = useState<{ message: string; retry: boolean }>();
  const saveAttempt = useRef(0);

  const actor: TefapActor = useMemo(
    () => ({
      uid: user?.uid ?? "",
      name: name ?? user?.email ?? "Unknown",
      email: user?.email ?? "",
    }),
    [name, user]
  );

  const reset = useCallback(() => {
    saveAttempt.current++;
    setSaving(false);
    setArchiveError(undefined);
    setStep(0);
    setSelectedForm(null);
    setTemplateBytes(null);
    setInspection(null);
    setValues(new Map());
    setCertExpiresOn("");
    setPreviewUrl("");
    setFilledBytes(null);
    setIssues([]);
    setRecorded(null);
    setProfileSaved(false);
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = "";
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const [available, past] = await Promise.all([
          tefapFormService.listForms(),
          tefapSubmissionService.listForClient(clientId),
        ]);
        if (cancelled) return;
        setForms(available);
        setHistory(past);
      } catch (error) {
        if (!cancelled) {
          showError(error instanceof Error ? error.message : "Failed to load TEFAP forms.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clientId, open, showError]);

  useEffect(
    () => () => {
      // A save still running must report its result as a notification, not in this dialog.
      saveAttempt.current += 1;
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    []
  );

  const templateExpired =
    !!selectedForm?.effectiveTo && !isTefapCertValid(selectedForm.effectiveTo);

  const handleChooseForm = useCallback(
    async (form: TefapForm) => {
      setLoading(true);
      try {
        const bytes = await tefapFormService.getTemplateBytes(form);
        const { inspectPdf } = await import("../../../utils/tefapPdf");
        const nextInspection = await inspectPdf(bytes);
        const compatibleFields = reconcileFieldsWithInspection(form.fields, nextInspection);

        setTemplateBytes(bytes);
        setInspection(nextInspection);
        setSelectedForm({ ...form, fields: compatibleFields });
        setValues(toValueMap(buildInitialValues(compatibleFields, client)));
      } catch (error) {
        showError(error instanceof Error ? error.message : "Failed to open the TEFAP form.");
        return;
      } finally {
        setLoading(false);
      }

      // An expired template's own date would replace last year's form, so make staff enter one.
      const expiry = defaultCertExpiry(form);
      setCertExpiresOn(isTefapCertValid(expiry) ? expiry : "");
      setIssues([]);
      setStep(1);
    },
    [client, showError]
  );

  const setValue = useCallback(
    (key: string, value: string | boolean) => {
      // Retries must use the answers already saved.
      if (recorded) return;
      setValues((current) => {
        const next = new Map(current);
        next.set(key, value);
        return selectedForm ? applyExclusivity(selectedForm.fields, next, key) : next;
      });
    },
    [recorded, selectedForm]
  );

  const handleReview = useCallback(async () => {
    if (!selectedForm) return;

    const valueList = toValueList(values);
    const problems = validateRequired(selectedForm.fields, valueList);
    setIssues(problems.map((problem) => problem.message));
    if (problems.length > 0) return;

    setLoading(true);
    try {
      const template = templateBytes ?? (await tefapFormService.getTemplateBytes(selectedForm));
      const { fillPdf } = await import("../../../utils/tefapPdf");
      const { bytes, warnings } = await fillPdf(template, selectedForm.fields, valueList);

      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = url;

      setFilledBytes(bytes);
      setPreviewUrl(url);
      setIssues(warnings.map((warning) => warning.message));
      setStep(2);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to build the form.");
    } finally {
      setLoading(false);
    }
  }, [selectedForm, showError, templateBytes, values]);

  const handleDownload = useCallback(
    async (submission: TefapSubmission | null) => {
      if (!filledBytes || !selectedForm) return;

      try {
        const filename = submission
          ? submissionFileName(submission)
          : buildFilledFileName(client, selectedForm.name, new Date());
        await zipCompletedPdf(filename, filledBytes);
      } catch {
        showError(
          "Could not download the ZIP. Retry here or from Previously completed after saving."
        );
      }
    },
    [client, filledBytes, selectedForm, showError]
  );

  const finishArchive = useCallback(
    async (submission: TefapSubmission, download: boolean, attempt: number) => {
      setArchiveError(undefined);
      const zip = download ? handleDownload(submission) : undefined;
      try {
        await archiveSubmission(submission);
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
        const message = error instanceof Error ? error.message : "Check the Drive connection.";
        if (attempt !== saveAttempt.current) {
          showWarning(
            `TEFAP form saved, but archiving to Drive failed. ${message}`,
            NOTIFICATION_MS
          );
          return;
        }
        setArchiveError({
          message,
          retry: ![
            "functions/failed-precondition",
            "functions/invalid-argument",
            "functions/permission-denied",
          ].includes(String(code)),
        });
        await zip;
        return;
      }
      await zip;
      if (attempt !== saveAttempt.current) return;
      reset();
      onClose();
    },
    [handleDownload, onClose, reset, showWarning]
  );

  const handleSave = useCallback(async () => {
    if (!selectedForm || !certExpiresOn) return;

    const attempt = ++saveAttempt.current;
    setSaving(true);
    try {
      let submission = recorded;
      if (submission && profileSaved) {
        await finishArchive(submission, false, attempt);
        return;
      }
      if (!submission) {
        try {
          submission = await tefapSubmissionService.createSubmission(
            {
              clientId,
              clientName: `${client.firstName ?? ""} ${client.lastName ?? ""}`.trim(),
              clientLastName: client.lastName,
              ward: client.ward,
              form: selectedForm,
              values: toValueList(values),
              certExpiresOn,
            },
            actor
          );
          setRecorded(submission);
        } catch (error) {
          showError(
            error instanceof Error ? error.message : "Failed to save the TEFAP form.",
            NOTIFICATION_MS
          );
          return;
        }
      }

      // Written through the client service so the profile's own date handling
      // and audit metadata apply. Profile refreshes its copy via onSubmitted,
      // otherwise its next save would write back the stale certification date.
      try {
        const { clientService } = await import("../../../services/client-service");
        // Expiry alone cannot distinguish a correction from an earlier certification.
        const certification = {
          tefapCert: isTefapCertValid(certExpiresOn),
          tefapCertDate: certExpiresOn,
          tefapSubmissionId: submission.id,
        };
        await clientService.updateClient(clientId, certification);
      } catch (error) {
        // Deliberately distinct from the message above: the form itself is
        // recorded, and only the profile's certification date is behind.
        showError(
          "The TEFAP form was saved, but the client's certification date could not be " +
            `updated: ${error instanceof Error ? error.message : "unknown error"}. ` +
            (attempt === saveAttempt.current
              ? "Press Retry - the form will not be recorded twice, and its answers are now locked."
              : "Open the client's profile and complete the form again."),
          NOTIFICATION_MS
        );
        return;
      }

      setProfileSaved(true);
      showSuccess("TEFAP form saved.");
      onSubmitted(certExpiresOn);
      await finishArchive(submission, true, attempt);
    } finally {
      if (attempt === saveAttempt.current) setSaving(false);
    }
  }, [
    actor,
    certExpiresOn,
    client,
    clientId,
    finishArchive,
    onSubmitted,
    profileSaved,
    recorded,
    selectedForm,
    showError,
    showSuccess,
    values,
  ]);

  const handleRedownload = useCallback(
    async (submission: TefapSubmission) => {
      setLoading(true);
      try {
        const form = await tefapFormService.getForm(submission.formId);
        if (!form) throw new Error("That form's template is no longer available.");
        if (form.version !== submission.formVersion) {
          throw new Error("The saved version of that form's template is no longer available.");
        }

        const template = await tefapFormService.getTemplateBytes(form);
        const { fillPdf } = await import("../../../utils/tefapPdf");
        const { bytes, warnings } = await fillPdf(template, form.fields, submission.values);
        if (warnings.length) showWarning(warnings.map(({ message }) => message).join("; "));
        await zipCompletedPdf(submissionFileName(submission), bytes);
      } catch (error) {
        showError(error instanceof Error ? error.message : "Failed to rebuild that form.");
      } finally {
        setLoading(false);
      }
    },
    [showError, showWarning]
  );

  const handleClose = useCallback(() => {
    if (saving && !profileSaved) return;
    reset();
    onClose();
  }, [onClose, profileSaved, reset, saving]);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ fontWeight: 600, color: "var(--color-primary)" }}>TEFAP form</DialogTitle>
      <DialogContent dividers>
        <Stepper
          activeStep={step}
          sx={{
            mb: 3,
            "& .MuiStepIcon-root.Mui-active, & .MuiStepIcon-root.Mui-completed": {
              color: "var(--color-primary)",
            },
            "& .MuiStepLabel-label.Mui-active": { fontWeight: 600 },
          }}
        >
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {loading && (
          <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
            <CircularProgress size={28} />
          </Box>
        )}

        {step > 0 && templateExpired && !recorded && !loading && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            This template expired {deliveryDate.toDisplayString(selectedForm.effectiveTo)}. To renew
            a client, an admin must first update its expiry date under Upload TEFAP Forms. Enter a
            past date only to correct last year&apos;s form.
          </Alert>
        )}

        {step === 0 && !loading && (
          <Stack spacing={2}>
            {forms.length === 0 ? (
              <Alert severity="info">
                No TEFAP forms have been set up yet. An admin can add one from the TEFAP Forms page.
              </Alert>
            ) : (
              <Stack spacing={1}>
                {forms.map((form) => (
                  <Paper
                    key={form.id}
                    variant="outlined"
                    component="button"
                    type="button"
                    onClick={() => handleChooseForm(form)}
                    sx={selectableCardSx(false)}
                  >
                    <Stack
                      direction="row"
                      alignItems="center"
                      justifyContent="space-between"
                      spacing={1}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={fieldNameSx} noWrap>
                          {form.name}
                        </Typography>
                        {form.description && (
                          <Typography variant="caption" sx={metaTextSx} noWrap display="block">
                            {form.description}
                          </Typography>
                        )}
                      </Box>
                      {form.effectiveTo && (
                        <Chip
                          size="small"
                          label={
                            isTefapCertValid(form.effectiveTo)
                              ? `Expires ${deliveryDate.toDisplayString(form.effectiveTo)}`
                              : `Expired ${deliveryDate.toDisplayString(form.effectiveTo)}`
                          }
                          sx={metaChipSx}
                        />
                      )}
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {history.length > 0 && (
              <>
                <Divider />
                <Typography variant="subtitle2">Previously completed</Typography>
                <Stack spacing={1}>
                  {history.map((submission) => (
                    <Paper key={submission.id} variant="outlined" sx={{ ...cardSx, p: 1.5 }}>
                      <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                      >
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" sx={fieldNameSx} noWrap>
                            {submission.formName}
                          </Typography>
                          <Typography variant="caption" sx={metaTextSx}>
                            {deliveryDate.toDisplayString(submission.submittedAt)} ·{" "}
                            {submission.submittedBy.name}
                          </Typography>
                        </Box>
                        <Tooltip title="Download ZIP">
                          <IconButton
                            size="small"
                            onClick={() => void handleRedownload(submission)}
                            sx={{ color: "var(--color-primary)" }}
                          >
                            <DownloadIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              </>
            )}
          </Stack>
        )}

        {step === 1 && selectedForm && templateBytes && inspection && !loading && (
          <Stack spacing={2}>
            {issues.length > 0 && (
              <Alert severity="error">
                {issues.map((issue) => (
                  <div key={issue}>{issue}</div>
                ))}
              </Alert>
            )}

            <React.Suspense
              fallback={
                <Typography sx={{ py: 4, textAlign: "center" }}>Loading form...</Typography>
              }
            >
              <TefapPdfForm
                bytes={templateBytes}
                inspection={inspection}
                fields={selectedForm.fields}
                values={values}
                onChange={setValue}
              />
            </React.Suspense>
          </Stack>
        )}

        {step === 2 && selectedForm && !loading && (
          <Stack spacing={2}>
            {!recorded && (
              <Alert severity="info">
                Saving replaces the previous answers and Drive PDF for this client, template and
                fiscal year. Earlier versions cannot be restored.
              </Alert>
            )}
            {issues.length > 0 && (
              <Alert severity="warning">
                {issues.map((issue) => (
                  <div key={issue}>{issue}</div>
                ))}
              </Alert>
            )}

            {profileSaved && saving && (
              <Alert severity="info">
                Form saved. Archiving to Drive will continue if you close this dialog.
              </Alert>
            )}
            {archiveError && !saving && (
              <Alert severity="warning">
                The form and certification date were saved, but archiving to Drive failed.{" "}
                {archiveError.message}{" "}
                {archiveError.retry
                  ? "Retry the archive or close this dialog."
                  : "Ask an admin to review this submission."}{" "}
                You can still download the ZIP.
              </Alert>
            )}

            {recorded && !profileSaved && !saving && (
              <Alert severity="info">
                This form is already recorded and its answers can no longer be changed. Only the
                client&apos;s certification date is still to be updated. To correct an answer,
                cancel and complete the form again.
              </Alert>
            )}

            <Paper variant="outlined" sx={{ ...cardSx, p: 2 }}>
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={2}
                alignItems={{ sm: "flex-start" }}
                justifyContent="space-between"
              >
                <TextField
                  size="small"
                  label="Certification valid until"
                  required
                  error={!certExpiresOn}
                  type="date"
                  value={certExpiresOn}
                  onChange={(event) => setCertExpiresOn(event.target.value)}
                  disabled={saving || !!recorded}
                  InputLabelProps={{ shrink: true }}
                  helperText={
                    !certExpiresOn
                      ? "Enter a certification expiry date before saving."
                      : templateExpired
                        ? undefined
                        : selectedForm.effectiveTo
                          ? "Defaults to this form's expiry date"
                          : "Defaults to Sept 30, the end of the fiscal year"
                  }
                />
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip size="small" label={selectedForm.name} sx={metaChipSx} />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<DownloadIcon />}
                    onClick={() => void handleDownload(recorded)}
                    sx={secondaryButtonSx}
                  >
                    Download ZIP
                  </Button>
                </Stack>
              </Stack>
            </Paper>

            <Box
              component="iframe"
              title="Completed TEFAP form"
              src={previewUrl}
              sx={{ width: "100%", height: "55vh", border: "1px solid rgba(0,0,0,0.12)" }}
            />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={saving && !profileSaved} sx={quietButtonSx}>
          {profileSaved ? "Close" : "Cancel"}
        </Button>
        {step === 1 && (
          <>
            <Button onClick={() => setStep(0)} sx={quietButtonSx}>
              Back
            </Button>
            <Button
              variant="contained"
              onClick={() => void handleReview()}
              disabled={loading}
              sx={primaryButtonSx}
            >
              Review
            </Button>
          </>
        )}
        {step === 2 && (
          <>
            {/* Hidden once the submission is recorded: going back would edit
                answers that the stored record can no longer be updated to match. */}
            {!recorded && (
              <Button onClick={() => setStep(1)} disabled={saving} sx={quietButtonSx}>
                Back
              </Button>
            )}
            {archiveError?.retry !== false && (
              <Button
                variant="contained"
                onClick={() => void handleSave()}
                disabled={saving || !certExpiresOn}
                startIcon={
                  saving ? (
                    <CircularProgress size={16} sx={{ color: "var(--color-white)" }} />
                  ) : undefined
                }
                sx={primaryButtonSx}
              >
                {saving
                  ? "Saving..."
                  : profileSaved
                    ? "Retry archive"
                    : recorded
                      ? "Retry"
                      : "Save"}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default TefapFillDialog;
