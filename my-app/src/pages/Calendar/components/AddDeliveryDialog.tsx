import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { GlobalStyles } from "@mui/material";
import Dialog from "@mui/material/Dialog";
import DialogTitle from "@mui/material/DialogTitle";
import DialogContent from "@mui/material/DialogContent";
import DialogActions from "@mui/material/DialogActions";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Tooltip from "@mui/material/Tooltip";
import TextField from "@mui/material/TextField";
import DateField from "./DateField";
import Button from "@mui/material/Button";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import Select from "@mui/material/Select";
import MenuItem from "@mui/material/MenuItem";
import Autocomplete from "@mui/material/Autocomplete";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import CalendarMultiSelect from "./CalendarMultiSelect";
import type { DateLimit, NewDelivery } from "../../../types/calendar-types";
import type { ClientProfile } from "../../../types/client-types";
import { DayPilot } from "@daypilot/daypilot-lite-react";
import { validateDeliveryDateRange } from "../../../utils/dateValidation";
import { clientService } from "../../../services/client-service";
import { deliveryDate } from "../../../utils/deliveryDate";
import { isTefapCertValid } from "../../../utils/tefapCert";
import { DeliveryService } from "../../../services";
import {
  calculateRecurrenceDates,
  generateMonthlyRecurrencePatternDates,
  WeekPosition,
  PatternDayOfWeek,
} from "./CalendarUtils";
import {
  buildDailyLimitsMap,
  buildProjectedCapacityWarnings,
  CapacityWarningEntry,
} from "./capacityStatus";
import CapacityWarningPanel from "./CapacityWarningPanel";

interface AddDeliveryDialogProps {
  open: boolean;
  onClose: () => void;
  onAddDelivery: (newDelivery: NewDelivery) => void | Promise<void>;
  clients: ClientProfile[];
  limits: number[];
  dailyLimits: DateLimit[];
  clientsLoaded?: boolean;
  startDate: DayPilot.Date;
  preSelectedClient?: {
    clientId: string;
    clientName: string;
    clientProfile: ClientProfile;
    targetRecurrenceId?: string;
  };
}

type ClientSearchResult = Pick<
  ClientProfile,
  "uid" | "firstName" | "lastName" | "address" | "activeStatus"
>;

function convertToMMDDYYYY(dateStr: string): string {
  if (!dateStr) return "";
  if (dateStr.match(/^\d{2}\/\d{2}\/\d{4}$/)) {
    return dateStr;
  }
  if (dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
    const [year, month, day] = dateStr.split("-");
    return `${month}/${day}/${year}`;
  }
  return dateStr;
}

function convertToYYYYMMDD(dayPilotDate: DayPilot.Date): string {
  try {
    return dayPilotDate.toString("yyyy-MM-dd");
  } catch {
    return "";
  }
}

const AddDeliveryDialog: React.FC<AddDeliveryDialogProps> = (props) => {
  const {
    open,
    onClose,
    onAddDelivery,
    clients,
    limits,
    dailyLimits,
    clientsLoaded,
    preSelectedClient,
    startDate,
  } = props;
  const [formError, setFormError] = useState<string>("");
  const [capacityWarnings, setCapacityWarnings] = useState<CapacityWarningEntry[]>([]);
  const [capacityWarningError, setCapacityWarningError] = useState<string>("");
  const [capacityWarningAcknowledged, setCapacityWarningAcknowledged] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<ClientSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedClientProfile, setSelectedClientProfile] = useState<ClientProfile | null>(
    preSelectedClient?.clientProfile ?? null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const dailyLimitsMap = useMemo(() => buildDailyLimitsMap(dailyLimits), [dailyLimits]);
  const startDateKey = useMemo(() => convertToYYYYMMDD(startDate), [startDate]);
  const wasOpenRef = useRef(false);

  // A date input whose min is after its max disables every day in the browser's calendar, so the
  // picker opens but nothing in it can be clicked. Drop the max in that case and let
  // getDateWindowError explain the conflict instead of handing the user a dead calendar.
  const resolvePickerMax = useCallback(
    (minISO?: string | null, maxISO?: string | null): string | undefined => {
      if (!maxISO) return undefined;
      if (minISO && minISO > maxISO) return undefined;
      return maxISO;
    },
    []
  );

  const clampDateToClientWindow = useCallback(
    (dateISO: string, startISO?: string | null, endISO?: string | null): string => {
      let nextDate = dateISO;
      if (startISO && nextDate < startISO) {
        nextDate = startISO;
      }
      if (endISO && nextDate > endISO) {
        nextDate = endISO;
      }
      return nextDate;
    },
    []
  );

  const [clientStartDateISO, setClientStartDateISO] = useState<string | null>(() => {
    if (preSelectedClient?.clientProfile?.startDate) {
      return deliveryDate.tryToISODateString(preSelectedClient.clientProfile.startDate);
    }
    return null;
  });
  const [clientEndDateISO, setClientEndDateISO] = useState<string | null>(() => {
    if (preSelectedClient?.clientProfile?.endDate) {
      return deliveryDate.tryToISODateString(preSelectedClient.clientProfile.endDate);
    }
    return null;
  });

  const getDateWindowError = useCallback(
    (dateISO: string): string | undefined => {
      if (clientStartDateISO && dateISO < clientStartDateISO) {
        return `Delivery date cannot be before client start date (${convertToMMDDYYYY(
          clientStartDateISO
        )}).`;
      }

      if (clientEndDateISO && dateISO > clientEndDateISO) {
        return `Delivery date cannot be after client end date (${convertToMMDDYYYY(
          clientEndDateISO
        )}).`;
      }

      return undefined;
    },
    [clientEndDateISO, clientStartDateISO]
  );

  const buildInitialDeliveryState = useCallback((): NewDelivery => {
    const defaultDate = startDateKey;

    if (!preSelectedClient) {
      return {
        clientId: "",
        clientName: "",
        deliveryDate: defaultDate,
        recurrence: "None",
        repeatsEndDate: "",
        targetRecurrenceId: undefined,
      };
    }

    let name = preSelectedClient.clientName;
    if (!name || name.trim() === "") {
      const { firstName, lastName } = preSelectedClient.clientProfile;
      name = firstName && lastName ? `${firstName} ${lastName}` : "";
    }

    let effectiveDeliveryDate = defaultDate;
    const startISO = preSelectedClient.clientProfile.startDate
      ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.startDate)
      : null;
    const endISO = preSelectedClient.clientProfile.endDate
      ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.endDate)
      : null;
    effectiveDeliveryDate = clampDateToClientWindow(effectiveDeliveryDate, startISO, endISO);

    return {
      clientId: preSelectedClient.clientId,
      clientName: name,
      deliveryDate: effectiveDeliveryDate,
      recurrence:
        (preSelectedClient.clientProfile.recurrence as
          | "None"
          | "Weekly"
          | "2x-Monthly"
          | "Monthly"
          | "Custom") || "None",
      repeatsEndDate: convertToMMDDYYYY(preSelectedClient.clientProfile.endDate || ""),
      // Add dialog must be additive; never hydrate series-replacement targets here.
      targetRecurrenceId: undefined,
    };
  }, [clampDateToClientWindow, preSelectedClient, startDateKey]);

  const resetCapacityWarningState = useCallback(() => {
    setCapacityWarnings([]);
    setCapacityWarningError("");
    setCapacityWarningAcknowledged(false);
  }, []);
  const shouldPauseForCapacityWarning = useCallback(
    (hasWarning: boolean) => {
      if (hasWarning && !capacityWarningAcknowledged) {
        setCapacityWarningAcknowledged(true);
        return true;
      }
      if (!hasWarning) {
        setCapacityWarningAcknowledged(false);
      }
      return false;
    },
    [capacityWarningAcknowledged]
  );

  useEffect(() => {
    const didOpen = open && !wasOpenRef.current;
    wasOpenRef.current = open;

    if (!didOpen) {
      return;
    }

    if (preSelectedClient) {
      const startISO = preSelectedClient.clientProfile.startDate
        ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.startDate)
        : null;
      const endISO = preSelectedClient.clientProfile.endDate
        ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.endDate)
        : null;
      setClientStartDateISO(startISO);
      setClientEndDateISO(endISO);
      setSelectedClientProfile(preSelectedClient.clientProfile);
      setNewDelivery(buildInitialDeliveryState());
      return;
    }

    setClientStartDateISO(null);
    setClientEndDateISO(null);
    setSelectedClientProfile(null);
    setNewDelivery(buildInitialDeliveryState());
  }, [buildInitialDeliveryState, open, preSelectedClient, startDateKey]);

  const [newDelivery, setNewDelivery] = useState<NewDelivery>(() => buildInitialDeliveryState());

  const [customDates, setCustomDates] = useState<Date[]>([]);
  const [weekPosition, setWeekPosition] = useState<WeekPosition>("first");
  const [patternDayOfWeek, setPatternDayOfWeek] = useState<PatternDayOfWeek>("monday");
  const [startDateError, setStartDateError] = useState<string>("");
  const [endDateError, setEndDateError] = useState<string>("");

  useEffect(() => {
    setFormError("");
    resetCapacityWarningState();
  }, [newDelivery, customDates, startDateError, endDateError, resetCapacityWarningState]);
  const isFormValid = (() => {
    const isValidDateFormat = (dateStr: string) => {
      if (!dateStr) return false;
      return /^\d{2}\/\d{2}\/\d{4}$/.test(dateStr) || /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
    };
    if (typeof formError === "string" && formError.trim() !== "") return false;
    if (!newDelivery.clientName) return false;
    const hasStartDateError = typeof startDateError === "string" && startDateError.trim() !== "";
    const hasEndDateError = typeof endDateError === "string" && endDateError.trim() !== "";
    const hasDeliveryDateError =
      typeof newDelivery._deliveryDateError === "string" &&
      newDelivery._deliveryDateError.trim() !== "";
    const hasRepeatsEndDateError =
      typeof newDelivery._repeatsEndDateError === "string" &&
      newDelivery._repeatsEndDateError.trim() !== "";
    if (newDelivery.recurrence === "None") {
      if (hasStartDateError || hasDeliveryDateError) return false;
      return isValidDateFormat(newDelivery.deliveryDate);
    }
    if (["Weekly", "2x-Monthly", "Monthly"].includes(newDelivery.recurrence)) {
      if (!newDelivery.deliveryDate || !newDelivery.repeatsEndDate) return false;
      if (hasStartDateError || hasEndDateError || hasDeliveryDateError || hasRepeatsEndDateError)
        return false;
      return (
        isValidDateFormat(newDelivery.deliveryDate) && isValidDateFormat(newDelivery.repeatsEndDate)
      );
    }
    if (newDelivery.recurrence === "Monthly-Pattern") {
      if (!newDelivery.deliveryDate || !newDelivery.repeatsEndDate) return false;
      if (hasStartDateError || hasEndDateError || hasDeliveryDateError || hasRepeatsEndDateError)
        return false;
      return (
        isValidDateFormat(newDelivery.deliveryDate) && isValidDateFormat(newDelivery.repeatsEndDate)
      );
    }
    if (newDelivery.recurrence === "Custom") {
      if (hasEndDateError || hasRepeatsEndDateError) return false;
      return customDates.length > 0;
    }
    return false;
  })();

  const handleClientSearch = useCallback(
    async (searchTerm: string) => {
      setSearchLoading(true);
      try {
        if (clientsLoaded && clients.length > 0) {
          const searchLower = searchTerm.toLowerCase().trim();
          const sortedClients = [...clients].sort((a, b) => {
            const lastCompare = (a.lastName || "").localeCompare(b.lastName || "", undefined, {
              sensitivity: "base",
            });
            if (lastCompare !== 0) return lastCompare;
            return (a.firstName || "").localeCompare(b.firstName || "", undefined, {
              sensitivity: "base",
            });
          });

          const filtered = searchLower
            ? sortedClients
                .filter((client) => {
                  const fullName = `${client.firstName} ${client.lastName}`.toLowerCase();
                  return fullName.includes(searchLower);
                })
                .slice(0, 50)
                .map((client) => ({
                  uid: client.uid,
                  firstName: client.firstName,
                  lastName: client.lastName,
                  address: client.address,
                  activeStatus: client.activeStatus,
                }))
            : sortedClients.slice(0, 50).map((client) => ({
                uid: client.uid,
                firstName: client.firstName,
                lastName: client.lastName,
                address: client.address,
                activeStatus: client.activeStatus,
              }));
          setSearchResults(filtered);
        } else {
          const results = await clientService.searchClientsByName(searchTerm);
          setSearchResults(results);
        }
      } catch (error) {
        console.error("Error searching clients:", error);
        setSearchResults([]);
      } finally {
        setSearchLoading(false);
      }
    },
    [clientsLoaded, clients]
  );

  useEffect(() => {
    if (open && !preSelectedClient) {
      handleClientSearch("");
    }
  }, [open, preSelectedClient, handleClientSearch]);

  useEffect(() => {
    if (newDelivery.recurrence !== "None" && newDelivery.repeatsEndDate) {
      const normalizedRepeatsEndDate = deliveryDate.tryToISODateString(newDelivery.repeatsEndDate);
      if (clientEndDateISO && normalizedRepeatsEndDate && normalizedRepeatsEndDate > clientEndDateISO) {
        setStartDateError("");
        setEndDateError(
          `End date cannot be after client end date (${convertToMMDDYYYY(clientEndDateISO)}).`
        );
        return;
      }
    }

    if (
      newDelivery.recurrence !== "None" &&
      newDelivery.recurrence !== "Custom" &&
      newDelivery.deliveryDate &&
      newDelivery.repeatsEndDate
    ) {
      const validation = validateDeliveryDateRange(
        newDelivery.deliveryDate,
        newDelivery.repeatsEndDate
      );
      setStartDateError(validation.startDateError || "");
      const endDateFormatValid =
        /^\d{2}\/\d{2}\/\d{4}$/.test(newDelivery.repeatsEndDate) ||
        /^\d{4}-\d{2}-\d{2}$/.test(newDelivery.repeatsEndDate);
      if (!endDateFormatValid) {
        setEndDateError("End date must be MM/DD/YYYY or YYYY-MM-DD");
      } else {
        setEndDateError(validation.endDateError || "");
      }
    } else {
      setStartDateError("");
      setEndDateError("");
    }
  }, [clientEndDateISO, newDelivery.deliveryDate, newDelivery.recurrence, newDelivery.repeatsEndDate]);

  const resetFormAndClose = () => {
    const resetStartDateISO = preSelectedClient?.clientProfile.startDate
      ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.startDate)
      : null;
    const resetEndDateISO = preSelectedClient?.clientProfile.endDate
      ? deliveryDate.tryToISODateString(preSelectedClient.clientProfile.endDate)
      : null;
    setClientStartDateISO(resetStartDateISO);
    setClientEndDateISO(resetEndDateISO);
    setNewDelivery(buildInitialDeliveryState());
    setSelectedClientProfile(preSelectedClient?.clientProfile || null);
    setCustomDates([]);
    setWeekPosition("first");
    setPatternDayOfWeek("monday");
    setStartDateError("");
    setEndDateError("");
    setFormError("");
    resetCapacityWarningState();
    onClose();
  };
  const handleSubmit = async () => {
    setFormError("");
    setCapacityWarningError("");
    if (!newDelivery.clientName || newDelivery.clientName.trim() === "") {
      setFormError("Please select a client");
      return;
    }
    if (!selectedClientProfile?.tefapCertDate) {
      setFormError("Cannot schedule a delivery until the TEFAP cert is set for this profile.");
      return;
    }
    // Every delivery date in the request has to fall on or before the cert's
    // expiry, not just the first one: a series can otherwise run past Sept 30.
    const tefapCertDate = selectedClientProfile.tefapCertDate;
    const certExpiresOnISO = deliveryDate.tryToISODateString(tefapCertDate);
    const certExpiryLabel = certExpiresOnISO ? convertToMMDDYYYY(certExpiresOnISO) : "";
    if (newDelivery.recurrence === "Custom") {
      // The single date field is hidden for Custom, so its stale value is not checked.
      if (customDates.some((date) => !isTefapCertValid(tefapCertDate, date))) {
        setFormError(
          `This client's TEFAP cert expires ${certExpiryLabel}. Remove the dates after it, or complete the current fiscal year's TEFAP form first.`
        );
        return;
      }
    } else {
      if (!isTefapCertValid(tefapCertDate, newDelivery.deliveryDate || deliveryDate.today())) {
        setFormError(
          "This client's TEFAP cert has expired. Complete the current fiscal year's TEFAP form before scheduling."
        );
        return;
      }
      if (
        newDelivery.recurrence !== "None" &&
        newDelivery.repeatsEndDate &&
        !isTefapCertValid(tefapCertDate, newDelivery.repeatsEndDate)
      ) {
        setEndDateError(`End date cannot be after the TEFAP cert expiry (${certExpiryLabel}).`);
        return;
      }
    }
    if (
      newDelivery.recurrence !== "None" &&
      newDelivery.recurrence !== "Custom" &&
      newDelivery.deliveryDate &&
      newDelivery.repeatsEndDate
    ) {
      const validation = validateDeliveryDateRange(
        newDelivery.deliveryDate,
        newDelivery.repeatsEndDate
      );
      if (!validation.isValid) {
        setStartDateError(validation.startDateError || "");
        setEndDateError(validation.endDateError || "");
        return;
      }
    }
    if (clientEndDateISO) {
      const normalizedDeliveryDate = deliveryDate.tryToISODateString(newDelivery.deliveryDate);
      if (normalizedDeliveryDate && normalizedDeliveryDate > clientEndDateISO) {
        setFormError(
          `Cannot schedule a delivery after the client's end date (${convertToMMDDYYYY(
            clientEndDateISO
          )}).`
        );
        return;
      }

      if (newDelivery.repeatsEndDate) {
        const normalizedRepeatsEndDate = deliveryDate.tryToISODateString(newDelivery.repeatsEndDate);
        if (normalizedRepeatsEndDate && normalizedRepeatsEndDate > clientEndDateISO) {
          setEndDateError(
            `End date cannot be after client end date (${convertToMMDDYYYY(clientEndDateISO)}).`
          );
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      const service = DeliveryService.getInstance();
      const existingEvents = await service.getEventsByClientId(newDelivery.clientId);
      const conflictingExistingDates = new Set(
        existingEvents
          .filter((event) => event.clientId === newDelivery.clientId)
          .map((event) => deliveryDate.toISODateString(event.deliveryDate))
      );

      const normalizedDeliveryDate =
        deliveryDate.tryToISODateString(newDelivery.deliveryDate) || "";
      const normalizedRepeatsEndDate =
        newDelivery.recurrence !== "None" && newDelivery.recurrence !== "Custom"
          ? deliveryDate.tryToISODateString(newDelivery.repeatsEndDate || "") || ""
          : "";

      if (
        newDelivery.recurrence !== "None" &&
        newDelivery.recurrence !== "Custom" &&
        (!normalizedRepeatsEndDate || normalizedRepeatsEndDate <= normalizedDeliveryDate)
      ) {
        setEndDateError("End date must be after delivery date for recurring deliveries.");
        return;
      }

      const normalizedCustomDates =
        newDelivery.recurrence === "Custom"
          ? customDates
              .map((date) => deliveryDate.tryToISODateString(date))
              .filter((d): d is string => !!d)
          : [];

      let candidateDates: string[] = [];
      if (newDelivery.recurrence === "Custom") {
        candidateDates = normalizedCustomDates;
      } else if (newDelivery.recurrence === "Monthly-Pattern") {
        if (normalizedDeliveryDate && normalizedRepeatsEndDate) {
          const patternDates = generateMonthlyRecurrencePatternDates({
            startDate: new Date(normalizedDeliveryDate + "T00:00:00"),
            endDate: new Date(normalizedRepeatsEndDate + "T00:00:00"),
            weekPosition,
            dayOfWeek: patternDayOfWeek,
          });
          candidateDates = patternDates
            .map((d) => {
              const mm = String(d.getMonth() + 1).padStart(2, "0");
              const dd = String(d.getDate()).padStart(2, "0");
              return `${d.getFullYear()}-${mm}-${dd}`;
            })
            .filter(Boolean);
        }
      } else if (normalizedDeliveryDate) {
        if (newDelivery.recurrence === "None") {
          candidateDates = [normalizedDeliveryDate];
        } else {
          candidateDates = calculateRecurrenceDates({
            ...newDelivery,
            deliveryDate: normalizedDeliveryDate,
          })
            .map((date) => deliveryDate.tryToISODateString(date))
            .filter((date): date is string => !!date);
        }
      }

      const uniqueCandidateDates = Array.from(new Set(candidateDates));

      if (!uniqueCandidateDates.length) {
        if (newDelivery.recurrence === "Monthly-Pattern") {
          const positionLabel =
            weekPosition.charAt(0).toUpperCase() + weekPosition.slice(1);
          const dayLabel =
            patternDayOfWeek.charAt(0).toUpperCase() + patternDayOfWeek.slice(1);
          setFormError(
            `No ${positionLabel} ${dayLabel} dates fall between the delivery date and end date. Try extending the end date.`
          );
        } else {
          setFormError("Please select at least one delivery date.");
        }
        return;
      }

      const nonConflictingCandidateDates = uniqueCandidateDates.filter(
        (date) => !conflictingExistingDates.has(date)
      );

      if (!nonConflictingCandidateDates.length) {
        setFormError(
          "All selected dates already have a delivery for this client. No new deliveries were added."
        );
        return;
      }

      if (clientStartDateISO) {
        const beforeStart = nonConflictingCandidateDates.find((date) => date < clientStartDateISO);
        if (beforeStart) {
          setFormError(
            `Cannot schedule a delivery before the client's start date (${convertToMMDDYYYY(
              clientStartDateISO
            )}).`
          );
          return;
        }
      }
      if (clientEndDateISO) {
        const afterEnd = nonConflictingCandidateDates.find((date) => date > clientEndDateISO);
        if (afterEnd) {
          setFormError(
            `Cannot schedule a delivery after the client's end date (${convertToMMDDYYYY(
              clientEndDateISO
            )}).`
          );
          return;
        }
      }

      const additionsByDate = nonConflictingCandidateDates.reduce(
        (acc, dateKey) => {
          acc[dateKey] = (acc[dateKey] || 0) + 1;
          return acc;
        },
        {} as Record<string, number>
      );
      const datesToCount = Object.keys(additionsByDate);

      try {
        const existingCounts = await service.getEventCountsForDates(datesToCount);
        const warningEntries = buildProjectedCapacityWarnings({
          dateAdjustments: additionsByDate,
          existingCounts,
          weeklyLimits: limits,
          dailyLimitsMap,
        });

        setCapacityWarnings(warningEntries);
        setCapacityWarningError("");
        if (shouldPauseForCapacityWarning(warningEntries.length > 0)) {
          return;
        }
      } catch (capacityError) {
        console.error("Error checking projected capacity:", capacityError);
        setCapacityWarnings([]);
        setCapacityWarningError("Could not verify capacity; you can still continue.");
        if (shouldPauseForCapacityWarning(true)) {
          return;
        }
      }

      setFormError("");
      const deliveryToSubmit: Partial<NewDelivery> = {
        ...newDelivery,
        // Defensive: prevent any caller-provided recurrence target from triggering replacement behavior.
        targetRecurrenceId: undefined,
      };
      if (newDelivery.recurrence === "Custom") {
        const uniqueCustomDates = Array.from(new Set(nonConflictingCandidateDates)).sort();
        deliveryToSubmit.customDates = uniqueCustomDates;
        deliveryToSubmit.deliveryDate = uniqueCustomDates[0] || normalizedDeliveryDate;
        deliveryToSubmit.repeatsEndDate = undefined;
      } else if (newDelivery.recurrence === "Monthly-Pattern") {
        const sortedDates = Array.from(new Set(nonConflictingCandidateDates)).sort();
        deliveryToSubmit.deliveryDate = sortedDates[0] || normalizedDeliveryDate;
        deliveryToSubmit.repeatsEndDate = normalizedRepeatsEndDate;
        deliveryToSubmit.monthlyPatternWeekPosition = weekPosition;
        deliveryToSubmit.monthlyPatternDayOfWeek = patternDayOfWeek;
        // Store all generated dates the same way Custom does so the service can create each one
        deliveryToSubmit.customDates = sortedDates;
      } else {
        deliveryToSubmit.deliveryDate = normalizedDeliveryDate;
        if (newDelivery.recurrence !== "None") {
          deliveryToSubmit.repeatsEndDate = normalizedRepeatsEndDate;
        }
      }

      await onAddDelivery(deliveryToSubmit as NewDelivery);
      setCustomDates([]);
      resetFormAndClose();
    } catch (error) {
      console.error("Error validating delivery dates:", error);
      const errorMessage =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message || "")
          : "";
      setFormError(errorMessage || "Unable to validate deliveries. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const getDisplayLabel = (option: ClientSearchResult) => {
    return `${option.firstName} ${option.lastName}`;
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!isSubmitting) {
          resetFormAndClose();
        }
      }}
      maxWidth="sm"
      fullWidth
      className="add-delivery-modal-root"
      sx={{ top: "-35px" }}
    >
      <DialogTitle>Add Delivery</DialogTitle>
      <GlobalStyles
        styles={{
          'body.add-delivery-modal-open [class*="MuiPaper-root"][class*="MuiPickerPopper-paper"]': {
            transform: "scale(0.8) !important",
            transformOrigin: "right top !important",
          },
        }}
      />
      <DialogContent sx={{ maxHeight: "70vh", overflowY: "auto", overflowX: "hidden" }}>
        {formError && <Typography sx={{ color: "red", mb: 2 }}>{formError}</Typography>}
        <CapacityWarningPanel
          warnings={capacityWarnings}
          warningError={capacityWarningError}
          formatDate={convertToMMDDYYYY}
          marginBottom={2}
        />
        <Box display="flex" flexDirection="column" gap={2}>
          {!preSelectedClient && (
            <Autocomplete
              fullWidth
              disableClearable
              options={searchResults}
              loading={searchLoading}
              getOptionLabel={getDisplayLabel}
              getOptionKey={(option: ClientSearchResult) => option.uid}
              getOptionDisabled={(option: ClientSearchResult) => option.activeStatus === false}
              filterOptions={(options: ClientSearchResult[]) => options}
              onInputChange={(event: React.ChangeEvent<unknown>, value: string) => {
                if (event && (event as unknown as { type: string }).type === "change") {
                  handleClientSearch(value);
                }
              }}
              value={
                newDelivery.clientId
                  ? searchResults.find((c: ClientSearchResult) => c.uid === newDelivery.clientId)
                  : undefined
              }
              sx={{
                width: "calc(100% + 48px)",
                ".MuiInputBase-root": {
                  width: "100%",
                  minWidth: "100%",
                },
                ".MuiOutlinedInput-root": {
                  width: "100%",
                  minWidth: "100%",
                  height: "56px",
                  minHeight: "56px",
                  boxSizing: "border-box",
                },
                ".MuiOutlinedInput-input": {
                  width: "100%",
                  height: "56px",
                  minHeight: "56px",
                  display: "flex",
                  alignItems: "center",
                  boxSizing: "border-box",
                },
                ".MuiAutocomplete-root": {
                  width: "100%",
                  minWidth: "100%",
                },
                ".MuiAutocomplete-popupIndicator": {
                  right: "30px !important",
                  top: "50%",
                  transform: "translateY(-50%)",
                  position: "absolute",
                },
              }}
              componentsProps={{
                popupIndicator: {
                  style: {
                    position: "absolute",
                    right: 14,
                    top: "50%",
                    transform: "translateY(-50%)",
                    pointerEvents: "none",
                  },
                },
              }}
              disablePortal={false}
              renderOption={(props: object, option: ClientSearchResult) => {
                const { key, ...otherProps } = props as { key: string };
                const isInactive = option.activeStatus === false;
                return (
                  <Box
                    component="li"
                    key={key}
                    {...otherProps}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      padding: "8px 16px",
                      width: "100%",
                      opacity: isInactive ? 0.6 : 1,
                    }}
                  >
                    <Tooltip
                      title={isInactive ? "Inactive profile" : "Active profile"}
                      placement="right"
                    >
                      {isInactive ? (
                        <CancelIcon
                          sx={{
                            color: "var(--color-text-tertiary)",
                            mr: 1,
                            fontSize: "1.25rem",
                            verticalAlign: "middle",
                          }}
                        />
                      ) : (
                        <CheckCircleIcon
                          sx={{
                            color: "var(--color-success-button)",
                            mr: 1,
                            fontSize: "1.25rem",
                            verticalAlign: "middle",
                          }}
                        />
                      )}
                    </Tooltip>
                    <Typography variant="body1" sx={{ flexShrink: 0 }}>
                      {getDisplayLabel(option)}
                    </Typography>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{
                        fontStyle: "italic",
                        marginLeft: "auto",
                        paddingLeft: "16px",
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {option.address || "No address"}
                    </Typography>
                  </Box>
                );
              }}
              onChange={async (
                event: React.SyntheticEvent,
                newValue: ClientSearchResult | null
              ) => {
                if (!newValue) {
                  setClientStartDateISO(null);
                  setClientEndDateISO(null);
                  setNewDelivery((prev) => ({
                    ...prev,
                    clientId: "",
                    clientName: "",
                    targetRecurrenceId: undefined,
                  }));
                  setSelectedClientProfile(null);
                } else {
                  const fullClient = await clientService.getClientById(newValue.uid);
                  if (!fullClient) return;

                  if (fullClient.activeStatus === false) {
                    setFormError("Cannot add deliveries for an inactive profile.");
                    return;
                  }

                  const startISO = fullClient.startDate
                    ? deliveryDate.tryToISODateString(fullClient.startDate)
                    : null;
                  const endISO = fullClient.endDate
                    ? deliveryDate.tryToISODateString(fullClient.endDate)
                    : null;
                  setClientStartDateISO(startISO);
                  setClientEndDateISO(endISO);
                  setSelectedClientProfile(fullClient);

                  const defaultEndDate = (() => {
                    const oneMonthFromNow = new Date();
                    oneMonthFromNow.setMonth(oneMonthFromNow.getMonth() + 1);
                    const month = (oneMonthFromNow.getMonth() + 1).toString().padStart(2, "0");
                    const day = oneMonthFromNow.getDate().toString().padStart(2, "0");
                    const year = oneMonthFromNow.getFullYear().toString();
                    return `${month}/${day}/${year}`;
                  })();
                  setNewDelivery((prev) => ({
                    ...prev,
                    clientId: fullClient.uid,
                    clientName: `${fullClient.firstName} ${fullClient.lastName}`,
                    deliveryDate: clampDateToClientWindow(
                      prev.deliveryDate || startDateKey,
                      startISO,
                      endISO
                    ),
                    recurrence:
                      (fullClient.recurrence as
                        | "None"
                        | "Weekly"
                        | "2x-Monthly"
                        | "Monthly"
                        | "Custom") || "Weekly",
                    repeatsEndDate: fullClient.endDate
                      ? convertToMMDDYYYY(fullClient.endDate)
                      : defaultEndDate,
                    targetRecurrenceId: undefined,
                  }));
                }
              }}
              popupIcon={
                <ArrowDropDownIcon
                  sx={{
                    position: "absolute",
                    right: "14px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    pointerEvents: "none",
                    color: "action.active",
                    fontSize: 24,
                  }}
                />
              }
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Client"
                  margin="normal"
                  fullWidth
                  variant="outlined"
                  size="medium"
                  InputLabelProps={{ shrink: true }}
                  sx={{
                    width: "100%",
                    ".MuiInputBase-root": { width: "100%" },
                    ".MuiOutlinedInput-root": {
                      width: "100%",
                      height: "56px",
                      minHeight: "56px",
                      boxSizing: "border-box",
                    },
                    ".MuiOutlinedInput-input": {
                      height: "56px",
                      minHeight: "56px",
                      display: "flex",
                      alignItems: "center",
                      boxSizing: "border-box",
                    },
                  }}
                />
              )}
            />
          )}

          {preSelectedClient && (
            <Box sx={{ mb: 2, p: 2, bgcolor: "grey.50", borderRadius: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Adding delivery for:
              </Typography>
              <Typography variant="h6" sx={{ fontWeight: 600 }}>
                {preSelectedClient.clientName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {preSelectedClient.clientProfile.address || "No address"}
              </Typography>
            </Box>
          )}

          {newDelivery.recurrence !== "Custom" ? (
            <>
              <TextField
                label="Delivery Date"
                type="date"
                value={newDelivery.deliveryDate || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  const isValidDate = /^\d{4}-\d{2}-\d{2}$/.test(val);
                  if (!isValidDate) {
                    setNewDelivery({
                      ...newDelivery,
                      deliveryDate: "",
                      _deliveryDateError: "Invalid date format. Please select a valid date.",
                    });
                    return;
                  }

                  setNewDelivery({
                    ...newDelivery,
                    deliveryDate: val,
                    _deliveryDateError: getDateWindowError(val),
                  });
                }}
                margin="normal"
                fullWidth
                required
                InputLabelProps={{ shrink: true }}
                error={Boolean(newDelivery._deliveryDateError)}
                helperText={newDelivery._deliveryDateError}
                inputProps={{
                  "data-testid": "date-input",
                  ...(clientStartDateISO ? { min: clientStartDateISO } : {}),
                  ...(clientEndDateISO ? { max: clientEndDateISO } : {}),
                }}
                sx={{
                  ".MuiOutlinedInput-root": {
                    '& input[type="date"]::-webkit-calendar-picker-indicator': {
                      position: "absolute",
                      right: "14px",
                      cursor: "pointer",
                    },
                  },
                  ".MuiOutlinedInput-input": {
                    display: "flex",
                    alignItems: "center",
                    paddingRight: "40px",
                  },
                }}
              />
              <Typography sx={{ color: "red" }}>{startDateError}</Typography>
            </>
          ) : null}

          <FormControl fullWidth variant="outlined" margin="normal" sx={{ width: "100%" }}>
            <InputLabel id="recurrence-label">Recurrence</InputLabel>
            <Select
              label="Recurrence"
              labelId="recurrence-label"
              value={newDelivery.recurrence}
              onChange={(e) => {
                const value = e.target.value as NewDelivery["recurrence"];
                setNewDelivery((prev) => ({
                  ...prev,
                  recurrence: value,
                  ...(value === "Custom"
                    ? { repeatsEndDate: undefined, customDates: undefined }
                    : { customDates: undefined }),
                }));
                if (value !== "Custom") setCustomDates([]);
              }}
              inputProps={{ "data-testid": "recurrence-select-input" }}
            >
              <MenuItem value="None">None</MenuItem>
              <MenuItem value="Weekly">Weekly</MenuItem>
              <MenuItem value="2x-Monthly">2x-Monthly</MenuItem>
              <MenuItem value="Monthly">Monthly (Every 4 Weeks)</MenuItem>
              <MenuItem value="Monthly-Pattern">Monthly Recurrence Pattern</MenuItem>
              <MenuItem value="Custom">Custom (Select Dates)</MenuItem>
            </Select>
          </FormControl>
        </Box>
        {newDelivery.recurrence === "Custom" ? (
          <>
            <Box
              sx={{
                mb: 2,
                p: 2,
                bgcolor: "info.50",
                border: "1px solid",
                borderColor: "info.200",
                borderRadius: 1,
                display: "flex",
                alignItems: "flex-start",
                gap: 1,
              }}
            >
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                For repeating monthly patterns like the third Friday, use{" "}
                <Box
                  component="span"
                  onClick={() => {
                    setNewDelivery((prev) => ({
                      ...prev,
                      recurrence: "Monthly-Pattern",
                      customDates: undefined,
                    }));
                    setCustomDates([]);
                  }}
                  sx={{
                    color: "primary.main",
                    textDecoration: "underline",
                    cursor: "pointer",
                    fontWeight: 500,
                  }}
                >
                  Monthly Recurrence Pattern
                </Box>
                .
              </Typography>
            </Box>
            <Typography variant="body1" sx={{ mb: 2 }}>
              Select Custom Dates
            </Typography>
            <CalendarMultiSelect
              selectedDates={customDates}
              setSelectedDates={setCustomDates}
              endDate={clientEndDateISO ? deliveryDate.toJSDate(clientEndDateISO) : undefined}
              minDate={clientStartDateISO ? deliveryDate.toJSDate(clientStartDateISO) : undefined}
            />
          </>
        ) : (
          <Box sx={{ mb: 2 }} />
        )}
        {newDelivery.recurrence === "Monthly-Pattern" ? (
          <>
            <Box
              sx={{
                mt: 1,
                mb: 2,
                p: 2,
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1,
              }}
            >
              <Typography variant="subtitle2" sx={{ mb: 2, fontWeight: 600 }}>
                Monthly Recurrence Pattern
              </Typography>
              <Typography variant="body2" sx={{ mb: 2, color: "text.secondary" }}>
                Create deliveries on the{" "}
                <strong>
                  {{ first: "First", second: "Second", third: "Third", fourth: "Fourth", last: "Last" }[weekPosition]}
                </strong>{" "}
                <strong>
                  {{ monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday" }[patternDayOfWeek]}
                </strong>{" "}
                of each month.
              </Typography>
              <Box sx={{ display: "flex", gap: 2 }}>
                <FormControl fullWidth variant="outlined" size="small">
                  <InputLabel id="week-position-label">Week position</InputLabel>
                  <Select
                    label="Week position"
                    labelId="week-position-label"
                    value={weekPosition}
                    onChange={(e) => setWeekPosition(e.target.value as WeekPosition)}
                  >
                    <MenuItem value="first">First</MenuItem>
                    <MenuItem value="second">Second</MenuItem>
                    <MenuItem value="third">Third</MenuItem>
                    <MenuItem value="fourth">Fourth</MenuItem>
                    <MenuItem value="last">Last</MenuItem>
                  </Select>
                </FormControl>
                <FormControl fullWidth variant="outlined" size="small">
                  <InputLabel id="day-of-week-label">Day of week</InputLabel>
                  <Select
                    label="Day of week"
                    labelId="day-of-week-label"
                    value={patternDayOfWeek}
                    onChange={(e) => setPatternDayOfWeek(e.target.value as PatternDayOfWeek)}
                  >
                    <MenuItem value="monday">Monday</MenuItem>
                    <MenuItem value="tuesday">Tuesday</MenuItem>
                    <MenuItem value="wednesday">Wednesday</MenuItem>
                    <MenuItem value="thursday">Thursday</MenuItem>
                    <MenuItem value="friday">Friday</MenuItem>
                    <MenuItem value="saturday">Saturday</MenuItem>
                    <MenuItem value="sunday">Sunday</MenuItem>
                  </Select>
                </FormControl>
              </Box>
            </Box>
            <DateField
              label="End Date"
              value={newDelivery.repeatsEndDate || ""}
              onChange={(dateStr: string) => {
                setNewDelivery({ ...newDelivery, repeatsEndDate: dateStr });
              }}
              required
              error={newDelivery._repeatsEndDateError}
              min={newDelivery.deliveryDate || clientStartDateISO || undefined}
              max={resolvePickerMax(
                newDelivery.deliveryDate || clientStartDateISO,
                clientEndDateISO
              )}
              setError={(err: string | null) => {
                setNewDelivery((prev: NewDelivery) => ({
                  ...prev,
                  _repeatsEndDateError: err || undefined,
                }));
              }}
            />
            <Typography sx={{ color: "red" }}>{endDateError}</Typography>
          </>
        ) : null}
        {newDelivery.recurrence !== "None" &&
        newDelivery.recurrence !== "Custom" &&
        newDelivery.recurrence !== "Monthly-Pattern" ? (
          <>
            <DateField
              label="End Date"
              value={newDelivery.repeatsEndDate || ""}
              onChange={(dateStr: string) => {
                setNewDelivery({
                  ...newDelivery,
                  repeatsEndDate: dateStr,
                });
              }}
              required={String(newDelivery.recurrence) !== "None"}
              error={newDelivery._repeatsEndDateError}
              min={newDelivery.deliveryDate || clientStartDateISO || undefined}
              max={resolvePickerMax(
                newDelivery.deliveryDate || clientStartDateISO,
                clientEndDateISO
              )}
              setError={(err: string | null) => {
                setNewDelivery((prev: NewDelivery) => ({
                  ...prev,
                  _repeatsEndDateError: err || undefined,
                }));
              }}
            />
            <Typography sx={{ color: "red" }}>{endDateError}</Typography>
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={resetFormAndClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button onClick={handleSubmit} variant="contained" disabled={!isFormValid || isSubmitting}>
          {capacityWarningAcknowledged && (capacityWarnings.length > 0 || capacityWarningError)
            ? "Continue anyway"
            : isSubmitting
            ? "Saving..."
            : "Add"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AddDeliveryDialog;
