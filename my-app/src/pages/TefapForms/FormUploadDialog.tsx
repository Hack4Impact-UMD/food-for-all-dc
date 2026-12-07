import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  CircularProgress,
  Chip,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from "@mui/material";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import type { TefapActor, TefapFormField, TefapPdfInspection } from "../../types/tefap-types";
import type { ClientProfile } from "../../types/client-types";
import { MAX_TEMPLATE_BYTES, tefapFormService } from "../../services/tefap-form-service";
import { clientService } from "../../services/client-service";
import { useNotifications } from "../../components/NotificationProvider";
import { buildInitialValues } from "../../utils/tefapPrefill";
import FieldMapper from "./FieldMapper";
import { tefapFiscalYearEnd } from "../../utils/tefapCert";
import { buildFieldsFromInspection } from "./tefapMapping";
import { metaChipSx, primaryButtonSx, quietButtonSx, secondaryButtonSx } from "./tefapStyles";

const STEPS = ["Upload", "Map fields", "Preview & submit"];

const megabytes = (bytes: number): string => `${Math.round((bytes / 1024 / 1024) * 10) / 10}MB`;

interface FormUploadDialogProps {
  actor: TefapActor;
  onStepChange: (step: number) => void;
  onSaved: () => void;
}

const FormUploadDialog: React.FC<FormUploadDialogProps> = ({ actor, onStepChange, onSaved }) => {
  const { showSuccess, showError } = useNotifications();

  const [file, setFile] = useState<File | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [inspection, setInspection] = useState<TefapPdfInspection | null>(null);
  const [fields, setFields] = useState<TefapFormField[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [certExpiresOn, setCertExpiresOn] = useState(() => tefapFiscalYearEnd());
  const [inspecting, setInspecting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState(0);
  const [previewing, setPreviewing] = useState(false);
  const [exampleClient, setExampleClient] = useState<ClientProfile | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const previewUrlRef = useRef("");

  const reset = useCallback(() => {
    setFile(null);
    setBytes(null);
    setInspection(null);
    setFields([]);
    setName("");
    setDescription("");
    setCertExpiresOn(tefapFiscalYearEnd());
    setInspecting(false);
    setDragging(false);
    setStep(0);
    onStepChange(0);
    setPreviewing(false);
    setExampleClient(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = "";
    }
    setPreviewUrl("");
    setSaving(false);
  }, [onStepChange]);

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    []
  );

  const handleFile = useCallback(
    async (picked: File | undefined) => {
      if (!picked) return;

      // Checked before the file is read. createForm enforces the same limit,
      // but only at save time - by which point the PDF has been buffered,
      // inspected, previewed and hand-mapped, and all of that work is lost.
      if (picked.size > MAX_TEMPLATE_BYTES) {
        showError(
          `"${picked.name}" is ${megabytes(picked.size)}, over the ` +
            `${megabytes(MAX_TEMPLATE_BYTES)} limit for a template.`
        );
        return;
      }

      setInspecting(true);
      try {
        const buffer = new Uint8Array(await picked.arrayBuffer());
        const { inspectPdf } = await import("../../utils/tefapPdf");
        const result = await inspectPdf(buffer);

        setFile(picked);
        setBytes(buffer);
        setInspection(result);
        setFields(buildFieldsFromInspection(result));
        setName(picked.name.replace(/\.pdf$/i, ""));
        setDescription("");
        setExampleClient(null);
        setPreviewUrl("");
        setStep(1);
        onStepChange(1);
      } catch (error) {
        showError(error instanceof Error ? error.message : "That file could not be read as a PDF.");
      } finally {
        setInspecting(false);
      }
    },
    [onStepChange, showError]
  );

  const handlePreview = useCallback(async () => {
    if (!bytes) return;

    setPreviewing(true);
    try {
      let client: ClientProfile | null = null;
      try {
        const { clients } = await clientService.getAllClients(1);
        client = clients[0] ?? null;
      } catch {
        // Example data is optional; a transient client read must not strand a
        // fully mapped template before Save becomes available.
      }

      const { fillPdf } = await import("../../utils/tefapPdf");
      const result = await fillPdf(bytes, fields, buildInitialValues(fields, client));
      const url = URL.createObjectURL(new Blob([result.bytes], { type: "application/pdf" }));
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = url;
      setPreviewUrl(url);
      setExampleClient(client);
      setStep(2);
      onStepChange(2);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to build the example preview.");
    } finally {
      setPreviewing(false);
    }
  }, [bytes, fields, onStepChange, showError]);

  const handleSave = useCallback(async () => {
    if (!file || !bytes || !inspection) return;

    setSaving(true);
    try {
      await tefapFormService.createForm(
        {
          name,
          description,
          file,
          fileName: file.name,
          pageCount: inspection.pageCount,
          fields,
          effectiveTo: certExpiresOn,
        },
        actor
      );

      showSuccess(`"${name}" is ready to use.`);
      reset();
      onSaved();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to save the form.");
    } finally {
      setSaving(false);
    }
  }, [
    actor,
    bytes,
    certExpiresOn,
    description,
    fields,
    file,
    inspection,
    name,
    onSaved,
    reset,
    showError,
    showSuccess,
  ]);

  const flaggedFieldNames = new Set(
    inspection?.diagnostics.flatMap((diagnostic) => diagnostic.fieldNames)
  );
  const choiceFields =
    inspection?.acroFields.filter(
      (field) =>
        flaggedFieldNames.has(field.name) && (field.type === "radio" || field.type === "checkbox")
    ) ?? [];
  const hasPdfWarnings = Boolean(inspection?.diagnostics.length);
  const pdfWarnings = hasPdfWarnings && (
    <Stack spacing={2}>
      {inspection?.diagnostics.map((diagnostic) => (
        <Alert key={diagnostic.code} severity="warning">
          <AlertTitle>
            {diagnostic.code === "shared-widgets" && "Check boxes that share one answer"}
            {diagnostic.code === "uninformative-name" && "Check unclear PDF field names"}
            {diagnostic.code === "no-acroform-fields" && "This PDF is not fillable"}
          </AlertTitle>
          <Typography variant="body2">
            <strong>Issue: </strong>
            {diagnostic.code === "shared-widgets" &&
              "The PDF links these boxes: checking one also checks the others."}
            {diagnostic.code === "uninformative-name" &&
              "These fields have unclear names inside the PDF itself."}
            {diagnostic.code === "no-acroform-fields" &&
              "There are no fillable fields in this PDF."}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            <strong>Fix in the PDF: </strong>
            {diagnostic.code === "shared-widgets" &&
              "If these boxes should be selected separately, ask the form's author to make them independent in the original PDF."}
            {diagnostic.code === "uninformative-name" &&
              "Rename these fields in the original PDF to match their questions."}
            {diagnostic.code === "no-acroform-fields" &&
              "Use a fillable copy, or continue and place fields manually."}
          </Typography>
          {diagnostic.fieldNames.length > 0 && (
            <Typography variant="body2" sx={{ mt: 1, overflowWrap: "anywhere" }}>
              Affected fields: {diagnostic.fieldNames.join(", ")}
            </Typography>
          )}
        </Alert>
      ))}
      {choiceFields.length > 0 && (
        <Alert severity="warning">
          <AlertTitle>Check how many answers each question allows</AlertTitle>
          <Typography variant="body2">
            Some questions allow one answer; others allow several. Follow the instructions on the
            PDF and check that you can select the allowed answers without changing a different
            question.
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            <strong>If the PDF behaves differently: </strong>
            Ask whoever supplied the form to fix the original PDF, then upload the corrected copy.
            This check does not mean the form is broken.
          </Typography>
          <Box component="details" sx={{ mt: 1 }}>
            <Box component="summary" sx={{ cursor: "pointer" }}>
              Details for the person fixing the form
            </Box>
            {choiceFields.map((field) => (
              <Box key={field.name} sx={{ mt: 1, overflowWrap: "anywhere" }}>
                <Typography variant="body2">
                  PDF field to check: {field.name}
                  {field.options?.length ? `: ${field.options.join(", ")}` : ""}
                </Typography>
                <Typography variant="body2">
                  {field.type === "radio"
                    ? "The PDF allows one selection among these choices."
                    : field.widgets.length > 1
                      ? `The PDF makes ${field.widgets.length} boxes change together.`
                      : "This box can be selected independently of other boxes."}
                </Typography>
              </Box>
            ))}
          </Box>
        </Alert>
      )}
      <Typography variant="body2">
        Problems with the PDF must be fixed in the original file. Changing labels here does not
        repair the PDF itself.
      </Typography>
      <Typography variant="body2">Warnings only. You can still upload and save.</Typography>
    </Stack>
  );

  return (
    <Box>
      <Stepper
        activeStep={step}
        alternativeLabel
        sx={{
          mb: 3,
          "& .MuiStepIcon-root.Mui-active, & .MuiStepIcon-root.Mui-completed": {
            color: "var(--color-primary)",
          },
          "& .MuiStepConnector-line": {
            borderColor: "var(--color-primary)",
            borderTopWidth: 3,
            opacity: 0.35,
          },
          "& .MuiStepConnector-root.Mui-active .MuiStepConnector-line, & .MuiStepConnector-root.Mui-completed .MuiStepConnector-line":
            {
              borderColor: "var(--color-primary)",
              opacity: 1,
            },
        }}
      >
        {STEPS.map((label) => (
          <Step key={label}>
            <StepLabel>{label}</StepLabel>
          </Step>
        ))}
      </Stepper>

      {step === 0 && (
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1 }}>
            Template file
          </Typography>
          <Box
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void handleFile(event.dataTransfer.files[0]);
            }}
            sx={{
              minHeight: 220,
              border: "1px dashed var(--color-primary)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              backgroundColor: dragging
                ? "var(--color-background-green-light)"
                : "var(--color-background-green-tint)",
              transition: "background-color 0.15s ease",
            }}
          >
            <Stack spacing={1} alignItems="center">
              <UploadFileIcon sx={{ fontSize: 42, color: "var(--color-primary)" }} />
              <Typography variant="body2">Drag and drop a PDF file here</Typography>
              <Typography variant="caption">or</Typography>
              <Button
                variant="contained"
                component="label"
                disabled={inspecting}
                sx={primaryButtonSx}
              >
                {inspecting ? "Reading..." : "Choose file"}
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  hidden
                  onChange={(event) => {
                    const picked = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void handleFile(picked);
                  }}
                />
              </Button>
              <Typography variant="caption" sx={{ color: "var(--color-text-medium-alt)" }}>
                Only PDF files are accepted.
              </Typography>
            </Stack>
          </Box>
        </Paper>
      )}

      {step === 1 && inspection && bytes && (
        <Box>
          <Stack spacing={2}>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label="Form name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                fullWidth
              />
              <TextField
                label="Certifications expire on"
                type="date"
                value={certExpiresOn}
                onChange={(event) => setCertExpiresOn(event.target.value)}
                required
                InputLabelProps={{ shrink: true }}
                sx={{ minWidth: 220 }}
                helperText="Usually Sept 30 of the form's fiscal year"
              />
            </Stack>

            <TextField
              label="Description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              fullWidth
              multiline
              minRows={2}
            />

            <Stack direction="row" spacing={1}>
              <Chip size="small" label={`${inspection.pageCount} pages`} sx={metaChipSx} />
              <Chip
                size="small"
                label={`${inspection.acroFields.length} fillable fields`}
                sx={metaChipSx}
              />
            </Stack>

            {pdfWarnings}

            <FieldMapper
              templateBytes={bytes}
              inspection={inspection}
              fields={fields}
              onChange={setFields}
            />
          </Stack>
        </Box>
      )}

      {step === 2 && (
        <Stack spacing={2}>
          {pdfWarnings}
          <Alert severity="info">
            {exampleClient
              ? `Previewing the mapped form with ${exampleClient.firstName ?? ""} ${exampleClient.lastName ?? ""}, the first client on file.`
              : "Previewing the mapped form with blank example values."}{" "}
            This does not change any client record.
          </Alert>
          <Box
            component="iframe"
            title="Filled TEFAP template preview"
            src={previewUrl}
            sx={{ width: "100%", height: "70vh", border: "1px solid var(--color-border-medium)" }}
          />
        </Stack>
      )}

      <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mt: 3 }}>
        {step > 0 && (
          <Button
            onClick={() => {
              const previousStep = step - 1;
              setStep(previousStep);
              onStepChange(previousStep);
            }}
            disabled={saving || previewing}
            sx={quietButtonSx}
          >
            Back
          </Button>
        )}
        {step === 1 && (
          <Button
            variant="contained"
            onClick={() => void handlePreview()}
            disabled={!name.trim() || !certExpiresOn || previewing}
            startIcon={previewing ? <CircularProgress size={16} color="inherit" /> : undefined}
            sx={primaryButtonSx}
          >
            {previewing ? "Building preview..." : "Preview"}
          </Button>
        )}
        {step === 2 && (
          <Stack direction="row" spacing={1}>
            <Button
              onClick={() => {
                setStep(1);
                onStepChange(1);
              }}
              disabled={saving}
              sx={secondaryButtonSx}
            >
              Edit mapping
            </Button>
            <Button
              variant="contained"
              onClick={() => void handleSave()}
              disabled={!name.trim() || !certExpiresOn || saving}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
              sx={primaryButtonSx}
            >
              {saving ? "Saving..." : "Save template"}
            </Button>
          </Stack>
        )}
      </Stack>
    </Box>
  );
};

export default FormUploadDialog;
