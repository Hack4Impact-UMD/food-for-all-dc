import { RowData as DeliveryRowData } from "./types/deliveryTypes";
import { Driver } from "../../types/calendar-types";
import { useCustomColumns, allowedPropertyKeys } from "../../hooks/useCustomColumns";
import { clientService } from "../../services/client-service";
import { LatLngTuple } from "leaflet";
import { UserType } from "../../types";
import { useAuth } from "../../auth/AuthProvider";
import EventCountHeader from "../../components/EventCountHeader";
import { useLimits } from "../Calendar/components/useLimits";
import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useSearchKeyAutocomplete } from "../../hooks/useSearchKeyAutocomplete";
import { useSavedSearches } from "../../hooks/useSavedSearches";
import AddCircleOutlineIcon from "@mui/icons-material/AddCircleOutline";
import { getEventsByViewType } from "../Calendar/components/getEventsByViewType";
import CircularProgress from "@mui/material/CircularProgress";
import { DayPilot } from "@daypilot/daypilot-lite-react";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { db } from "../../auth/firebaseConfig";
import dataSources from "../../config/dataSources";
import { ClientProfile } from "../../types/client-types";
import { isRenderableCoordinate } from "./utils/deliveryMapCounts";

import {
  parseSearchTermsProgressively,
  checkStringContains as utilCheckStringContains,
  checkStringEquals as utilCheckStringEquals,
  extractKeyValue,
  globalSearchMatch,
  isMappedSearchFieldVisible,
  isNoneSearchToken,
  normalizeSearchKeyword,
  splitFilterValues,
  TEFAP_CERT_DATE_SEARCH_ALIASES,
} from "../../utils/searchFilter";
import { query, Timestamp, updateDoc, where, orderBy, runTransaction } from "firebase/firestore";
import { TimeUtils } from "../../utils/timeUtils";
import { TableVirtuoso, TableVirtuosoHandle } from "react-virtuoso";
import { format, addDays } from "date-fns";
import AddIcon from "@mui/icons-material/Add";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import ArrowDropUpIcon from "@mui/icons-material/ArrowDropUp";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import ClearIcon from "@mui/icons-material/Clear";
import DeleteIcon from "@mui/icons-material/Delete";
import AssignmentIndIcon from "@mui/icons-material/AssignmentInd";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import PrintIcon from "@mui/icons-material/Print";
import GroupWorkIcon from "@mui/icons-material/GroupWork";
import TodayIcon from "@mui/icons-material/Today";
import UnfoldMoreIcon from "@mui/icons-material/UnfoldMore";

import "./DeliverySpreadsheet.css";
import "leaflet/dist/leaflet.css";
import PageDatePicker from "../../components/PageDatePicker/PageDatePicker";
import {
  Alert,
  Box,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
  IconButton,
  MenuItem,
  Select,
  FormControl,
  SelectChangeEvent,
  Menu,
  Chip,
  Tooltip,
} from "@mui/material";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { collection, getDocs, doc, setDoc } from "firebase/firestore";
import { auth } from "../../auth/firebaseConfig";
const ClusterMap = React.lazy(() => import("./ClusterMap"));
import AssignDriverPopup from "./components/AssignDriverPopup";
import GenerateClustersPopup from "./components/GenerateClustersPopup";
import SelectedDeliveriesControl from "./components/SelectedDeliveriesControl";
import RouteSearchSavedFilters from "./components/RouteSearchSavedFilters";
import RouteExportOptions, {
  RouteExportOption,
  RouteExportScope,
} from "./components/RouteExportOptions";
import RouteReportsPreview from "./components/RouteReportsPreview";
import { computeClientActiveStatus, getClientStatusPresentation } from "../../utils/clientStatus";
import LoadingIndicator from "../../components/LoadingIndicator/LoadingIndicator";
import { exportDeliveries, exportDoordashDeliveries, ExportFeedback } from "./RouteExport";
import Button from "@mui/material/Button";

import DietaryRestrictionsLegend from "../../components/DietaryRestrictionsLegend";
import { deliveryDate } from "../../utils/deliveryDate";
import { normalizeClientDatesForRead } from "../../utils/clientDate";
import { deliveryEventEmitter } from "../../utils/deliveryEventEmitter";
import { canChangeNewClientFlags } from "../../utils/newClientWeek";
import { useNotifications } from "../../components/NotificationProvider";
import {
  buildGeocodingAddress,
  formatAddressWithQuadrantAndUnit,
} from "../../utils/addressFormat";
import {
  ClientOverride,
  normalizeAssignmentValue,
  normalizeDriverAssignmentValue,
  resolveAssignmentValue,
} from "./utils/assignmentOverrides";
import { filterRowsForRouteReport, prepareRouteReportData } from "./utils/routeReportData";
import {
  assignDriverToRoutes,
  assignTimeToRoutes,
  ClusterDriverReplacementWarning,
  findRouteSlotConflict,
  getClusterDriverReplacementWarning,
  moveClientToCluster,
  moveClientsToCluster,
  renumberRoutesSequentially,
  RouteAssignmentMutationResult,
  RouteAssignmentState,
  RouteSlotConflict,
  sanitizeClientOverrides,
  updateClientRouteAssignment,
} from "./utils/routeAssignmentState";
import { TIME_SLOTS } from "./utils/timeSlots";
import { useTagColors } from "../../context/TagColorContext";
import { getReadableTagTextColor, getTagColor } from "../../utils/tagColors";
import { normalizeDeliveryTags } from "./utils/deliveryTags";
import { getClusterColor } from "./utils/clusterColors";
import {
  EMPTY_MAP_DELIVERY_SELECTION,
  mapDeliverySelectionReducer,
} from "./utils/mapDeliverySelection";

const DELIVERY_HISTORY_LOAD_WARNING =
  "Couldn't load delivery history, so new clients may not be flagged on route exports. Reload the page to try again.";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const formatTimestampLikeDate = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "";

  if (value instanceof Date) {
    return format(value, "MM/dd/yyyy");
  }

  if (
    typeof value === "object" &&
    value !== null &&
    "seconds" in value &&
    typeof (value as { seconds?: unknown }).seconds === "number"
  ) {
    return format(new Date((value as { seconds: number }).seconds * 1000), "MM/dd/yyyy");
  }

  if (typeof value === "string" && ISO_DATE_PATTERN.test(value.trim())) {
    const parsed = new Date(`${value}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? value : format(parsed, "MM/dd/yyyy");
  }

  if (Array.isArray(value)) {
    return value.join(", ");
  }

  if (typeof value === "object") {
    return "";
  }

  return String(value);
};

const renderSafeCellValue = (value: unknown): React.ReactNode => {
  if (React.isValidElement(value)) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.join(", ");
  }

  return formatTimestampLikeDate(value);
};

// Define a type for fields that can either be computed or direct keys of DeliveryRowData
type Field =
  | {
      key: "checkbox";
      label: "";
      type: "checkbox";
      compute?: never;
    }
  | {
      key: "fullname";
      label: "Client";
      type: "text";
      compute: (data: DeliveryRowData) => string;
    }
  | {
      key: "clusterIdChange";
      label: "Cluster ID";
      type: "select";
      compute?: (data: DeliveryRowData) => string;
    }
  | {
      key: Exclude<
        keyof Omit<DeliveryRowData, "id" | "firstName" | "lastName" | "deliveryDetails">,
        "coordinates"
      >;
      label: string;
      type: string;
      compute?: never;
    }
  | {
      key: "tags";
      label: "Tags";
      type: "text";
      compute: (data: DeliveryRowData) => string;
    }
  | {
      key: "assignedDriver";
      label: "Assigned Driver";
      type: "text";
      compute: (
        data: DeliveryRowData,
        clusters: Cluster[],
        clientOverrides?: ClientOverride[]
      ) => string;
    }
  | {
      key: "assignedTime";
      label: "Assigned Time";
      type: "text";
      compute: (
        data: DeliveryRowData,
        clusters: Cluster[],
        clientOverrides?: ClientOverride[]
      ) => string;
    }
  | {
      key: "deliveryDetails.deliveryInstructions";
      label: "Delivery Instructions";
      type: "text";
      compute: (data: DeliveryRowData) => string;
    };

// Export the Cluster interface
export interface Cluster {
  id: string;
  driver?: any;
  time: string;
  deliveries: string[];
}

interface ClusterDoc {
  docId: string;
  date: Timestamp;
  clusters: Cluster[];
  clientOverrides?: ClientOverride[];
}

const getClusterAssignmentValue = (
  clusters: Cluster[],
  clientId: string,
  key: "driver" | "time"
): string | undefined => {
  const cluster = clusters.find((candidate) => candidate.deliveries?.includes(clientId));
  const rawValue = key === "driver" ? cluster?.driver : cluster?.time;

  return key === "driver"
    ? normalizeDriverAssignmentValue(rawValue)
    : normalizeAssignmentValue(rawValue);
};

const formatAssignedTime = (time?: string): string => {
  const normalizedTime = normalizeAssignmentValue(time);
  if (!normalizedTime) {
    return "No time assigned";
  }

  const [hours, minutes] = normalizedTime.split(":");
  let hours12 = parseInt(hours, 10);
  const ampm = hours12 >= 12 ? "PM" : "AM";
  hours12 = hours12 % 12;
  hours12 = hours12 ? hours12 : 12;

  return `${hours12}:${minutes} ${ampm}`;
};

const normalizeClusterIdValue = (clusterId?: unknown): string => {
  if (typeof clusterId === "number" && Number.isFinite(clusterId)) {
    return String(clusterId);
  }

  return normalizeAssignmentValue(clusterId) || "";
};

const getNextClusterId = (clusterList: Array<Pick<Cluster, "id">>): string => {
  const numericIds = clusterList
    .map((cluster) => parseInt(normalizeClusterIdValue(cluster.id), 10))
    .filter((clusterId) => !Number.isNaN(clusterId));

  const maxId = numericIds.length > 0 ? Math.max(...numericIds) : 0;
  return String(maxId + 1);
};

const getClusterIdForClient = (
  clusterList: Array<Pick<Cluster, "id" | "deliveries">>,
  clientId: string
): string => {
  const normalizedClientId = normalizeAssignmentValue(clientId);
  if (!normalizedClientId) {
    return "";
  }

  let matchedClusterId = "";

  clusterList.forEach((cluster) => {
    const hasClient = (cluster.deliveries ?? []).some(
      (deliveryId) => normalizeAssignmentValue(deliveryId) === normalizedClientId
    );

    if (hasClient) {
      matchedClusterId = normalizeClusterIdValue(cluster.id);
    }
  });

  return matchedClusterId;
};

const getNestedPropertyValue = (source: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((currentValue, key) => {
    if (currentValue && typeof currentValue === "object" && key in currentValue) {
      return (currentValue as Record<string, unknown>)[key];
    }

    return undefined;
  }, source);

const compareClusterIds = (left: string, right: string) => {
  const leftNumber = parseInt(left, 10);
  const rightNumber = parseInt(right, 10);

  if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) {
    return leftNumber - rightNumber;
  }

  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
};

class RouteSlotConflictError extends Error {
  public readonly conflict: RouteSlotConflict;

  constructor(conflict: RouteSlotConflict) {
    super("Duplicate driver/time route assignment");
    this.name = "RouteSlotConflictError";
    this.conflict = conflict;
  }
}

const buildRouteSlotConflictMessage = (conflict: RouteSlotConflict): string =>
  `${conflict.driver} already has Route ${conflict.existingRouteId} at ${formatAssignedTime(
    conflict.time
  )}.`;

const formatDriverNameList = (driverNames: string[]): string => {
  if (driverNames.length === 0) {
    return "";
  }

  if (driverNames.length === 1) {
    return driverNames[0];
  }

  if (driverNames.length === 2) {
    return `${driverNames[0]} and ${driverNames[1]}`;
  }

  const [firstName, secondName, ...remainingNames] = driverNames;
  return `${firstName}, ${secondName}, and ${remainingNames.length} others`;
};

const addablePropertyKeyLabelMap: Record<string, string> = {
  address: "Address",
  adults: "Adults",
  children: "Children",
  famStartDate: "Fam Start Date",
  deliveryFreq: "Delivery Frequency",
  "deliveryDetails.dietaryRestrictions": "Dietary Restrictions",
  "deliveryDetails.dietaryRestrictions.dietaryPreferences": "Dietary Preferences",
  ethnicity: "Ethnicity",
  gender: "Gender",
  language: "Language",
  lifeChallenges: "Lifestyle Challenges",
  notes: "Notes",
  phone: "Phone",
  referralEntity: "Referral Entity",
  tags: "Tags",
  tefapCertDate: "TEFAP Cert",
  dob: "DOB",
  lastDeliveryDate: "Last Delivery Date",
};

const routeFieldMappings: Record<string, string[]> = {
  fullname: ["name", "client"],
  clusterIdChange: ["cluster", "cluster id", "clusterid", "route", "route id", "routeid"],
  tags: ["tags", "tag"],
  zipCode: ["zip", "zipcode", "zip code"],
  ward: ["ward"],
  assignedDriver: ["driver", "assigned driver"],
  assignedTime: ["time", "assigned time"],
  "deliveryDetails.deliveryInstructions": ["delivery instructions", "instructions"],
};

const routeCustomColumnMappings: Record<string, string[]> = {
  address: ["address"],
  adults: ["adults"],
  children: ["children"],
  famStartDate: ["fam start date", "family start date"],
  deliveryFreq: ["delivery freq", "delivery frequency"],
  "deliveryDetails.dietaryRestrictions": ["dietary restrictions", "dietary"],
  "deliveryDetails.dietaryRestrictions.dietaryPreferences": ["dietary preferences"],
  ethnicity: ["ethnicity"],
  gender: ["gender"],
  language: ["language"],
  lifeChallenges: ["lifestyle challenges", "life challenges"],
  notes: ["notes"],
  phone: ["phone"],
  referralEntity: ["referral entity", "referral"],
  tags: ["tags", "tag"],
  tefapCertDate: [...TEFAP_CERT_DATE_SEARCH_ALIASES],
  dob: ["dob"],
  lastDeliveryDate: ["last delivery date"],
};

const formatClusterDriverReplacementWarning = (
  routeIds: string[],
  incomingDriverName: string,
  warning: ClusterDriverReplacementWarning
): string => {
  const normalizedIncomingDriver = normalizeAssignmentValue(incomingDriverName) ?? "";
  const replacedDriverLabel = formatDriverNameList(warning.replacedDriverNames);
  const noRemainingDriverLabel = formatDriverNameList(warning.noRemainingRouteDriverNames);
  const replacedVerb = warning.replacedDriverNames.length === 1 ? "was" : "were";
  const noRemainingVerb = warning.noRemainingRouteDriverNames.length === 1 ? "has" : "have";

  let message =
    warning.routeCount === 1
      ? `Route ${normalizeClusterIdValue(routeIds[0])} now uses ${normalizedIncomingDriver}. ${replacedDriverLabel} ${replacedVerb} removed from this route.`
      : `Assigned ${normalizedIncomingDriver} to ${warning.routeCount} routes. Removed ${replacedDriverLabel} from those routes.`;

  if (warning.noRemainingRouteDriverNames.length > 0) {
    message += ` ${noRemainingDriverLabel} now ${noRemainingVerb} no remaining routes.`;
  }

  return message;
};

const dedupeClientsById = (clients: DeliveryRowData[]): DeliveryRowData[] => {
  const uniqueClients = new Map<string, DeliveryRowData>();

  clients.forEach((client) => {
    if (!uniqueClients.has(client.id)) {
      uniqueClients.set(client.id, client);
    }
  });

  return Array.from(uniqueClients.values());
};

const deriveDeliveryClientActiveStatus = (client: DeliveryRowData): boolean =>
  computeClientActiveStatus(
    client.startDate as Parameters<typeof computeClientActiveStatus>[0],
    client.endDate as Parameters<typeof computeClientActiveStatus>[1],
    typeof client.autoInactiveReason === "string" ? client.autoInactiveReason : null
  );

interface DeliveryEvent {
  id: string;
  assignedDriverId: string;
  assignedDriverName: string;
  clientId: string;
  clientName: string;
  deliveryDate: Date;
  time: string;
  recurrence: "None" | "Weekly" | "2x-Monthly" | "Monthly";
  repeatsEndOption?: "On" | "After";
  repeatsEndDate?: string;
  repeatsAfterOccurrences?: number;
}

// Define fields for table columns
const fields: Field[] = [
  {
    key: "checkbox",
    label: "",
    type: "checkbox",
  },
  {
    key: "fullname",
    label: "Client",
    type: "text",
    compute: (data: DeliveryRowData) => `${data.lastName}, ${data.firstName}`,
  },
  {
    key: "clusterIdChange",
    label: "Cluster ID",
    type: "select",
    compute: (data: DeliveryRowData) => {
      const cluster = data.clusterId;
      return cluster;
    },
  },
  {
    key: "tags",
    label: "Tags",
    type: "text",
    compute: (data: DeliveryRowData) => {
      const tags = normalizeDeliveryTags(data.tags);
      return tags.length > 0 ? tags.join(", ") : "None";
    },
  },
  { key: "zipCode", label: "Zip Code", type: "text" },
  { key: "ward", label: "Ward", type: "text" },
  {
    key: "assignedDriver",
    label: "Assigned Driver",
    type: "text",
    compute: (
      data: DeliveryRowData,
      clusters: Cluster[],
      clientOverrides: ClientOverride[] = []
    ) => {
      const override = clientOverrides.find((override) => override.clientId === data.id);
      const clusterDriver = getClusterAssignmentValue(clusters, data.id, "driver");
      const driver = resolveAssignmentValue(override?.driver, clusterDriver);

      return driver || "No driver assigned";
    },
  },
  {
    key: "assignedTime",
    label: "Assigned Time",
    type: "text",
    compute: (
      data: DeliveryRowData,
      clusters: Cluster[],
      clientOverrides: ClientOverride[] = []
    ) => {
      const override = clientOverrides.find((override) => override.clientId === data.id);
      const clusterTime = getClusterAssignmentValue(clusters, data.id, "time");
      const time = resolveAssignmentValue(override?.time, clusterTime);

      return formatAssignedTime(time);
    },
  },
  {
    key: "deliveryDetails.deliveryInstructions",
    label: "Delivery Instructions",
    type: "text",
    compute: (data: DeliveryRowData) => {
      const instructions = data.deliveryDetails?.deliveryInstructions;
      return instructions && instructions.trim() !== "" ? instructions : "No instructions";
    },
  },
];

// Type Guard to check if a field is a regular field
const isRegularField = (
  field: Field
): field is Extract<Field, { key: Exclude<keyof DeliveryRowData, "coordinates"> }> => {
  return (
    field.key !== "fullname" &&
    field.key !== "tags" &&
    field.key !== "assignedDriver" &&
    field.key !== "assignedTime" &&
    field.key !== "deliveryDetails.deliveryInstructions"
  );
};

const DeliverySpreadsheet: React.FC = () => {
  const tagColors = useTagColors();
  // For custom cluster dropdown menu anchor
  const [anchorEls, setAnchorEls] = useState<{ [rowId: string]: HTMLElement | null }>({});
  // Track temporary select value for each row to allow '__add__' selection
  const [selectValues, setSelectValues] = useState<{ [rowId: string]: string }>({});
  // Dummy state to force re-render of Select when needed
  const [selectResetKey, setSelectResetKey] = useState(0);
  // Ref map for each row's Select
  const selectRefs = React.useRef<{ [key: string]: HTMLInputElement | null }>({});
  // Ref for TableVirtuoso to enable scrolling to specific rows
  const virtuosoRef = React.useRef<TableVirtuosoHandle>(null);
  // Kept current so window.scrollToSpreadsheetRow never captures a stale closure
  const sortedRowsRef = React.useRef<typeof sortedRows>([]);
  // Workaround for opening modal after Select closes (track row id)
  const [pendingOpenAddClusterModalRow, setPendingOpenAddClusterModalRow] = useState<string | null>(
    null
  );

  // Effect: open modal if pendingOpenAddClusterModalRow is set
  useEffect(() => {
    if (pendingOpenAddClusterModalRow) {
      setAddClusterModalOpen(true);
      setNumClustersToAdd(1);
      setPendingOpenAddClusterModalRow(null);
      setSelectResetKey((prev) => prev + 1); // force Select to re-render
    }
  }, [pendingOpenAddClusterModalRow]);
  // Add Cluster Modal State (for "+" cluster add)
  const [addClusterModalOpen, setAddClusterModalOpen] = useState(false);
  const [numClustersToAdd, setNumClustersToAdd] = useState(1);
  // Reset clusters to empty for the current day
  const [isResetClustersConfirmOpen, setIsResetClustersConfirmOpen] = React.useState(false);

  const handleResetClusters = async () => {
    if (!clusterDoc) return;
    try {
      const clusterRef = doc(db, dataSources.firebase.clustersCollection, clusterDoc.docId);
      await updateDoc(clusterRef, { clusters: [], clientOverrides: [] });
      setClusters([]);
      setClientOverrides([]);
    } catch (error) {
      console.error("Error resetting clusters:", error);
    }
  };
  const testing = false;
  const { userRole, user } = useAuth();
  const limits = useLimits();
  const [rows, setRows] = useState<DeliveryRowData[]>([]);
  const [rawClientData, setRawClientData] = useState<DeliveryRowData[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [currentUserId, setCurrentUserId] = useState<string>(auth.currentUser?.uid ?? "guest");
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());

  const [popupMode, setPopupMode] = useState("");
  const [isMapCollapsed, setIsMapCollapsed] = useState(false);
  const [clusters, setClustersOriginal] = useState<Cluster[]>([]);
  const [selectedClusters, setSelectedClusters] = useState<Set<any>>(new Set());
  const [exportOption, setExportOption] = useState<RouteExportOption | null>(null);
  const [exportScope, setExportScope] = useState<RouteExportScope>("all");

  const [driversRefreshTrigger, setDriversRefreshTrigger] = useState<number>(0);
  const [mapDeliverySelection, dispatchMapDeliverySelection] = React.useReducer(
    mapDeliverySelectionReducer,
    EMPTY_MAP_DELIVERY_SELECTION
  );
  const { selectedDeliveryIds, visiblePopupDeliveryIds } = mapDeliverySelection;

  React.useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 260);

    return () => window.clearTimeout(timeoutId);
  }, [isMapCollapsed]);

  const normalizeClusters = React.useCallback((clusters: Cluster[]): Cluster[] => {
    const clustersById = new Map<string, Cluster>();

    clusters.forEach((cluster) => {
      const normalizedClusterId = normalizeClusterIdValue(cluster?.id);
      const normalizedDeliveries = Array.from(
        new Set(
          (cluster.deliveries ?? [])
            .map((deliveryId) => normalizeAssignmentValue(deliveryId))
            .filter((deliveryId): deliveryId is string => Boolean(deliveryId))
        )
      );

      if (!normalizedClusterId) {
        return;
      }

      const existingCluster = clustersById.get(normalizedClusterId);
      if (!existingCluster) {
        clustersById.set(normalizedClusterId, {
          ...cluster,
          id: normalizedClusterId,
          driver: normalizeDriverAssignmentValue(cluster.driver) ?? "",
          time: normalizeAssignmentValue(cluster.time) ?? "",
          deliveries: normalizedDeliveries,
        });
        return;
      }

      clustersById.set(normalizedClusterId, {
        ...existingCluster,
        driver:
          normalizeDriverAssignmentValue(existingCluster.driver) ??
          normalizeDriverAssignmentValue(cluster.driver) ??
          "",
        time:
          normalizeAssignmentValue(existingCluster.time) ??
          normalizeAssignmentValue(cluster.time) ??
          "",
        deliveries: Array.from(new Set([...existingCluster.deliveries, ...normalizedDeliveries])),
      });
    });

    return Array.from(clustersById.values()).sort((left, right) =>
      compareClusterIds(left.id, right.id)
    );
  }, []);

  const setClusters = React.useCallback(
    (clusters: Cluster[]): Cluster[] => {
      const normalizedClusters = normalizeClusters(clusters);
      setClustersOriginal(normalizedClusters);
      return normalizedClusters;
    },
    [normalizeClusters]
  );

  const parseDateFromUrl = (dateString: string | null): Date => {
    return deliveryDate.parseDateParam(dateString);
  };

  const [searchParams, setSearchParams] = useSearchParams();
  const initialDate = searchParams.get("date");
  const [selectedDate, setSelectedDate] = useState<Date>(parseDateFromUrl(initialDate));
  const selectedDateKey = useMemo(() => deliveryDate.toISODateString(selectedDate), [selectedDate]);
  const { showError, showInfo, showSuccess, showWarning } = useNotifications();

  const [deliveriesForDate, setDeliveriesForDate] = useState<
    Array<Omit<DeliveryEvent, "deliveryDate"> & { deliveryDate: Date | import("luxon").DateTime }>
  >([]);

  // Granular loading states for better UX
  const [isLoadingDeliveries, setIsLoadingDeliveries] = useState(false);
  const [isLoadingClientDetails, setIsLoadingClientDetails] = useState(false);
  const [isLoadingClusters, setIsLoadingClusters] = useState(true);
  const [isLoading, setIsLoading] = useState(false); // Still needed for clustering operations

  // Computed loading state - show loading only for critical operations
  const isMainLoading = isLoadingDeliveries || isLoadingClientDetails;
  const [clusterDoc, setClusterDoc] = useState<ClusterDoc | null>();
  const [clientOverrides, setClientOverrides] = useState<ClientOverride[]>([]);
  const deliveriesRequestIdRef = React.useRef(0);
  const clientDetailsRequestIdRef = React.useRef(0);
  const clustersRequestIdRef = React.useRef(0);
  const navigate = useNavigate();
  type ClusterAssignmentState = RouteAssignmentState<Cluster>;

  const handleAssignmentSaveError = React.useCallback(
    (error: unknown, fallbackMessage = "Unable to save route assignment. Please try again.") => {
      if (error instanceof RouteSlotConflictError) {
        showError(buildRouteSlotConflictMessage(error.conflict));
        return;
      }

      console.error("Error saving route assignment:", error);
      showError(fallbackMessage);
    },
    [showError]
  );

  const commitRouteAssignmentMutation = React.useCallback(
    async (
      projectNextState: (
        currentState: ClusterAssignmentState
      ) => RouteAssignmentMutationResult<Cluster>
    ): Promise<boolean> => {
      if (!clusterDoc?.docId) {
        return false;
      }

      const clusterRef = doc(db, dataSources.firebase.clustersCollection, clusterDoc.docId);

      const nextState = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(clusterRef);
        if (!snapshot.exists()) {
          throw new Error("Delivery routes are no longer available for this date.");
        }

        const docData = snapshot.data() as Partial<ClusterDoc>;
        const currentState: ClusterAssignmentState = {
          clusters: normalizeClusters(Array.isArray(docData.clusters) ? docData.clusters : []),
          clientOverrides: sanitizeClientOverrides(
            Array.isArray(docData.clientOverrides) ? docData.clientOverrides : []
          ),
        };

        const proposedState = projectNextState(currentState);
        const normalizedClusters = normalizeClusters(proposedState.clusters);
        const sanitizedOverrides = sanitizeClientOverrides(proposedState.clientOverrides);
        const conflict = findRouteSlotConflict(
          {
            clusters: normalizedClusters,
            clientOverrides: sanitizedOverrides,
          },
          proposedState.touchedRouteIds
        );

        if (conflict) {
          throw new RouteSlotConflictError(conflict);
        }

        transaction.update(clusterRef, {
          clusters: normalizedClusters,
          clientOverrides: sanitizedOverrides,
        });

        return {
          clusters: normalizedClusters,
          clientOverrides: sanitizedOverrides,
        };
      });

      setClustersOriginal(nextState.clusters);
      setClientOverrides(nextState.clientOverrides);
      setClusterDoc((previousDoc) =>
        previousDoc
          ? {
              ...previousDoc,
              clusters: nextState.clusters,
              clientOverrides: nextState.clientOverrides,
            }
          : previousDoc
      );

      return true;
    },
    [clusterDoc, normalizeClusters]
  );

  const getSelectedRouteIds = React.useCallback(
    () =>
      Array.from(selectedClusters)
        .map((cluster) => normalizeClusterIdValue(cluster?.id))
        .filter((routeId): routeId is string => Boolean(routeId)),
    [selectedClusters]
  );

  const handleRenumberClusters = React.useCallback(async (): Promise<boolean> => {
    try {
      const didSave = await commitRouteAssignmentMutation((currentState) =>
        renumberRoutesSequentially(currentState)
      );

      if (didSave) {
        setSelectedRows(new Set());
        setSelectedClusters(new Set());
      }

      return didSave;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to renumber clusters. Please try again.");
      return false;
    }
  }, [commitRouteAssignmentMutation, handleAssignmentSaveError]);

  // Sorting state - default to sorting by fullname (Client) in ascending order
  // Always default to sorting by name (fullname) ascending on first load or reload
  const [sortedColumn, setSortedColumn] = useState<string>(() => {
    // Ignore any persisted value, always default to fullname
    return "fullname";
  });
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(() => {
    // Ignore any persisted value, always default to asc
    return "asc";
  });

  const {
    customColumns,
    handleAddCustomColumn,
    handleCustomHeaderChange,
    handleRemoveCustomColumn,
  } = useCustomColumns({ page: "DeliverySpreadsheet" });

  const routeSearchKeySuggestions = useMemo(() => {
    const tableFieldLabels = fields
      .map((field) => field.label)
      .filter((label) => Boolean(label))
      .map((label) => label.toLowerCase());

    const fieldKeysAndAliases = Object.entries(routeFieldMappings)
      .flatMap(([fieldKey, aliases]) => [fieldKey, ...aliases])
      .map((suggestion) => suggestion.toLowerCase());

    const visibleCustomFieldLabels = customColumns
      .map((column) => column.propertyKey)
      .filter((propertyKey) => propertyKey !== "none")
      .flatMap((propertyKey) => [
        propertyKey,
        addablePropertyKeyLabelMap[propertyKey] ?? propertyKey,
        ...(routeCustomColumnMappings[propertyKey] ?? []),
      ])
      .map((label) => label.toLowerCase());

    return Array.from(new Set([...tableFieldLabels, ...fieldKeysAndAliases, ...visibleCustomFieldLabels]));
  }, [customColumns]);
  const searchAutocomplete = useSearchKeyAutocomplete({
    value: searchQuery,
    onValueChange: setSearchQuery,
    suggestions: routeSearchKeySuggestions,
  });
  const {
    savedSearches,
    saveCurrentSearch,
    applySavedSearch,
    overwriteSavedSearch,
    deleteSavedSearch,
  } = useSavedSearches(currentUserId);

  const handleSaveCurrentRouteSearch = React.useCallback(
    (searchName?: string) => {
      saveCurrentSearch(searchQuery, searchName);
    },
    [saveCurrentSearch, searchQuery]
  );

  const handleApplySavedRouteSearch = React.useCallback(
    (query: string) => {
      const savedItem = savedSearches.find((item) => item.query === query);
      applySavedSearch(
        query,
        (nextQuery) => {
          setSearchQuery(nextQuery);
          requestAnimationFrame(() => {
            const input = searchAutocomplete.inputRef.current;
            if (!input) return;
            input.focus();
            const end = nextQuery.length;
            input.setSelectionRange(end, end);
          });
        },
        savedItem?.name
      );
    },
    [applySavedSearch, savedSearches, searchAutocomplete.inputRef]
  );

  const handleOverwriteRouteSearch = React.useCallback(
    (name: string, newQuery: string) => {
      overwriteSavedSearch(name, newQuery);
    },
    [overwriteSavedSearch]
  );

  const handleDeleteRouteSearch = React.useCallback(
    (query: string) => {
      deleteSavedSearch(query);
    },
    [deleteSavedSearch]
  );

  // Function to trigger driver refresh across components
  const triggerDriverRefresh = () => {
    setDriversRefreshTrigger((prev) => prev + 1);
  };

  const notifyExportFeedback = React.useCallback(
    (feedback: ExportFeedback) => {
      switch (feedback.status) {
        case "success":
          showSuccess(feedback.message);
          break;
        case "warning":
          showWarning(feedback.message);
          break;
        case "info":
          showInfo(feedback.message);
          break;
        default:
          showError(feedback.message);
          break;
      }
    },
    [showError, showInfo, showSuccess, showWarning]
  );

  const assignTime = async (time: string): Promise<boolean> => {
    const selectedRouteIds = getSelectedRouteIds();
    if (!time || !selectedRouteIds.length) {
      return false;
    }

    try {
      const didSave = await commitRouteAssignmentMutation((currentState) =>
        assignTimeToRoutes(currentState, selectedRouteIds, time)
      );

      if (didSave) {
        resetSelections();
      }

      return didSave;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to assign time. Please try again.");
      return false;
    }
  };

  const assignDriverAndTime = async (driver: Driver | null, time: string): Promise<boolean> => {
    const selectedRouteIds = getSelectedRouteIds();
    if (!driver || !time || !selectedRouteIds.length) {
      return false;
    }

    const driverReplacementWarning = getClusterDriverReplacementWarning(
      { clusters, clientOverrides },
      selectedRouteIds,
      driver.name
    );

    try {
      const didSave = await commitRouteAssignmentMutation((currentState) => {
        const withDriver = assignDriverToRoutes(currentState, selectedRouteIds, driver.name);
        return assignTimeToRoutes(withDriver, selectedRouteIds, time);
      });

      if (didSave) {
        resetSelections();
        if (driverReplacementWarning) {
          showWarning(
            formatClusterDriverReplacementWarning(
              selectedRouteIds,
              driver.name,
              driverReplacementWarning
            )
          );
        }
      }

      return didSave;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to assign driver and time. Please try again.");
      return false;
    }
  };

  const clusterColorMap = React.useCallback((id: string): string => getClusterColor(id), []);

  // Calculate Cluster Options
  // Extend type for cluster options
  type ClusterOption = { value: string; label: string; color: string; isAdd?: boolean };
  const clusterOptions: ClusterOption[] = useMemo(() => {
    const uniqueIds = [...new Set(clusters.map((c) => c.id))];
    const availableIds = uniqueIds.sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const options: ClusterOption[] = availableIds.map((id) => ({
      value: id,
      label: id,
      color: clusterColorMap(id),
    }));
    // Add the special "+" option at the end only if clusters exist
    if (clusters.length > 0) {
      options.push({
        value: "__add__",
        label: "Add Cluster",
        color: "var(--color-border-input)",
        isAdd: true,
      });
    }
    return options;
  }, [clusters, clusterColorMap]);

  // fetch deliveries for the selected date
  // Centralized event query for deliveries
  const fetchDeliveriesForDate = React.useCallback(async (dateForFetch: Date) => {
    const requestId = ++deliveriesRequestIdRef.current;
    setIsLoadingDeliveries(true);

    try {
      const { updatedEvents } = await getEventsByViewType({
        viewType: "Day",
        currentDate: new DayPilot.Date(dateForFetch),
        clients: [] as ClientProfile[],
      });

      if (requestId !== deliveriesRequestIdRef.current) {
        return;
      }

      // Convert event type for spreadsheet compatibility
      const convertedEvents = updatedEvents
        .map((event) => {
          let deliveryDate = event.deliveryDate;
          // If it's a Firestore Timestamp, convert to JS Date
          if (
            deliveryDate &&
            typeof deliveryDate === "object" &&
            "seconds" in deliveryDate &&
            typeof deliveryDate.seconds === "number" &&
            typeof deliveryDate.toDate === "function"
          ) {
            deliveryDate = deliveryDate.toDate();
          }
          // Only allow JS Date or Luxon DateTime
          if (
            deliveryDate instanceof Date ||
            (deliveryDate &&
              typeof deliveryDate === "object" &&
              "isValid" in deliveryDate &&
              typeof deliveryDate.isValid === "boolean")
          ) {
            return {
              ...event,
              deliveryDate,
              recurrence: event.recurrence === "Custom" ? "None" : event.recurrence,
            };
          }
          // Otherwise, skip this event
          return null;
        })
        .filter(Boolean) as Array<
        Omit<DeliveryEvent, "deliveryDate"> & { deliveryDate: Date | import("luxon").DateTime }
      >;
      setDeliveriesForDate(convertedEvents);
      const fetchEndTime = performance.now();
    } catch (error) {
      const fetchEndTime = performance.now();

      if (requestId === deliveriesRequestIdRef.current) {
        setDeliveriesForDate([]);
      }
    } finally {
      if (requestId === deliveriesRequestIdRef.current) {
        setIsLoadingDeliveries(false);
      }
    }
  }, []);

  //when the user changes the date, fetch the deliveries for that date
  useEffect(() => {
    const currentFetchDate = selectedDate; // Capture date at effect run time
    fetchDeliveriesForDate(currentFetchDate);
    // No explicit cleanup needed with the check inside the async function
  }, [selectedDate, fetchDeliveriesForDate]);

  useEffect(() => {
    const requestId = ++clientDetailsRequestIdRef.current;

    const fetchDataAndGeocode = async () => {
      try {
        // Get the client IDs for the deliveries on the selected date
        const clientIds = deliveriesForDate
          .map((delivery) => delivery.clientId)
          .filter((id) => id && id.trim() !== "");

        // Firestore 'in' queries are limited to 10 items per query
        const chunkSize = 10;
        let clientsWithDeliveriesOnSelectedDate: DeliveryRowData[] = [];
        for (let i = 0; i < clientIds.length; i += chunkSize) {
          const chunk = clientIds.slice(i, i + chunkSize);
          if (chunk.length === 0) continue;
          const q = query(
            collection(db, dataSources.firebase.clientsCollection),
            where("__name__", "in", chunk)
          );
          const snapshot = await getDocs(q);
          const chunkData = snapshot.docs.map(
            (doc) =>
              normalizeClientDatesForRead({
                id: doc.id,
                ...doc.data(),
              }) as DeliveryRowData
          );
          clientsWithDeliveriesOnSelectedDate =
            clientsWithDeliveriesOnSelectedDate.concat(chunkData);
        }
        const uniqueClients = dedupeClientsById(clientsWithDeliveriesOnSelectedDate);
        const uniqueClientIds = uniqueClients.map((client) => client.id).filter(Boolean);
        const deliverySummaries =
          uniqueClientIds.length > 0
            ? await clientService.getClientDeliverySummaries(uniqueClientIds).catch((error) => {
                console.error("Failed to load delivery summaries for route clients:", error);
                if (requestId === clientDetailsRequestIdRef.current) {
                  showWarning(DELIVERY_HISTORY_LOAD_WARNING);
                }
                return new Map();
              })
            : new Map();

        const enrichedClients = uniqueClients.map((client) => ({
          ...client,
          activeStatus: deriveDeliveryClientActiveStatus(client),
          missedStrikeCount: deliverySummaries.get(client.id)?.missedStrikeCount ?? 0,
          firstDeliveryDate: deliverySummaries.get(client.id)?.firstDeliveryDate ?? "",
        }));

        if (requestId !== clientDetailsRequestIdRef.current) {
          return;
        }

        setRawClientData(enrichedClients);

        // Identify missing client profiles
        const foundClientIds = new Set(enrichedClients.map((client) => client.id));
        const missingClientIds = clientIds.filter((id) => !foundClientIds.has(id));
        if (missingClientIds.length > 0) {
          console.warn("Missing client profiles for delivery events:", missingClientIds);
        }
        const processEndTime = performance.now();
      } catch (error) {
        const processEndTime = performance.now();

        if (requestId === clientDetailsRequestIdRef.current) {
          setRawClientData([]);
        }
      } finally {
        if (requestId === clientDetailsRequestIdRef.current) {
          setIsLoadingClientDetails(false);
        }
      }
    };

    if (deliveriesForDate.length > 0) {
      // Set loading to true *before* starting the async fetch/geocode process
      setIsLoadingClientDetails(true);
      fetchDataAndGeocode();
    } else {
      // If deliveries are empty (either initially or after fetch),
      // ensure client data is clear and loading is stopped.
      setRawClientData([]);
      // Do NOT clear clusters here, as they are fetched independently
      setIsLoadingClientDetails(false);
    }

    return () => {
      if (requestId === clientDetailsRequestIdRef.current) {
        clientDetailsRequestIdRef.current += 1;
      }
    };
  }, [deliveriesForDate, showWarning]);

  // Changes on other dates can still move a client's first delivery into or out of the
  // selected week, so re-read first delivery dates for the clients already loaded.
  const rawClientDataRef = React.useRef(rawClientData);
  rawClientDataRef.current = rawClientData;
  const refreshFirstDeliveryDates = React.useCallback(async () => {
    const clientIds = rawClientDataRef.current.map((client) => client.id).filter(Boolean);
    if (clientIds.length === 0) {
      return;
    }

    try {
      const summaries = await clientService.getClientDeliverySummaries(clientIds);
      setRawClientData((currentClients) =>
        currentClients.map((client) =>
          summaries.has(client.id)
            ? { ...client, firstDeliveryDate: summaries.get(client.id)?.firstDeliveryDate ?? "" }
            : client
        )
      );
    } catch (error) {
      console.error("Failed to refresh first delivery dates for route clients:", error);
      showWarning(DELIVERY_HISTORY_LOAD_WARNING);
    }
  }, [showWarning]);

  // ProtectedRoute owns the redirect; this only tracks whose saved searches to load.
  React.useEffect(() => {
    setCurrentUserId(user?.uid ?? "guest");
  }, [user]);

  //control popup state

  // Helper function to determine if a field is a regular (non-computed) field

  const fetchClustersFromToday = React.useCallback(
    async (dateForFetch: Date) => {
      const requestId = ++clustersRequestIdRef.current;
      setIsLoadingClusters(true);

      try {
        const { start, endExclusive } = deliveryDate.getUTCDateBounds(dateForFetch);

        const clustersCollectionRef = collection(db, dataSources.firebase.clustersCollection);
        const q = query(
          clustersCollectionRef,
          where("date", ">=", Timestamp.fromDate(start)),
          where("date", "<", Timestamp.fromDate(endExclusive)),
          orderBy("date", "asc")
        );

        const clustersSnapshot = await getDocs(q);

        if (requestId !== clustersRequestIdRef.current) {
          return;
        }

        if (!clustersSnapshot.empty) {
          // There should only be one document per date
          const doc = clustersSnapshot.docs[0];
          const clustersData = {
            docId: doc.id,
            date: doc.data().date.toDate(),
            clusters: doc.data().clusters || [],
            clientOverrides: doc.data().clientOverrides || [],
          };
          setClusterDoc(clustersData);
          setClusters(clustersData.clusters);
          setClientOverrides(sanitizeClientOverrides(clustersData.clientOverrides || []));
        } else {
          // No clusters found for this date

          setClusterDoc(null); // Clear clusterDoc when no clusters found
          setClusters([]);
          setClientOverrides([]);
        }
      } catch (error) {
        if (requestId === clustersRequestIdRef.current) {
          setClusterDoc(null);
          setClusters([]);
          setClientOverrides([]);
        }
      } finally {
        if (requestId === clustersRequestIdRef.current) {
          setIsLoadingClusters(false);
        }
      }
    },
    [setClusters]
  );

  //get clusters
  useEffect(() => {
    fetchClustersFromToday(selectedDate);
  }, [selectedDate, fetchClustersFromToday]);

  // Refresh deliveries and clusters when they are modified elsewhere in the app
  useEffect(() => {
    const unsubscribe = deliveryEventEmitter.subscribe((event) => {
      const affectedDateKeys = new Set([
        ...event.impactedDateKeys,
        ...event.reviewRequiredDateKeys,
        ...event.failedClusterDateKeys,
      ]);

      if (!affectedDateKeys.has(selectedDateKey)) {
        // Reloading the selected date already re-reads first delivery dates.
        if (canChangeNewClientFlags(event.impactedDateKeys, selectedDateKey)) {
          refreshFirstDeliveryDates();
        }
        return;
      }

      fetchDeliveriesForDate(selectedDate);
      fetchClustersFromToday(selectedDate);
    });
    return unsubscribe;
  }, [
    selectedDate,
    selectedDateKey,
    fetchDeliveriesForDate,
    fetchClustersFromToday,
    refreshFirstDeliveryDates,
  ]);

  // handle search input change
  const handleSearchChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(event.target.value);
  };

  const handleClusterChange = async (
    row: DeliveryRowData,
    newClusterIdStr: string
  ): Promise<boolean> => {
    if (!row || !row.id) {
      return false;
    }

    const selectedClientIds = selectedRows.has(row.id)
      ? rows
          .filter((candidateRow) => selectedRows.has(candidateRow.id))
          .map((candidateRow) => candidateRow.id)
      : [row.id];
    let resolvedNewClusterId = "";
    let didMoveClients = false;
    try {
      const didSave = await commitRouteAssignmentMutation((currentState) => {
        resolvedNewClusterId =
          newClusterIdStr === "__add__"
            ? getNextClusterId(currentState.clusters)
            : normalizeClusterIdValue(newClusterIdStr);
        const clientMoves = selectedClientIds
          .map((clientId) => ({
            clientId,
            oldClusterId: getClusterIdForClient(currentState.clusters, clientId),
          }))
          .filter((clientMove) => clientMove.oldClusterId !== resolvedNewClusterId);

        didMoveClients = clientMoves.length > 0;

        if (!didMoveClients) {
          return {
            clusters: currentState.clusters,
            clientOverrides: currentState.clientOverrides,
            touchedRouteIds: [],
          };
        }

        return clientMoves.length > 1
          ? moveClientsToCluster(currentState, clientMoves, resolvedNewClusterId)
          : moveClientToCluster(
              currentState,
              clientMoves[0].clientId,
              clientMoves[0].oldClusterId,
              resolvedNewClusterId
            );
      });

      if (didSave && didMoveClients && selectedRows.has(row.id)) {
        if (resolvedNewClusterId) {
          setSelectedRows(new Set(selectedClientIds));
          setSelectedClusters(
            new Set([
              {
                id: resolvedNewClusterId,
                deliveries: selectedClientIds,
                driver: "",
                time: "",
              } as Cluster,
            ])
          );
        } else {
          setSelectedRows(new Set());
          setSelectedClusters(new Set());
        }
      }

      return didSave;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to update the route assignment. Please try again.");
      return false;
    }
  };

  const handleSelectExportOption = (option: RouteExportOption) => {
    setExportOption(option);
    setExportScope(defaultExportScope);
  };

  const handleDownloadExport = async () => {
    if (!exportOption) {
      return;
    }

    const rowsToExport = getExportRowsForScope(exportScope);
    const deliveryDateIso = TimeUtils.fromJSDate(selectedDate).toISODate() || "";
    const feedback =
      exportOption === "Routes"
        ? await exportDeliveries(deliveryDateIso, rowsToExport, clusters, clientOverrides)
        : await exportDoordashDeliveries(deliveryDateIso, rowsToExport, clusters, clientOverrides);

    notifyExportFeedback(feedback);

    if (feedback.generatedFileCount > 0) {
      resetSelections();
    }
  };

  // reset popup selections when closing popup
  // Handle individual client updates from the map (individual overrides)

  // Driver assignment per cluster (used by AssignDriverPopup)
  const assignDriver = async (driver: Driver | null): Promise<boolean> => {
    const selectedRouteIds = getSelectedRouteIds();
    if (!driver || !selectedRouteIds.length) {
      return false;
    }

    const driverReplacementWarning = getClusterDriverReplacementWarning(
      { clusters, clientOverrides },
      selectedRouteIds,
      driver.name
    );

    try {
      const didSave = await commitRouteAssignmentMutation((currentState) =>
        assignDriverToRoutes(currentState, selectedRouteIds, driver.name)
      );

      if (didSave) {
        resetSelections();
        if (driverReplacementWarning) {
          showWarning(
            formatClusterDriverReplacementWarning(
              selectedRouteIds,
              driver.name,
              driverReplacementWarning
            )
          );
        }
      }

      return didSave;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to assign driver. Please try again.");
      return false;
    }
  };

  const handleIndividualClientUpdate = async (
    clientId: string,
    newClusterId: string,
    newDriver?: string,
    newTime?: string
  ): Promise<boolean> => {
    if (!clusterDoc) {
      return false;
    }

    try {
      const resolvedClusterId =
        newClusterId === "__add__" || newClusterId === "__add_new_cluster__"
          ? ""
          : normalizeClusterIdValue(newClusterId);
      const driverUpdateRequested = newDriver !== undefined;
      const timeUpdateRequested = newTime !== undefined;

      const currentClient = rows.find((row) => row.id === clientId);
      if (!currentClient) {
        return false;
      }

      const selectedClientRows = selectedRows.has(clientId)
        ? rows.filter((candidateRow) => selectedRows.has(candidateRow.id))
        : [currentClient];
      const selectedClientIds = selectedClientRows.map((candidateRow) => candidateRow.id);
      const warningRouteId =
        newClusterId === "__add__" || newClusterId === "__add_new_cluster__"
          ? getNextClusterId(clusters)
          : resolvedClusterId;
      const driverReplacementWarning =
        driverUpdateRequested && warningRouteId
          ? getClusterDriverReplacementWarning(
              { clusters, clientOverrides },
              [warningRouteId],
              newDriver ?? ""
            )
          : null;
      let actualResolvedClusterId = resolvedClusterId;
      let didChangeClusters = false;

      const didSave = await commitRouteAssignmentMutation((currentState) => {
        const currentOldClusterId = getClusterIdForClient(currentState.clusters, clientId);
        actualResolvedClusterId =
          newClusterId === "__add__" || newClusterId === "__add_new_cluster__"
            ? getNextClusterId(currentState.clusters)
            : normalizeClusterIdValue(newClusterId);
        const clusterChanged = currentOldClusterId !== actualResolvedClusterId;

        if (!clusterChanged && !driverUpdateRequested && !timeUpdateRequested) {
          return {
            clusters: currentState.clusters,
            clientOverrides: currentState.clientOverrides,
            touchedRouteIds: [],
          };
        }

        if (clusterChanged && selectedClientIds.length > 1) {
          const clientMoves = selectedClientIds
            .map((selectedClientId) => ({
              clientId: selectedClientId,
              oldClusterId: getClusterIdForClient(currentState.clusters, selectedClientId),
            }))
            .filter((clientMove) => clientMove.oldClusterId !== actualResolvedClusterId);

          didChangeClusters = clientMoves.length > 0;

          if (!didChangeClusters) {
            return updateClientRouteAssignment(currentState, {
              clientId,
              oldClusterId: currentOldClusterId,
              newClusterId: actualResolvedClusterId,
              driverUpdateRequested,
              timeUpdateRequested,
              driverValue: newDriver,
              timeValue: newTime,
            });
          }

          const movedState = moveClientsToCluster(
            currentState,
            clientMoves,
            actualResolvedClusterId
          );

          if (!actualResolvedClusterId || (!driverUpdateRequested && !timeUpdateRequested)) {
            return movedState;
          }

          return updateClientRouteAssignment(movedState, {
            clientId,
            oldClusterId: actualResolvedClusterId,
            newClusterId: actualResolvedClusterId,
            driverUpdateRequested,
            timeUpdateRequested,
            driverValue: newDriver,
            timeValue: newTime,
          });
        }

        didChangeClusters = clusterChanged;

        return updateClientRouteAssignment(currentState, {
          clientId,
          oldClusterId: currentOldClusterId,
          newClusterId: actualResolvedClusterId,
          driverUpdateRequested,
          timeUpdateRequested,
          driverValue: newDriver,
          timeValue: newTime,
        });
      });

      if (!didSave) {
        return false;
      }

      // Keep the same bulk-selection behavior in the map popup as the spreadsheet route dropdown.
      if (didChangeClusters) {
        if (selectedRows.has(clientId)) {
          if (actualResolvedClusterId) {
            setSelectedRows(new Set(selectedClientIds));
            setSelectedClusters(
              new Set([
                {
                  id: actualResolvedClusterId,
                  deliveries: selectedClientIds,
                  driver: "",
                  time: "",
                } as Cluster,
              ])
            );
          } else {
            setSelectedRows(new Set());
            setSelectedClusters(new Set());
          }
        } else {
          const newSelectedRows = new Set(selectedRows);
          const newSelectedClusters = new Set(selectedClusters);
          const oldClusterId = normalizeClusterIdValue(currentClient.clusterId);

          newSelectedRows.delete(clientId);

          if (oldClusterId) {
            const oldCluster = clusters.find((c) => normalizeClusterIdValue(c.id) === oldClusterId);
            if (oldCluster) {
              const hasSelectedClientsInOldCluster = oldCluster.deliveries.some(
                (id) => id !== clientId && newSelectedRows.has(id)
              );
              if (!hasSelectedClientsInOldCluster) {
                const clusterToRemove = Array.from(newSelectedClusters).find(
                  (c) => normalizeClusterIdValue(c.id) === oldClusterId
                );
                if (clusterToRemove) {
                  newSelectedClusters.delete(clusterToRemove);
                }
              }
            }
          }

          setSelectedRows(newSelectedRows);
          setSelectedClusters(newSelectedClusters);
        }
      }

      if (driverReplacementWarning) {
        showWarning(
          formatClusterDriverReplacementWarning(
            [actualResolvedClusterId || warningRouteId],
            newDriver ?? "",
            driverReplacementWarning
          )
        );
      }

      return true;
    } catch (error) {
      handleAssignmentSaveError(error, "Unable to update the route assignment. Please try again.");
      return false;
    }
  };

  const resetSelections = () => {
    setPopupMode("");
    setExportOption(null);
    setExportScope(defaultExportScope);

    // Keep selectedRows and selectedClusters checked so users can make multiple assignments
  };

  //Handle assigning driver

  const initClustersForDay = async (newClusters: Cluster[]) => {
    const docRef = doc(collection(db, dataSources.firebase.clustersCollection));
    const normalizedClusters = normalizeClusters(newClusters);

    const clusterDate = deliveryDate.getUTCDateBounds(selectedDateKey).start;

    const newClusterDoc = {
      clusters: normalizedClusters,
      docId: docRef.id,
      date: Timestamp.fromDate(clusterDate), // Use consistent date
      clientOverrides: [],
    };

    // Firestore expects the data object directly for setDoc - Corrected
    await setDoc(docRef, newClusterDoc);
    setClustersOriginal(normalizedClusters); // Update state after successful Firestore creation
    setClusterDoc(newClusterDoc);
    setClientOverrides([]);
  };

  // Helper function to check if coordinates are valid
  const isValidCoordinate = (
    coord: LatLngTuple | { lat: number; lng: number } | undefined | null
  ): coord is LatLngTuple | { lat: number; lng: number } => {
    return isRenderableCoordinate(coord);
  };

  const generateClusters = async (
    clusterNum: number,
    minDeliveries: number,
    maxDeliveries: number
  ) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      throw new Error("Authentication token not found.");
    }

    // --- Validation (keep existing validation) ---
    if (!clusterNum || clusterNum <= 0) {
      throw new Error("Please enter a valid number of clusters (must be at least 1)");
    }
    // Use visibleRows here
    if (visibleRows.length === 0) {
      throw new Error("No deliveries scheduled for the selected date or matching filters");
    }
    // ... (keep other validations for min/max deliveries, cluster count etc.) ...
    const totalMinRequired = clusterNum * minDeliveries;
    const totalMaxAllowed = clusterNum * maxDeliveries;
    if (totalMinRequired > visibleRows.length) {
      throw new Error(
        `🚫 Can't create ${clusterNum} routes - not enough deliveries!\n\n` +
          `You have ${visibleRows.length} deliveries, but need at least ${totalMinRequired} deliveries (${clusterNum} routes × ${minDeliveries} minimum each).\n\n` +
          `💡 Try one of these:\n` +
          `• Use fewer routes (try ${Math.floor(visibleRows.length / minDeliveries)} or less)\n` +
          `• Lower the minimum deliveries per route`
      );
    }
    if (visibleRows.length > totalMaxAllowed) {
      const suggestedClusters = Math.ceil(visibleRows.length / maxDeliveries);
      const suggestedMaxDeliveries = Math.ceil(visibleRows.length / clusterNum);
      throw new Error(
        `🚫 Your routes can't handle all ${visibleRows.length} deliveries!\n\n` +
          `With ${clusterNum} routes and max ${maxDeliveries} deliveries each, you can only handle ${totalMaxAllowed} deliveries.\n` +
          `That leaves ${visibleRows.length - totalMaxAllowed} deliveries unassigned! 😬\n\n` +
          `💡 Try one of these:\n` +
          `• Use more routes (try ${suggestedClusters} routes)\n` +
          `• Allow more deliveries per route (try ${suggestedMaxDeliveries} max per route)`
      );
    }
    const maxRecommendedClusters = Math.min(
      Math.ceil(visibleRows.length / 2), // At least 2 deliveries per cluster
      visibleRows.length // Can't have more clusters than deliveries
    );
    if (clusterNum > maxRecommendedClusters) {
      throw new Error(
        `🤔 That's too many routes for efficient delivery!\n\n` +
          `You requested ${clusterNum} routes for only ${visibleRows.length} deliveries.\n` +
          `This would create routes with very few deliveries each (not very efficient for drivers).\n\n` +
          `💡 For best results, try ${maxRecommendedClusters} routes or fewer.\n` +
          `This ensures each driver gets at least 2 deliveries per route.`
      );
    }
    // --- End Validation ---

    setPopupMode("");
    setIsLoading(true);

    try {
      // Wrap the core logic in try/finally to ensure loading state is reset

      const clientsToGeocode: { id: string; address: string; originalIndex: number }[] = [];
      const existingCoordsMap = new Map<string, LatLngTuple | { lat: number; lng: number }>();
      const finalCoordinates: (LatLngTuple | null)[] = new Array(visibleRows.length).fill(null); // Initialize with nulls

      // 1 & 2: Separate clients and collect existing coords
      visibleRows.forEach((row: DeliveryRowData, index: number) => {
        if (isValidCoordinate(row.coordinates)) {
          // Normalize coordinate format if necessary (e.g., always use [lat, lng])
          const coords = Array.isArray(row.coordinates)
            ? row.coordinates
            : [row.coordinates.lat, row.coordinates.lng];
          existingCoordsMap.set(row.id, coords as LatLngTuple);
          finalCoordinates[index] = coords as LatLngTuple; // Pre-fill with existing
        } else {
          const geocodingAddress = buildGeocodingAddress({
            address: row.address,
            quadrant: row.quadrant,
            city: row.city,
            state: row.state,
            zipCode: row.zipCode,
          });
          if (!geocodingAddress) {
            return;
          }
          clientsToGeocode.push({
            id: row.id,
            address: geocodingAddress,
            originalIndex: index,
          });
        }
      });

      // 3. Conditional Geocoding
      if (clientsToGeocode.length > 0) {
        const geocodeGroupsByAddress = new Map<
          string,
          {
            address: string;
            clients: Array<{ id: string; address: string; originalIndex: number }>;
          }
        >();

        clientsToGeocode.forEach((client) => {
          const addressKey = client.address.trim().toLowerCase();
          const existingGroup = geocodeGroupsByAddress.get(addressKey);
          if (existingGroup) {
            existingGroup.clients.push(client);
            return;
          }

          geocodeGroupsByAddress.set(addressKey, {
            address: client.address,
            clients: [client],
          });
        });

        const geocodeGroups = Array.from(geocodeGroupsByAddress.values());
        const addressesToFetch = geocodeGroups.map((group) => group.address);
        const geocodeResponse = await fetch(
          testing ? "" : "https://geocode-addresses-endpoint-mo6r4hjeka-uc.a.run.app",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ addresses: addressesToFetch }),
          }
        );

        if (!geocodeResponse.ok) {
          const errorText = await geocodeResponse.text();
          console.error("Geocoding failed:", errorText);
          throw new Error(`Failed to geocode addresses. Status: ${geocodeResponse.status}`);
        }

        const { coordinates: fetchedCoords } = await geocodeResponse.json();

        if (!Array.isArray(fetchedCoords) || fetchedCoords.length !== geocodeGroups.length) {
          throw new Error("Geocoding response format is incorrect or length mismatch.");
        }

        // 4. Update Firestore & 5. Combine Coordinates (Part 1: Newly fetched)
        const coordinateUpdates: Array<{ clientId: string; coordinates: LatLngTuple }> = [];
        fetchedCoords.forEach((coords: LatLngTuple | null, i: number) => {
          const group = geocodeGroups[i];
          if (!group) {
            return;
          }

          group.clients.forEach((client) => {
            if (isValidCoordinate(coords)) {
              finalCoordinates[client.originalIndex] = coords; // Add newly fetched coords
              coordinateUpdates.push({ clientId: client.id, coordinates: coords });
            } else {
              console.warn(
                `Failed to geocode address for client ${client.id}: ${client.address}. Skipping this client.`
              );
              // Keep finalCoordinates[client.originalIndex] as null
            }
          });
        });

        if (coordinateUpdates.length > 0) {
          void clientService
            .updateClientCoordinatesBatch(coordinateUpdates)
            .catch((err: Error) =>
              console.error("Failed to batch update client coordinates:", err)
            );
        }
      }

      // Filter out any clients that couldn't be geocoded (their entry in finalCoordinates will be null)
      const validCoordsForClustering = finalCoordinates.filter(
        (coords) => coords !== null
      ) as LatLngTuple[];
      // Keep track of the original indices corresponding to validCoordsForClustering
      const originalIndicesForValidCoords = visibleRows
        .map((_: DeliveryRowData, index: number) => index)
        .filter((index: number) => finalCoordinates[index] !== null);

      if (validCoordsForClustering.length === 0) {
        throw new Error("No valid coordinates available for clustering after geocoding.");
      }

      // Adjust clusterNum if it exceeds the number of valid points
      const adjustedClusterNum = Math.min(clusterNum, validCoordsForClustering.length);
      if (adjustedClusterNum !== clusterNum) {
        console.warn(
          `Adjusted cluster count from ${clusterNum} to ${adjustedClusterNum} due to invalid coordinates.`
        );
      }

      // Adjust min/max deliveries if necessary based on valid coordinates count
      const adjustedMaxDeliveries = Math.min(maxDeliveries, validCoordsForClustering.length);
      const adjustedMinDeliveries = Math.min(minDeliveries, adjustedMaxDeliveries); // Min cannot be > Max

      // --- Re-validate with adjusted numbers ---
      const adjustedTotalMinRequired = adjustedClusterNum * adjustedMinDeliveries;
      const adjustedTotalMaxAllowed = adjustedClusterNum * adjustedMaxDeliveries;

      if (adjustedTotalMinRequired > validCoordsForClustering.length) {
        const invalidAddresses = visibleRows.length - validCoordsForClustering.length;
        throw new Error(
          `🗺️ Address issues are preventing cluster creation!\n\n` +
            `Some addresses couldn't be found on the map (${invalidAddresses} failed), leaving only ${validCoordsForClustering.length} valid deliveries.\n` +
            `This isn't enough for ${adjustedClusterNum} routes with ${adjustedMinDeliveries} minimum deliveries each.\n\n` +
            `💡 Try:\n` +
            `• Fix the addresses that couldn't be found\n` +
            `• Use fewer routes\n` +
            `• Lower the minimum deliveries per route`
        );
      }
      if (validCoordsForClustering.length > adjustedTotalMaxAllowed) {
        const invalidAddresses = visibleRows.length - validCoordsForClustering.length;
        const suggestedClusters = Math.ceil(
          validCoordsForClustering.length / adjustedMaxDeliveries
        );
        const suggestedMaxDeliveries = Math.ceil(
          validCoordsForClustering.length / adjustedClusterNum
        );
        throw new Error(
          `🗺️ Too many deliveries even after address verification!\n\n` +
            `Found ${validCoordsForClustering.length} valid addresses (${invalidAddresses} couldn't be located), but your ${adjustedClusterNum} routes can only handle ${adjustedTotalMaxAllowed} deliveries max.\n\n` +
            `💡 Try:\n` +
            `• Use more routes (try ${suggestedClusters} routes)\n` +
            `• Allow more deliveries per route (try ${suggestedMaxDeliveries} max per route)`
        );
      }
      // --- End Re-validation ---

      // 6. Call Clustering
      const clusterResponse = await fetch(
        testing ? "" : "https://cluster-deliveries-k-means-mo6r4hjeka-uc.a.run.app",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            coords: validCoordsForClustering, // Use only valid coordinates
            drivers_count: adjustedClusterNum,
            min_deliveries: adjustedMinDeliveries, // Use adjusted values
            max_deliveries: adjustedMaxDeliveries, // Use adjusted values
          }),
        }
      );

      if (!clusterResponse.ok) {
        const errorText = await clusterResponse.text();
        console.error("Clustering failed:", errorText);
        throw new Error(`Failed to generate clusters. Status: ${clusterResponse.status}`);
      }

      const clusterData = await clusterResponse.json(); // e.g., { clusters: { "1": [0, 3], "2": [1, 2] } } where indices refer to validCoordsForClustering

      // 7. Associate Clusters back to Client IDs
      // The clusterData indices refer to the `validCoordsForClustering` array.
      // We need to map these back to the original client IDs using `originalIndicesForValidCoords`.
      const clustersWithClientIds: { [key: string]: string[] } = {};
      for (const clusterName in clusterData.clusters) {
        clustersWithClientIds[clusterName] = clusterData.clusters[clusterName].map(
          (indexInValidCoords: number) => {
            const originalIndex = originalIndicesForValidCoords[indexInValidCoords];
            return visibleRows[originalIndex].id; // Get client ID from original visibleRows
          }
        );
      }

      // Update Firestore and local state with the new cluster assignments (using client IDs)
      // Stub updateClusters: convert clustersWithClientIds to array of Cluster objects
      const updateClusters = async (clustersWithClientIds: { [key: string]: string[] }) => {
        // This is a stub. Replace with real logic as needed.
        return Object.entries(clustersWithClientIds).map(([id, deliveries]) => ({
          id,
          deliveries,
          driver: "",
          time: "",
        }));
      };
      const newClusters = await updateClusters(clustersWithClientIds); // Pass the map with client IDs

      if (clusterDoc) {
        const clusterRef = doc(db, dataSources.firebase.clustersCollection, clusterDoc.docId);
        const normalizedClusters = normalizeClusters(newClusters);
        await updateDoc(clusterRef, {
          clusters: normalizedClusters,
          clientOverrides: [],
        });
        setClustersOriginal(normalizedClusters);
        setClientOverrides([]);
        setClusterDoc((prevDoc) =>
          prevDoc ? { ...prevDoc, clusters: normalizedClusters, clientOverrides: [] } : null
        );
      } else {
        await initClustersForDay(newClusters); // Make sure this also sets state correctly
      }

      resetSelections();
    } catch (error: unknown) {
      console.error("Error during cluster generation:", error);
      // Re-throw the error so the popup can display it
      throw error;
    } finally {
      setIsLoading(false); // Ensure loading indicator is turned off
    }
  };

  // Handle checkbox selection (radio button behavior - only one cluster can be selected)
  const handleCheckboxChange = (row: DeliveryRowData) => {
    if (selectedRows.has(row.id)) {
      setSelectedClusters(new Set());
      setSelectedRows(new Set());
      return;
    }

    const newSelectedRows = new Set<string>();
    const newSelectedClusters = new Set<Cluster>();
    const clickedClusterId = normalizeClusterIdValue(row.clusterId);
    const shownRows = sortedRows;

    if (clickedClusterId) {
      const clickedCluster = clusters?.find((c) => c.id.toString() === clickedClusterId);

      if (clickedCluster) {
        // Check if this cluster is already selected
        const isCurrentlySelected = Array.from(selectedClusters).some(
          (selected) => normalizeClusterIdValue(selected.id) === clickedClusterId
        );

        if (!isCurrentlySelected) {
          // Select all rows with the clicked cluster ID
          const rowsWithSameClusterID = shownRows.filter(
            (candidateRow) => normalizeClusterIdValue(candidateRow.clusterId) === clickedClusterId
          );
          rowsWithSameClusterID.forEach((row) => {
            newSelectedRows.add(row.id);
          });
          newSelectedClusters.add(clickedCluster);
        }
        // If it's already selected, clicking it will deselect (newSelectedRows and newSelectedClusters remain empty)
      }
    } else {
      const unassignedRows = shownRows.filter(
        (candidateRow) => !normalizeClusterIdValue(candidateRow.clusterId)
      );
      const hasUnassignedRows = unassignedRows.length > 0;
      const allUnassignedAlreadySelected =
        hasUnassignedRows &&
        unassignedRows.every((candidateRow) => selectedRows.has(candidateRow.id)) &&
        selectedClusters.size === 0;

      if (!allUnassignedAlreadySelected) {
        unassignedRows.forEach((candidateRow) => {
          newSelectedRows.add(candidateRow.id);
        });
      }
    }

    setSelectedClusters(newSelectedClusters);
    setSelectedRows(newSelectedRows);
  };

  const popupAvailableDeliveryIds = useMemo(
    () =>
      new Set(rows.filter((row) => isRenderableCoordinate(row.coordinates)).map((row) => row.id)),
    [rows]
  );

  const handleRowClick = (clientId: string) => {
    dispatchMapDeliverySelection({
      type: "toggle-table-delivery",
      deliveryId: clientId,
      popupAvailable: popupAvailableDeliveryIds.has(clientId),
    });
  };

  const handleMarkerClick = (clientId: string) => {
    const isCurrentlySelected = selectedDeliveryIds.has(clientId);
    dispatchMapDeliverySelection({ type: "open-marker-delivery", deliveryId: clientId });

    // Scroll to the highlighted row when adding a highlight
    if (!isCurrentlySelected && virtuosoRef.current && sortedRows.length > 0) {
      const rowIndex = sortedRows.findIndex((row) => row.id === clientId);
      if (rowIndex !== -1) {
        // Use setTimeout to ensure the highlight state has been updated
        setTimeout(() => {
          virtuosoRef.current?.scrollToIndex({
            index: rowIndex,
            align: "center",
            behavior: "smooth",
          });
        }, 100);
      }
    }
  };

  const clearRowHighlight = (clientId?: string) => {
    if (clientId) {
      dispatchMapDeliverySelection({ type: "close-popup", deliveryId: clientId });
    } else {
      dispatchMapDeliverySelection({ type: "clear" });
    }
  };

  const handleToggleSelectedPopup = (clientId: string) => {
    dispatchMapDeliverySelection({
      type: "toggle-popup",
      deliveryId: clientId,
      popupAvailable: popupAvailableDeliveryIds.has(clientId),
    });
  };

  const handleShowAllSelectedPopups = () => {
    dispatchMapDeliverySelection({
      type: "show-all-popups",
      popupAvailableDeliveryIds,
    });
  };

  const handleHideAllSelectedPopups = () => {
    dispatchMapDeliverySelection({ type: "hide-all-popups" });
  };

  const handleClearSelectedDeliveries = () => {
    dispatchMapDeliverySelection({ type: "clear" });
  };

  const selectedDeliveriesForControls = useMemo(() => {
    const rowsById = new Map(rows.map((row) => [row.id, row]));

    return Array.from(selectedDeliveryIds)
      .reverse()
      .flatMap((deliveryId) => {
        const row = rowsById.get(deliveryId);
        if (!row) return [];

        const clusterId = normalizeClusterIdValue(row.clusterId);
        return [
          {
            id: row.id,
            label: `${row.firstName} ${row.lastName}`.trim() || row.address || row.id,
            popupVisible: visiblePopupDeliveryIds.has(row.id),
            popupAvailable: popupAvailableDeliveryIds.has(row.id),
            clusterColor: clusterId ? clusterColorMap(clusterId) : undefined,
          },
        ];
      });
  }, [
    clusterColorMap,
    popupAvailableDeliveryIds,
    rows,
    selectedDeliveryIds,
    visiblePopupDeliveryIds,
  ]);

  const clientsWithDeliveriesOnSelectedDate = rows.filter((row) =>
    deliveriesForDate.some((delivery) => delivery.clientId === row.id)
  );

  const handleDateChange = (date: Date) => {
    const normalized = deliveryDate.toJSDate(date);

    deliveriesRequestIdRef.current += 1;
    clientDetailsRequestIdRef.current += 1;
    clustersRequestIdRef.current += 1;

    setIsLoadingDeliveries(true);
    setIsLoadingClientDetails(false);
    setDeliveriesForDate([]);
    setRawClientData([]);
    setRows([]);
    setClusterDoc(undefined);
    setClusters([]);
    setClientOverrides([]);
    setSelectedRows(new Set());
    setSelectedClusters(new Set());
    dispatchMapDeliverySelection({ type: "clear" });

    setSelectedDate(normalized);
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set("date", deliveryDate.toISODateString(normalized));
    setSearchParams(newSearchParams);
  };

  const visibleRows = useMemo(() => {
    return rows.filter((row) => {
      const trimmedSearchQuery = searchQuery.trim();
      if (!trimmedSearchQuery) {
        return true;
      }

      const validSearchTerms = parseSearchTermsProgressively(trimmedSearchQuery);

      const keyValueTerms = validSearchTerms.filter((term) => term.includes(":"));
      const nonKeyValueTerms = validSearchTerms.filter((term) => !term.includes(":"));

      let matches = true;

      if (keyValueTerms.length > 0) {
        const checkStringContains = utilCheckStringContains;
        const checkStringEquals = utilCheckStringEquals;

        const checkValueOrInArray = (
          value: unknown,
          query: string,
          exactMatch = false
        ): boolean => {
          if (Array.isArray(value)) {
            if (value.length === 0 && isNoneSearchToken(query)) {
              return true;
            }

            return value.some((item) =>
              exactMatch ? checkStringEquals(item, query) : checkStringContains(item, query)
            );
          }

          return exactMatch ? checkStringEquals(value, query) : checkStringContains(value, query);
        };

        const visibleFieldKeys = new Set([
          ...fields.map((f) => f.key).filter((key) => key !== "checkbox"),
          ...customColumns.map((col) => col.propertyKey).filter((key) => key !== "none"),
        ]);

        const isVisibleField = (keyword: string): boolean => {
          return isMappedSearchFieldVisible(keyword, visibleFieldKeys, [
            routeFieldMappings,
            routeCustomColumnMappings,
          ]);
        };

        matches = keyValueTerms.every((term) => {
          const { keyword, searchValue, isKeyValue: isKeyValueSearch } = extractKeyValue(term);
          const normalizedKeyword = normalizeSearchKeyword(keyword);

          if (isKeyValueSearch && searchValue) {
            if (!isVisibleField(keyword)) {
              return true;
            }

            const searchValues = splitFilterValues(searchValue);
            const matchesAnySearchValue = (matcher: (candidate: string) => boolean): boolean =>
              searchValues.some((candidate: string) => matcher(candidate));
            switch (normalizedKeyword) {
              case "name":
              case "client":
                return matchesAnySearchValue(
                  (candidate) =>
                    checkStringContains(`${row.firstName} ${row.lastName}`, candidate) ||
                    checkStringContains(row.firstName, candidate) ||
                    checkStringContains(row.lastName, candidate)
                );
              case "address":
                return matchesAnySearchValue((candidate) => {
                  const formattedAddress = formatAddressWithQuadrantAndUnit(
                    row.address,
                    row.quadrant,
                    row.address2
                  );
                  return checkStringContains(
                    `${formattedAddress}${row.zipCode ? ` ${row.zipCode}` : ""}`,
                    candidate
                  );
                });
              case "ward":
                return matchesAnySearchValue((candidate) => checkStringEquals(row.ward, candidate));
              case "zip":
              case "zipcode":
                return matchesAnySearchValue((candidate) =>
                  checkStringEquals(row.zipCode, candidate)
                );
              case "cluster":
              case "clusterid":
              case "route":
              case "routeid":
                return matchesAnySearchValue((candidate) =>
                  checkStringEquals(row.clusterId, candidate)
                );
              case "driver":
              case "assigneddriver": {
                const driverName = fields
                  .find((f) => f.key === "assignedDriver")
                  ?.compute?.(row, clusters, clientOverrides);
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(driverName, candidate)
                );
              }
              case "time":
              case "assignedtime": {
                const assignedTime = fields
                  .find((f) => f.key === "assignedTime")
                  ?.compute?.(row, clusters, clientOverrides);
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(assignedTime, candidate)
                );
              }
              case "deliveryinstructions":
              case "instructions": {
                const instructions = (
                  fields.find((f) => f.key === "deliveryDetails.deliveryInstructions") as Extract<
                    Field,
                    { key: "deliveryDetails.deliveryInstructions" }
                  >
                ).compute?.(row);
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(instructions, candidate)
                );
              }
              case "tags":
              case "tag":
                return matchesAnySearchValue((candidate) =>
                  checkValueOrInArray(row.tags, candidate)
                );
              case "phone":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.phone, candidate)
                );
              case "ethnicity":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.ethnicity, candidate)
                );
              case "adults":
                return matchesAnySearchValue((candidate) =>
                  checkValueOrInArray(row.adults, candidate, true)
                );
              case "children":
                return matchesAnySearchValue((candidate) =>
                  checkValueOrInArray(row.children, candidate, true)
                );
              case "deliveryfreq":
              case "deliveryfrequency":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.deliveryFreq, candidate)
                );
              case "gender":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.gender, candidate)
                );
              case "language":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.language, candidate)
                );
              case "notes":
                return matchesAnySearchValue((candidate) =>
                  checkStringContains(row.notes, candidate)
                );
              case "tefap":
              case "tefapcert":
              case "tefapcertdate":
              case "tefapdate":
                return matchesAnySearchValue((candidate) => {
                  const normalizedCandidateDate = deliveryDate.tryToDateTime(candidate);
                  const normalizedRowDate = deliveryDate.tryToDateTime(row.tefapCertDate);

                  if (normalizedCandidateDate && normalizedRowDate) {
                    return checkStringEquals(
                      deliveryDate.toDisplayString(normalizedRowDate),
                      deliveryDate.toDisplayString(normalizedCandidateDate)
                    );
                  }

                  return checkStringContains(row.tefapCertDate || "", candidate);
                });
              case "date":
              case "famstartdate": {
                return matchesAnySearchValue((candidate) => {
                  const normalizedCandidateDate = deliveryDate.tryToDateTime(candidate);
                  const normalizedRowDate = deliveryDate.tryToDateTime(row.famStartDate);

                  if (!normalizedCandidateDate || !normalizedRowDate) {
                    return false;
                  }

                  const candidateDisplay = deliveryDate.toDisplayString(normalizedCandidateDate);
                  const rowDisplay = deliveryDate.toDisplayString(normalizedRowDate);
                  const matches = checkStringEquals(rowDisplay, candidateDisplay);

                  return matches;
                });
              }
              case "dob":
                return matchesAnySearchValue((candidate) =>
                  checkValueOrInArray(row.dob, candidate, true)
                );
              case "referralentity":
              case "referral": {
                if (row.referralEntity && typeof row.referralEntity === "object") {
                  return matchesAnySearchValue(
                    (candidate) =>
                      checkStringContains(row.referralEntity.name, candidate) ||
                      checkStringContains(row.referralEntity.organization, candidate)
                  );
                }
                return matchesAnySearchValue((candidate) => isNoneSearchToken(candidate));
              }
              default: {
                const matchesCustomColumn = customColumns.some((col) => {
                  if (
                    col.propertyKey !== "none" &&
                    normalizeSearchKeyword(col.propertyKey).includes(normalizedKeyword)
                  ) {
                    const fieldValue = getNestedPropertyValue(row, col.propertyKey);
                    if (fieldValue === undefined) {
                      return matchesAnySearchValue((candidate) => isNoneSearchToken(candidate));
                    }

                    return matchesAnySearchValue((candidate) =>
                      checkStringContains(fieldValue, candidate)
                    );
                  }
                  return false;
                });
                return matchesCustomColumn;
              }
            }
          }

          return true;
        });
      }

      if (matches && nonKeyValueTerms.length > 0) {
        const searchableFields = [
          "firstName",
          "lastName",
          "address",
          "phone",
          "ward",
          "zipCode",
          "clusterId",
          "tags",
          "deliveryDetails.deliveryInstructions",
          ...customColumns.map((col) => col.propertyKey).filter((key) => key !== "none"),
        ];
        matches = nonKeyValueTerms.every((term) => globalSearchMatch(row, term, searchableFields));
      }

      return matches;
    });
  }, [rows, searchQuery, customColumns, clusters, clientOverrides]);

  const unassignedRouteCount = useMemo(() => rows.filter((row) => !row.clusterId).length, [rows]);

  // Create sorted version of visible rows - supports fullname, clusterIdChange, tags, address, ward, assignedDriver, assignedTime, deliveryInstructions, and custom columns sorting
  const sortedRows = useMemo(() => {
    const sorted = [...visibleRows].sort((a, b) => {
      // Dietary Restrictions sorting: group all with tags before all without tags (no interleaving)
      if (sortedColumn === "dietaryRestrictions") {
        const hasDietA = Array.isArray(a.tags) && a.tags.length > 0;
        const hasDietB = Array.isArray(b.tags) && b.tags.length > 0;
        // Always group: all with tags, then all without tags, preserving original order within each group
        if (hasDietA && !hasDietB) return sortOrder === "asc" ? -1 : 1;
        if (!hasDietA && hasDietB) return sortOrder === "asc" ? 1 : -1;
        // If both are the same (both have tags or both don't), preserve original order
        return 0;
      }
      if (sortedColumn === "fullname") {
        // For fullname field, sort by lastname, firstname format
        const fullnameA = `${a.lastName}, ${a.firstName}`.toLowerCase();
        const fullnameB = `${b.lastName}, ${b.firstName}`.toLowerCase();

        // Handle empty values - empty strings sort first in ascending, last in descending
        if (!fullnameA && !fullnameB) return 0;
        if (!fullnameA) return sortOrder === "asc" ? -1 : 1;
        if (!fullnameB) return sortOrder === "asc" ? 1 : -1;

        const result =
          sortOrder === "asc"
            ? fullnameA.localeCompare(fullnameB, undefined, { sensitivity: "base" })
            : fullnameB.localeCompare(fullnameA, undefined, { sensitivity: "base" });

        return result;
      } else if (sortedColumn === "clusterIdChange") {
        // For clusterId field, sort by the current clusterId value (dropdown selection)
        const clusterIdA = a.clusterId || "";
        const clusterIdB = b.clusterId || "";

        // Handle empty values - empty strings (unassigned) sort first in ascending, last in descending
        if (!clusterIdA && !clusterIdB) return 0;
        if (!clusterIdA) return sortOrder === "asc" ? -1 : 1;
        if (!clusterIdB) return sortOrder === "asc" ? 1 : -1;

        // Parse as numbers for proper numeric sorting
        const numA = parseInt(clusterIdA, 10);
        const numB = parseInt(clusterIdB, 10);

        // If both are valid numbers, sort numerically
        if (!isNaN(numA) && !isNaN(numB)) {
          const result = sortOrder === "asc" ? numA - numB : numB - numA;
          return result;
        }

        // If one or both are not numbers, fall back to string comparison
        return sortOrder === "asc"
          ? clusterIdA.localeCompare(clusterIdB, undefined, { sensitivity: "base" })
          : clusterIdB.localeCompare(clusterIdA, undefined, { sensitivity: "base" });
      } else if (sortedColumn === "tags") {
        // For tags field, sort by presence of tags
        const hasTagsA = a.tags && Array.isArray(a.tags) && a.tags.length > 0;
        const hasTagsB = b.tags && Array.isArray(b.tags) && b.tags.length > 0;

        // If both have tags or both don't have tags, maintain original order
        if (hasTagsA === hasTagsB) return 0;

        // Sort by presence: with tags first in ascending, without tags first in descending
        if (sortOrder === "asc") {
          return hasTagsA ? -1 : 1; // hasTagsA comes first
        } else {
          return hasTagsA ? 1 : -1; // !hasTagsA (no tags) comes first
        }
      } else if (sortedColumn === "zipCode") {
        // For zipCode field, sort alphabetically (A-Z/Z-A)
        const zipCodeA = (a.zipCode || "").toLowerCase();
        const zipCodeB = (b.zipCode || "").toLowerCase();

        // Handle empty values - empty strings sort first in ascending, last in descending
        if (!zipCodeA && !zipCodeB) return 0;
        if (!zipCodeA) return sortOrder === "asc" ? -1 : 1;
        if (!zipCodeB) return sortOrder === "asc" ? 1 : -1;

        return sortOrder === "asc"
          ? zipCodeA.localeCompare(zipCodeB, undefined, { sensitivity: "base" })
          : zipCodeB.localeCompare(zipCodeA, undefined, { sensitivity: "base" });
      } else if (sortedColumn === "ward") {
        // For ward field, sort alphabetically (A-Z/Z-A)
        const wardA = String(a.ward || "").toLowerCase();
        const wardB = String(b.ward || "").toLowerCase();

        // Handle empty values - empty strings sort first in ascending, last in descending
        if (!wardA && !wardB) return 0;
        if (!wardA) return sortOrder === "asc" ? -1 : 1;
        if (!wardB) return sortOrder === "asc" ? 1 : -1;

        return sortOrder === "asc"
          ? wardA.localeCompare(wardB, undefined, { sensitivity: "base" })
          : wardB.localeCompare(wardA, undefined, { sensitivity: "base" });
      } else if (sortedColumn === "assignedDriver") {
        // For assignedDriver field, sort by driver name alphabetically
        // Use the compute function to get the driver name (accounts for individual overrides)
        const assignedDriverField = fields.find((f) => f.key === "assignedDriver") as Extract<
          Field,
          { key: "assignedDriver" }
        >;
        const driverA = assignedDriverField?.compute?.(a, clusters, clientOverrides) || "";
        const driverB = assignedDriverField?.compute?.(b, clusters, clientOverrides) || "";

        const driverALower = driverA.toLowerCase();
        const driverBLower = driverB.toLowerCase();

        // Group "No driver assigned" entries together and sort them last in ascending order
        const noDriverA = driverA === "No driver assigned";
        const noDriverB = driverB === "No driver assigned";

        if (noDriverA && noDriverB) return 0;
        if (noDriverA) return sortOrder === "asc" ? 1 : -1; // No driver assigned goes to end in asc
        if (noDriverB) return sortOrder === "asc" ? -1 : 1; // No driver assigned goes to end in asc

        return sortOrder === "asc"
          ? driverALower.localeCompare(driverBLower, undefined, { sensitivity: "base" })
          : driverBLower.localeCompare(driverALower, undefined, { sensitivity: "base" });
      } else if (sortedColumn === "assignedTime") {
        // Sort by effective assignment time (override first, then cluster time).
        const overrideA = clientOverrides.find((override) => override.clientId === a.id);
        const overrideB = clientOverrides.find((override) => override.clientId === b.id);
        const clusterTimeA = getClusterAssignmentValue(clusters, a.id, "time");
        const clusterTimeB = getClusterAssignmentValue(clusters, b.id, "time");
        const timeA = resolveAssignmentValue(overrideA?.time, clusterTimeA) || "";
        const timeB = resolveAssignmentValue(overrideB?.time, clusterTimeB) || "";

        // Handle empty values - no assigned time sorts first in ascending, last in descending.
        if (!timeA && !timeB) return 0;
        if (!timeA) return sortOrder === "asc" ? -1 : 1;
        if (!timeB) return sortOrder === "asc" ? 1 : -1;

        // Supports both 24-hour ("08:30") and 12-hour ("8:30 AM") formats.
        const parseTime = (timeStr: string): number => {
          const normalized = timeStr.trim();
          const amPmMatch = normalized.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
          if (amPmMatch) {
            let hours = parseInt(amPmMatch[1], 10);
            const minutes = parseInt(amPmMatch[2], 10);
            const meridiem = amPmMatch[3].toUpperCase();
            if (meridiem === "PM" && hours !== 12) hours += 12;
            if (meridiem === "AM" && hours === 12) hours = 0;
            return hours * 60 + minutes;
          }

          const [hours, minutes] = normalized.split(":");
          return parseInt(hours, 10) * 60 + parseInt(minutes, 10);
        };

        const timeValueA = parseTime(timeA);
        const timeValueB = parseTime(timeB);

        return sortOrder === "asc" ? timeValueA - timeValueB : timeValueB - timeValueA;
      } else if (sortedColumn === "deliveryDetails.deliveryInstructions") {
        // For delivery instructions field, sort alphabetically with special handling for empty instructions
        const instructionsA = (a.deliveryDetails?.deliveryInstructions || "").toLowerCase().trim();
        const instructionsB = (b.deliveryDetails?.deliveryInstructions || "").toLowerCase().trim();

        // Handle empty values - empty instructions sort first in ascending, last in descending
        if (!instructionsA && !instructionsB) return 0;
        if (!instructionsA) return sortOrder === "asc" ? -1 : 1;
        if (!instructionsB) return sortOrder === "asc" ? 1 : -1;

        return sortOrder === "asc"
          ? instructionsA.localeCompare(instructionsB, undefined, { sensitivity: "base" })
          : instructionsB.localeCompare(instructionsA, undefined, { sensitivity: "base" });
      } else {
        // Handle custom column sorting
        const customColumn = customColumns.find((col) => col.propertyKey === sortedColumn);
        if (customColumn && customColumn.propertyKey !== "none") {
          // Special sorting for dietary restrictions custom column
          if (
            customColumn.propertyKey === "deliveryDetails.dietaryRestrictions" ||
            customColumn.propertyKey === "dietaryRestrictions"
          ) {
            const getDietString = (row: DeliveryRowData) => {
              const dr = row.deliveryDetails?.dietaryRestrictions;
              if (!dr || typeof dr !== "object") return "None";
              const keys = [
                "halal",
                "kidneyFriendly",
                "lowSodium",
                "lowSugar",
                "microwaveOnly",
                "softFood",
                "vegan",
                "vegetarian",
                "heartFriendly",
              ];
              const items = keys.filter((k) => dr[k]).map((k) => k);
              if (Array.isArray(dr.foodAllergens) && dr.foodAllergens.length > 0)
                items.push(...dr.foodAllergens);
              if (Array.isArray(dr.other) && dr.other.length > 0) items.push(...dr.other);
              if (dr.otherText && dr.otherText.trim() !== "") items.push(dr.otherText.trim());
              if (items.length === 0) return "None";
              return items.join(", ");
            };
            const dietA = getDietString(a);
            const dietB = getDietString(b);
            const isNoneA = dietA === "None";
            const isNoneB = dietB === "None";
            if (isNoneA && !isNoneB) return sortOrder === "asc" ? 1 : -1;
            if (!isNoneA && isNoneB) return sortOrder === "asc" ? -1 : 1;
            return sortOrder === "asc"
              ? dietA.localeCompare(dietB, undefined, { sensitivity: "base" })
              : dietB.localeCompare(dietA, undefined, { sensitivity: "base" });
          }
          // Default custom column sorting
          let valueA = "";
          let valueB = "";
          if (
            customColumn.propertyKey === "referralEntity" &&
            typeof a.referralEntity === "object" &&
            a.referralEntity !== null
          ) {
            valueA = `${a.referralEntity.name || ""}, ${a.referralEntity.organization || ""}`
              .trim()
              .toLowerCase();
          } else if (customColumn.propertyKey.includes("deliveryInstructions")) {
            valueA = (a.deliveryDetails?.deliveryInstructions || "").toLowerCase().trim();
          } else {
            const rawValueA = a[customColumn.propertyKey as keyof DeliveryRowData];
            if (typeof rawValueA === "object" && rawValueA !== null) {
              if (rawValueA.name || rawValueA.organization) {
                valueA = `${rawValueA.name || ""} ${rawValueA.organization || ""}`
                  .trim()
                  .toLowerCase();
              } else {
                valueA = JSON.stringify(rawValueA).toLowerCase();
              }
            } else {
              valueA = String(rawValueA || "").toLowerCase();
            }
          }
          if (
            customColumn.propertyKey === "referralEntity" &&
            typeof b.referralEntity === "object" &&
            b.referralEntity !== null
          ) {
            valueB =
              `${b.referralEntity.name ?? ""}, ${b.referralEntity.organization ?? ""}`.toLowerCase();
          } else if (customColumn.propertyKey.includes("deliveryInstructions")) {
            valueB = (b.deliveryDetails?.deliveryInstructions || "").toLowerCase().trim();
          } else {
            const rawValueB = b[customColumn.propertyKey as keyof DeliveryRowData];
            if (typeof rawValueB === "object" && rawValueB !== null) {
              if (rawValueB.name || rawValueB.organization) {
                valueB = `${rawValueB.name || ""} ${rawValueB.organization || ""}`
                  .trim()
                  .toLowerCase();
              } else {
                valueB = JSON.stringify(rawValueB).toLowerCase();
              }
            } else {
              valueB = String(rawValueB || "").toLowerCase();
            }
          }
          if (!valueA && !valueB) return 0;
          if (!valueA) return sortOrder === "asc" ? -1 : 1;
          if (!valueB) return sortOrder === "asc" ? 1 : -1;
          return sortOrder === "asc"
            ? valueA.localeCompare(valueB, undefined, { sensitivity: "base" })
            : valueB.localeCompare(valueA, undefined, { sensitivity: "base" });
        }
      }

      // If no sorting column is set or unsupported column, return unsorted
      return 0;
    });

    return sorted;
  }, [visibleRows, sortOrder, sortedColumn, clusters, customColumns, clientOverrides]);

  // Keep ref current so window.scrollToSpreadsheetRow never captures a stale closure
  sortedRowsRef.current = sortedRows;

  // Expose a scroll-only function for use by the map (e.g. bring-to-front clicks)
  useEffect(() => {
    (window as any).scrollToSpreadsheetRow = (clientId: string) => {
      if (!virtuosoRef.current) return;
      const rowIndex = sortedRowsRef.current.findIndex((row) => row.id === clientId);
      if (rowIndex !== -1) {
        setTimeout(() => {
          virtuosoRef.current?.scrollToIndex({
            index: rowIndex,
            align: "center",
            behavior: "smooth",
          });
        }, 100);
      }
    };
    return () => {
      delete (window as any).scrollToSpreadsheetRow;
    };
  }, []);

  const selectedExportRows = useMemo(
    () => rows.filter((row) => selectedRows.has(row.id)),
    [rows, selectedRows]
  );
  const selectedRouteIdsForAction = useMemo(
    () =>
      Array.from(selectedClusters)
        .map((cluster) => normalizeClusterIdValue(cluster?.id))
        .filter((routeId): routeId is string => Boolean(routeId)),
    [selectedClusters]
  );
  const selectedRouteAssignment = useMemo(() => {
    const selectedRouteIds = selectedRouteIdsForAction;

    if (selectedRouteIds.length !== 1) {
      return { driverName: "", time: "" };
    }

    const selectedRouteId = selectedRouteIds[0];
    const selectedCluster = clusters.find(
      (candidateCluster) => normalizeClusterIdValue(candidateCluster.id) === selectedRouteId
    );

    return {
      driverName: normalizeDriverAssignmentValue(selectedCluster?.driver) ?? "",
      time: normalizeAssignmentValue(selectedCluster?.time) ?? "",
    };
  }, [clusters, selectedRouteIdsForAction]);
  const hasActiveRouteFilter = searchQuery.trim() !== "";
  const defaultExportScope: RouteExportScope =
    selectedExportRows.length > 0 ? "selected" : hasActiveRouteFilter ? "visible" : "all";

  const getExportRowsForScope = React.useCallback(
    (scope: RouteExportScope): DeliveryRowData[] => {
      switch (scope) {
        case "selected":
          return selectedExportRows;
        case "visible":
          return sortedRows;
        default:
          return rows;
      }
    },
    [rows, selectedExportRows, sortedRows]
  );

  const routeTypeScopeCounts = useMemo(() => {
    const countForScope = (scope: RouteExportScope) =>
      filterRowsForRouteReport(
        getExportRowsForScope(scope),
        clusters,
        clientOverrides,
        exportOption ?? "Routes"
      ).length;

    return {
      selected: countForScope("selected"),
      visible: countForScope("visible"),
      all: countForScope("all"),
    };
  }, [clientOverrides, clusters, exportOption, getExportRowsForScope]);

  const reportScopeSummaries = useMemo(() => {
    const emptySummary = { unassigned: 0 };
    if (popupMode !== "ReportOptions") {
      return { selected: emptySummary, visible: emptySummary, all: emptySummary };
    }

    const summarizeScope = (scope: RouteExportScope) => {
      const { issues } = prepareRouteReportData(
        deliveryDate.toISODateString(selectedDate),
        filterRowsForRouteReport(
          getExportRowsForScope(scope),
          clusters,
          clientOverrides,
          exportOption ?? "Routes"
        ),
        clusters,
        clientOverrides
      );

      return {
        unassigned: issues.length,
      };
    };

    return {
      selected: summarizeScope("selected"),
      visible: summarizeScope("visible"),
      all: summarizeScope("all"),
    };
  }, [
    clientOverrides,
    clusters,
    exportOption,
    getExportRowsForScope,
    popupMode,
    selectedDate,
  ]);

  const reportScopeIssueCounts = useMemo(
    () => ({
      selected: reportScopeSummaries.selected.unassigned,
      visible: reportScopeSummaries.visible.unassigned,
      all: reportScopeSummaries.all.unassigned,
    }),
    [reportScopeSummaries]
  );

  const routeReportData = useMemo(
    () =>
      prepareRouteReportData(
        deliveryDate.toISODateString(selectedDate),
        filterRowsForRouteReport(
          getExportRowsForScope(exportScope),
          clusters,
          clientOverrides,
          exportOption ?? "Routes"
        ),
        clusters,
        clientOverrides
      ),
    [
      clientOverrides,
      clusters,
      exportOption,
      exportScope,
      getExportRowsForScope,
      selectedDate,
    ]
  );

  useEffect(() => {
    const visibleDeliveryIds = new Set(visibleRows.map((row) => row.id));
    const visiblePopupAvailableDeliveryIds = new Set(
      visibleRows.filter((row) => isRenderableCoordinate(row.coordinates)).map((row) => row.id)
    );
    dispatchMapDeliverySelection({
      type: "retain-deliveries",
      deliveryIds: visibleDeliveryIds,
      popupAvailableDeliveryIds: visiblePopupAvailableDeliveryIds,
    });
  }, [visibleRows]);

  useEffect(() => {
    if (rawClientData.length === 0) {
      setRows([]);
      return;
    }

    const synchronizedRows = rawClientData.map((client) => {
      let assignedClusterId = "";
      clusters.forEach((cluster) => {
        if (cluster.deliveries?.includes(client.id)) {
          assignedClusterId = cluster.id;
        }
      });

      // Find the latest delivery event for this client
      let lastDeliveryDate = "";
      if (Array.isArray(deliveriesForDate) && deliveriesForDate.length > 0) {
        // Find all events for this client
        const clientDeliveries = deliveriesForDate.filter(
          (ev) => ev.clientId === client.id && ev.deliveryDate
        );
        if (clientDeliveries.length > 0) {
          // Get the latest delivery date
          const latest = clientDeliveries.reduce((a, b) => {
            const aDate =
              a.deliveryDate instanceof Date
                ? a.deliveryDate
                : (a.deliveryDate?.toJSDate?.() ?? null);
            const bDate =
              b.deliveryDate instanceof Date
                ? b.deliveryDate
                : (b.deliveryDate?.toJSDate?.() ?? null);
            return aDate && bDate && aDate > bDate ? a : b;
          });
          const latestDate =
            latest.deliveryDate instanceof Date
              ? latest.deliveryDate
              : (latest.deliveryDate?.toJSDate?.() ?? null);
          if (latestDate) {
            lastDeliveryDate = deliveryDate.toISODateString(latestDate);
          }
        }
      }

      // Patch: If lastDeliveryDate is 'N/A', set to ''
      const activeStatus =
        typeof (client as Record<string, unknown>).activeStatus === "boolean"
          ? ((client as Record<string, unknown>).activeStatus as boolean)
          : true;

      const missedStrikeCount =
        typeof (client as Record<string, unknown>).missedStrikeCount === "number"
          ? ((client as Record<string, unknown>).missedStrikeCount as number)
          : 0;

      const patchedClient = {
        ...client,
        clusterId: assignedClusterId,
        lastDeliveryDate,
        activeStatus,
        missedStrikeCount,
      };
      if (
        "lastDeliveryDate" in patchedClient &&
        typeof patchedClient.lastDeliveryDate === "string" &&
        patchedClient.lastDeliveryDate.trim().toUpperCase() === "N/A"
      ) {
        patchedClient.lastDeliveryDate = "";
      }
      return patchedClient;
    });

    setRows(synchronizedRows);
  }, [rawClientData, clusters, deliveriesForDate]);

  // TableVirtuoso MUI integration components
  const TableComponent = React.forwardRef<HTMLTableElement, React.ComponentProps<typeof Table>>(
    (props, ref) => (
      <Table {...props} ref={ref} stickyHeader sx={{ tableLayout: "auto", width: "100%" }} />
    )
  );
  TableComponent.displayName = "VirtuosoTable";

  const TableHeadComponent = React.forwardRef<
    HTMLTableSectionElement,
    React.HTMLAttributes<HTMLTableSectionElement>
  >((props, ref) => <thead {...props} ref={ref} />);
  TableHeadComponent.displayName = "VirtuosoTableHead";

  const TableRowComponent = React.forwardRef<
    HTMLTableRowElement,
    React.ComponentProps<typeof TableRow> & { "data-row-id"?: string; "data-highlighted"?: boolean }
  >((props, ref) => {
    const isHighlighted = props["data-highlighted"];
    return (
      <TableRow
        {...props}
        ref={ref}
        className={["table-row", "delivery-anim-row", props.className].filter(Boolean).join(" ")}
        sx={{
          backgroundColor: isHighlighted ? "rgba(144, 238, 144, 0.7) !important" : "inherit",
          border: isHighlighted ? "2px solid #90EE90 !important" : "none",
          cursor: "pointer",
          "&:hover": {
            backgroundColor: isHighlighted
              ? "rgba(144, 238, 144, 0.7) !important"
              : "rgba(144, 238, 144, 0.3) !important",
          },
        }}
        onClick={() => props["data-row-id"] && handleRowClick(props["data-row-id"])}
      />
    );
  });
  TableRowComponent.displayName = "VirtuosoTableRow";

  const TableBodyComponent = React.forwardRef<
    HTMLTableSectionElement,
    React.HTMLAttributes<HTMLTableSectionElement>
  >((props, ref) => <tbody {...props} ref={ref} />);
  TableBodyComponent.displayName = "VirtuosoTableBody";

  const VirtuosoTableComponents = {
    Table: TableComponent,
    TableHead: TableHeadComponent,
    TableRow: TableRowComponent,
    TableBody: TableBodyComponent,
  } as const;

  // Handle column header click for sorting - supports fullname, clusterIdChange, tags, address, ward, assignedDriver, assignedTime, deliveryInstructions, and custom columns
  const handleSort = (field: Field | { key: string }) => {
    const fieldKey = String(field.key);

    // Allow sorting on supported columns and any custom column
    const supportedColumns = [
      "fullname",
      "clusterIdChange",
      "tags",
      "zipCode",
      "ward",
      "assignedDriver",
      "assignedTime",
      "deliveryDetails.deliveryInstructions",
    ];
    const isCustomColumn = customColumns.some((col) => col.propertyKey === fieldKey);

    if (!supportedColumns.includes(fieldKey) && !isCustomColumn) {
      return;
    }

    if (fieldKey === sortedColumn) {
      // Toggle sort order if clicking the same column
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      // Set new column and default to ascending
      setSortedColumn(fieldKey);
      setSortOrder("asc");
    }

    // Force table re-render with new timestamp
  };

  return (
    <Box className="box routes-page-box" sx={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            padding: "16px",
            backgroundColor: "var(--color-background-main)",
            zIndex: 10,
            position: "sticky",
            top: 0,
            width: "100%",
          }}
        >
          <Tooltip title={isMapCollapsed ? "Open map" : "Close map"} placement="bottom">
            <IconButton
              onClick={() => setIsMapCollapsed((currentValue) => !currentValue)}
              size="small"
              aria-label={isMapCollapsed ? "Expand map" : "Collapse map"}
              sx={{
                backgroundColor: "var(--color-primary)",
                color: "var(--color-white)",
                border: "1px solid var(--color-primary)",
                width: 36,
                height: 36,
                mr: 1,
                "&:hover": {
                  backgroundColor: "var(--color-primary)",
                  opacity: 0.9,
                },
              }}
            >
              {isMapCollapsed ? <ArrowDropDownIcon /> : <ArrowDropUpIcon />}
            </IconButton>
          </Tooltip>

          <Typography
            variant="h5"
            sx={{ color: "var(--color-text-secondary)", width: "350px", textAlign: "center" }}
          >
            {format(selectedDate, "EEEE - MMMM, dd/yyyy")}
          </Typography>

          <IconButton
            onClick={() => handleDateChange(addDays(selectedDate, -1))}
            size="large"
            sx={{ color: "var(--color-primary)" }}
          >
            <Box
              sx={{
                width: 12,
                height: 12,
                borderLeft: "2px solid var(--color-primary)",
                borderBottom: "2px solid var(--color-primary)",
                transform: "rotate(45deg)",
              }}
            />
          </IconButton>

          <IconButton
            onClick={() => handleDateChange(addDays(selectedDate, 1))}
            size="large"
            sx={{ color: "var(--color-primary)", marginRight: 2 }}
          >
            <Box
              sx={{
                width: 12,
                height: 12,
                borderLeft: "2px solid var(--color-primary)",
                borderBottom: "2px solid var(--color-primary)",
                transform: "rotate(-135deg)",
              }}
            />
          </IconButton>

          <Button
            variant="outlined"
            size="small"
            style={{
              width: "4.25rem",
              height: "var(--spacing-xl40)",
              minWidth: "4.25rem",
              minHeight: "var(--spacing-xl40)",
              maxHeight: "var(--spacing-xl40)",
              fontSize: 12,
              marginLeft: 16,
              borderRadius: "var(--border-radius-md)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
            }}
            onClick={() => handleDateChange(deliveryDate.today().toJSDate())}
            startIcon={<TodayIcon sx={{ marginRight: "-8px", marginLeft: "-2px" }} />}
          >
            Today
          </Button>
          <Box sx={{ display: "flex", alignItems: "center" }}>
            <PageDatePicker
              setSelectedDate={handleDateChange}
              selectedDate={selectedDate}
              marginLeft="1rem"
            />
          </Box>
        </Box>

        <Button
          variant="contained"
          size="medium"
          disabled={userRole === UserType.ClientIntake || isLoading}
          style={{
            whiteSpace: "nowrap",
            borderRadius: 5,
            marginRight: "8px",
            minWidth: "auto",
            width: "auto",
            fontSize: "0.875rem",
            padding: "8px 16px",
          }}
          onClick={() => setPopupMode("Clusters")}
          startIcon={isLoading ? <CircularProgress size={20} color="inherit" /> : <GroupWorkIcon />}
        >
          {isLoading ? "Generating..." : "Generate Clusters"}
        </Button>

        <Button
          variant="outlined"
          size="medium"
          style={{
            whiteSpace: "nowrap",
            borderRadius: 5,
            marginLeft: "0px",
            minWidth: "auto",
            width: "auto",
            fontSize: "0.875rem",
            padding: "8px 16px",
          }}
          onClick={() => setIsResetClustersConfirmOpen(true)}
          startIcon={<RestartAltIcon />}
        >
          Reset Clusters
        </Button>
      </div>

      {/* Reset Clusters confirmation dialog */}
      <Dialog
        open={isResetClustersConfirmOpen}
        onClose={() => setIsResetClustersConfirmOpen(false)}
        aria-labelledby="reset-clusters-confirm-title"
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle id="reset-clusters-confirm-title">Reset Clusters?</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            This will remove all route assignments and cluster groupings for this day. This action
            cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsResetClustersConfirmOpen(false)} color="inherit">
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              setIsResetClustersConfirmOpen(false);
              handleResetClusters();
            }}
          >
            Yes, Reset
          </Button>
        </DialogActions>
      </Dialog>

      {clusterDoc !== undefined && !isMainLoading && rows.length > 0 && unassignedRouteCount > 0 ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {`There ${unassignedRouteCount === 1 ? "is" : "are"} ${unassignedRouteCount} ${
            unassignedRouteCount === 1 ? "delivery" : "deliveries"
          } on this date without a route assignment.`}
        </Alert>
      ) : null}

      {/* Map Container */}
      <Box
        sx={{
          width: "100%",
          backgroundColor: "var(--color-background-main)",
          overflow: "hidden",
          flexShrink: 0,
          maxHeight: isMapCollapsed ? 0 : "440px",
          opacity: isMapCollapsed ? 0 : 1,
          mb: isMapCollapsed ? 0 : 2,
          transition: "max-height 260ms ease, opacity 200ms ease, margin 260ms ease",
          pointerEvents: isMapCollapsed ? "none" : "auto",
        }}
      >
        <Box sx={{ position: "relative" }}>
          <Suspense fallback={<LoadingIndicator minHeight="400px" />}>
            <ClusterMap
              allRows={rows}
              clusters={clusters}
              visibleRows={visibleRows}
              clientOverrides={clientOverrides}
              onClusterUpdate={handleIndividualClientUpdate}
              onRenumberClusters={handleRenumberClusters}
              onMarkerClick={handleMarkerClick}
              onClearHighlight={clearRowHighlight}
              visiblePopupDeliveryIds={visiblePopupDeliveryIds}
              refreshDriversTrigger={driversRefreshTrigger}
            />
          </Suspense>

          <SelectedDeliveriesControl
            deliveries={selectedDeliveriesForControls}
            onTogglePopup={handleToggleSelectedPopup}
            onRemoveSelected={clearRowHighlight}
            onShowAll={handleShowAllSelectedPopups}
            onHideAll={handleHideAllSelectedPopups}
            onClearSelected={handleClearSelectedDeliveries}
          />

          {isMainLoading && (
            <Box
              sx={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 1100,
                backgroundColor: "rgba(255, 255, 255, 0.85)",
                borderRadius: "4px",
              }}
            >
              <LoadingIndicator minHeight="100%" text="Loading deliveries..." />
            </Box>
          )}

          {!isMainLoading && rows.length === 0 && (
            <Box
              sx={{
                position: "absolute",
                inset: 0,
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                zIndex: 1100,
                backgroundColor: "rgba(255, 255, 255, 0.92)",
                borderRadius: "4px",
                border: "1px solid var(--color-border-light)",
              }}
            >
              <Typography variant="h6" color="textSecondary">
                No deliveries for selected date
              </Typography>
            </Box>
          )}
        </Box>
      </Box>

      {/* Search Bar */}
      <Box
        sx={{
          width: "100%",
          backgroundColor: "var(--color-background-main)",
          padding: "16px 0",
        }}
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
            <Box sx={{ position: "relative", flex: 1, minWidth: 0 }}>
              <input
                ref={searchAutocomplete.inputRef}
                type="text"
                value={searchQuery}
                onChange={searchAutocomplete.handleInputChange}
                onFocus={searchAutocomplete.handleInputFocus}
                onClick={searchAutocomplete.handleInputClick}
                onBlur={searchAutocomplete.handleInputBlur}
                onKeyDown={searchAutocomplete.handleInputKeyDown}
                onKeyUp={searchAutocomplete.handleInputKeyUp}
                placeholder='Search deliveries (use ; between filters, e.g., address:"123 Main St NE"; cluster:1,2; driver:maria; name:"john smith")'
                style={{
                  width: "100%",
                  height: "60px",
                  backgroundColor: "var(--color-background-gray)",
                  border: "none",
                  borderRadius: "30px",
                  padding: "0 56px 0 24px",
                  fontSize: "16px",
                  color: "var(--color-text-dark)",
                  boxSizing: "border-box",
                }}
              />
              {searchQuery.trim() !== "" && (
                <button
                  type="button"
                  aria-label="Clear delivery search"
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedRows(new Set());
                    setSelectedClusters(new Set());
                    requestAnimationFrame(() => {
                      const input = searchAutocomplete.inputRef.current;
                      if (!input) return;
                      input.focus();
                      input.setSelectionRange(0, 0);
                    });
                  }}
                  style={{
                    position: "absolute",
                    right: "16px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    width: "28px",
                    height: "28px",
                    borderRadius: "50%",
                    border: "none",
                    backgroundColor: "var(--color-border-light)",
                    color: "var(--color-text-dark)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "16px",
                    lineHeight: 1,
                  }}
                >
                  <ClearIcon fontSize="small" />
                </button>
              )}
            </Box>

            <RouteSearchSavedFilters
              currentQuery={searchQuery}
              savedSearches={savedSearches}
              onSaveCurrentSearch={handleSaveCurrentRouteSearch}
              onApplySavedSearch={handleApplySavedRouteSearch}
              onOverwriteSavedSearch={handleOverwriteRouteSearch}
              onDeleteSavedSearch={handleDeleteRouteSearch}
              hasDeliveries={rows.length > 0}
            />
          </Box>
          {hasActiveRouteFilter && (
            <Typography variant="body2" sx={{ color: "text.secondary", px: 1 }}>
              Showing {sortedRows.length} filtered {sortedRows.length === 1 ? "delivery" : "deliveries"} of {rows.length}
            </Typography>
          )}
          <Box sx={{ display: "flex", justifyContent: "space-between", marginTop: "16px" }}>
            {/* Left group: Assign Driver & Time */}
            <Box sx={{ display: "flex", flex: 1, minWidth: 0, gap: "8px", flexWrap: "wrap" }}>
              <Button
                variant="contained"
                size="medium"
                startIcon={<AssignmentIndIcon />}
                disabled={selectedRouteIdsForAction.length <= 0}
                style={{
                  whiteSpace: "nowrap",
                  borderRadius: 5,
                  marginRight: "0px",
                  minWidth: "auto",
                  width: "auto",
                  fontSize: "0.875rem",
                  padding: "8px 16px",
                }}
                onClick={() => setPopupMode("Driver")}
              >
                Assign Driver & Time
              </Button>
            </Box>
            {/* Right group: Report and data export actions */}
            <Box
              sx={{
                display: "flex",
                flexShrink: 0,
                gap: "8px",
                flexWrap: "nowrap",
                justifyContent: "flex-end",
              }}
            >
              <Button
                variant="outlined"
                size="medium"
                startIcon={<PrintIcon />}
                disabled={rows.length === 0 || isMainLoading || isLoadingClusters}
                style={{
                  whiteSpace: "nowrap",
                  borderRadius: 5,
                  marginRight: "0px",
                  minWidth: "auto",
                  width: "auto",
                  fontSize: "0.875rem",
                  padding: "8px 16px",
                }}
                onClick={() => {
                  setExportOption(null);
                  setExportScope(defaultExportScope);
                  setPopupMode("ReportOptions");
                }}
              >
                Print Route Reports
              </Button>
              <Button
                variant="contained"
                size="medium"
                startIcon={<FileDownloadIcon />}
                style={{
                  whiteSpace: "nowrap",
                  borderRadius: 5,
                  marginRight: "0px",
                  minWidth: "auto",
                  width: "auto",
                  fontSize: "0.875rem",
                  padding: "8px 16px",
                }}
                onClick={() => {
                  setExportOption(null);
                  setExportScope(defaultExportScope);
                  setPopupMode("Export");
                }}
              >
                Export
              </Button>
            </Box>
          </Box>
        </Box>
      </Box>
      {/* Add daily limit calculation and pass to EventCountHeader */}
      {(() => {
        // Calculate the daily limit for the selected date
        const selectedDateObj = TimeUtils.fromJSDate(selectedDate);
        const dayOfWeek = selectedDateObj.weekday % 7; // Luxon weekday: 1=Monday, convert to 0=Sunday format
        const adjustedDayOfWeek = dayOfWeek === 7 ? 0 : dayOfWeek; // Convert Sunday from 7 to 0
        const dailyLimit =
          limits && limits.length > adjustedDayOfWeek ? limits[adjustedDayOfWeek] : undefined;

        return (
          <EventCountHeader events={isMainLoading ? deliveriesForDate : rows} limit={dailyLimit} />
        );
      })()}

      <Box
        sx={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          margin: "0 auto",
          paddingBottom: "2vh",
          width: "100%",
          maxHeight: "none",
        }}
      >
        {/* Dietary Restrictions Color Legend - only show when column is added */}
        {customColumns.some(
          (col) =>
            col.propertyKey === "deliveryDetails.dietaryRestrictions" ||
            col.propertyKey === "dietaryRestrictions"
        ) && <DietaryRestrictionsLegend />}

        <TableContainer
          component={Paper}
          sx={{
            height:
              isLoading || sortedRows.length > 0 ? (isMapCollapsed ? "72vh" : "60vh") : "auto",
            width: "100%",
          }}
        >
          {isLoading ? (
            // Skeleton loader
            <Table stickyHeader>
              <TableHead>
                <TableRow>
                  {fields.map((field) => (
                    <TableCell
                      key={field.key}
                      className="table-header"
                      style={{
                        width:
                          field.type === "checkbox"
                            ? "60px"
                            : field.key === "fullname"
                              ? "250px"
                              : field.key === "clusterIdChange"
                                ? "180px"
                                : field.key === "deliveryDetails.deliveryInstructions"
                                  ? "300px"
                                  : field.key === "assignedDriver" || field.key === "assignedTime"
                                    ? "180px"
                                    : "150px",
                        textAlign: "center",
                        padding: "10px",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                    >
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 1,
                        }}
                      >
                        {field.label}
                      </Box>
                    </TableCell>
                  ))}
                  {customColumns.map((col) => (
                    <TableCell
                      key={col.id}
                      className="table-header"
                      style={{
                        width: "150px",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                    >
                      Custom Column
                    </TableCell>
                  ))}
                  <TableCell
                    className="table-header"
                    style={{
                      width: "50px",
                      backgroundColor: "var(--color-background-green-tint)",
                    }}
                  >
                    +
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {Array.from({ length: 8 }).map((_, skeletonIndex) => (
                  <TableRow key={`skeleton-${skeletonIndex}`}>
                    {fields.map((field) => (
                      <TableCell
                        key={field.key}
                        style={{
                          textAlign: "center",
                          padding: "10px",
                          width:
                            field.type === "checkbox"
                              ? "60px"
                              : field.key === "fullname"
                                ? "250px"
                                : field.key === "clusterIdChange"
                                  ? "180px"
                                  : field.key === "deliveryDetails.deliveryInstructions"
                                    ? "300px"
                                    : field.key === "assignedDriver" || field.key === "assignedTime"
                                      ? "180px"
                                      : "150px",
                        }}
                      >
                        {field.type === "checkbox" ? (
                          <Box sx={{ display: "flex", justifyContent: "center" }}>
                            <Box
                              sx={{
                                width: 20,
                                height: 20,
                                backgroundColor: "var(--color-border-medium)",
                                borderRadius: "4px",
                                animation: "pulse 1.5s ease-in-out infinite",
                                "@keyframes pulse": {
                                  "0%, 100%": { opacity: 0.4 },
                                  "50%": { opacity: 0.8 },
                                },
                              }}
                            />
                          </Box>
                        ) : (
                          <Box
                            sx={{
                              height: 20,
                              backgroundColor: "var(--color-border-medium)",
                              borderRadius: "4px",
                              animation: "pulse 1.5s ease-in-out infinite",
                              animationDelay: `${skeletonIndex * 0.1}s`,
                              "@keyframes pulse": {
                                "0%, 100%": { opacity: 0.4 },
                                "50%": { opacity: 0.8 },
                              },
                            }}
                          />
                        )}
                      </TableCell>
                    ))}
                    {customColumns.map((col) => (
                      <TableCell
                        key={col.id}
                        style={{ width: "150px", textAlign: "center", padding: "10px" }}
                      >
                        <Box
                          sx={{
                            height: 20,
                            backgroundColor: "var(--color-border-medium)",
                            borderRadius: "4px",
                            animation: "pulse 1.5s ease-in-out infinite",
                            animationDelay: `${skeletonIndex * 0.1}s`,
                            "@keyframes pulse": {
                              "0%, 100%": { opacity: 0.4 },
                              "50%": { opacity: 0.8 },
                            },
                          }}
                        />
                      </TableCell>
                    ))}
                    <TableCell style={{ width: "50px" }}>
                      {/* Empty space for add button */}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : sortedRows.length > 0 ? (
            <TableVirtuoso
              ref={virtuosoRef}
              style={{ height: "100%" }}
              data={sortedRows}
              components={VirtuosoTableComponents}
              itemContent={(index, row) => {
                const isHighlighted = selectedDeliveryIds.has(row.id);
                const cellIndex = { current: 0 };
                const getCellSx = () => {
                  const isFirst = cellIndex.current === 0;
                  const totalCells = fields.length + customColumns.length + 1;
                  const isLast = cellIndex.current === totalCells - 1;
                  cellIndex.current++;
                  return isHighlighted
                    ? {
                        backgroundColor: "rgba(144, 238, 144, 0.7) !important",
                        borderTop: "2px solid #90EE90 !important",
                        borderBottom: "2px solid #90EE90 !important",
                        borderLeft: isFirst ? "2px solid #90EE90 !important" : "none",
                        borderRight: isLast ? "2px solid #90EE90 !important" : "none",
                      }
                    : {};
                };
                return (
                  <>
                    {fields.map((field) => (
                      <TableCell
                        sx={getCellSx()}
                        onClick={() => handleRowClick(row.id)}
                        key={field.key}
                        style={{
                          textAlign: "center",
                          padding: "10px",
                          width:
                            field.type === "checkbox"
                              ? "60px"
                              : field.key === "fullname"
                                ? "250px"
                                : field.key === "clusterIdChange"
                                  ? "180px"
                                  : field.key === "deliveryDetails.deliveryInstructions"
                                    ? "300px"
                                    : field.key === "assignedDriver" || field.key === "assignedTime"
                                      ? "180px"
                                      : "150px",
                        }}
                      >
                        {field.type === "checkbox" ? (
                          <Checkbox
                            size="small"
                            disabled={userRole === UserType.ClientIntake}
                            checked={selectedRows.has(row.id)}
                            onChange={() => handleCheckboxChange(row)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : field.type === "select" && field.key === "clusterIdChange" ? (
                          // Custom Cluster Dropdown
                          <FormControl variant="standard" size="small" sx={{ minWidth: 120 }}>
                            <Select
                              value={row.clusterId || ""}
                              disabled={userRole === UserType.ClientIntake}
                              onChange={(event: SelectChangeEvent<string>) =>
                                handleClusterChange(row, event.target.value)
                              }
                              sx={{
                                fontSize: "inherit",
                                "& .MuiSelect-select": {
                                  padding: "4px 10px",
                                  backgroundColor: row.clusterId
                                    ? clusterColorMap(row.clusterId)
                                    : "transparent",
                                  color: row.clusterId ? "white" : "inherit",
                                  fontWeight: row.clusterId ? "bold" : "normal",
                                  textShadow: row.clusterId
                                    ? ".5px .5px .5px #000, -.5px .5px .5px #000, -.5px -.5px 0px var(--color-border-black), .5px -.5px 0px #000"
                                    : undefined,
                                  borderRadius: "4px",
                                },
                                "&:before": { borderBottom: "none" },
                                "&:hover:not(.Mui-disabled):before": { borderBottom: "none" },
                                "&:after": { borderBottom: "none" },
                              }}
                            >
                              {clusters.length === 0 ? (
                                <MenuItem disabled value="">
                                  <span style={{ color: "var(--color-text-light)" }}>
                                    No Clusters
                                  </span>
                                </MenuItem>
                              ) : (
                                clusterOptions.map((option) =>
                                  option.value === "__add__" ? (
                                    <MenuItem key="__add__" value="__add__">
                                      <Chip
                                        label={"+ Add Cluster"}
                                        sx={{
                                          backgroundColor: "var(--color-border-input)",
                                          color: "var(--color-text-dark)",
                                          fontWeight: "bold",
                                          border: "1px solid var(--color-text-light)",
                                        }}
                                      />
                                    </MenuItem>
                                  ) : (
                                    <MenuItem key={option.value} value={option.value}>
                                      <Chip
                                        label={option.label}
                                        style={
                                          typeof option.color === "string"
                                            ? {
                                                backgroundColor: option.color,
                                                color: "var(--color-white)",
                                                border: "1px solid black",
                                                fontWeight: "bold",
                                                textShadow:
                                                  ".5px .5px .5px var(--color-border-black), -.5px .5px .5px #000, -.5px -.5px 0px #000, .5px -.5px 0px var(--color-border-black)",
                                              }
                                            : undefined
                                        }
                                        sx={{
                                          pointerEvents: "none",
                                          "& .MuiChip-label": {
                                            textShadow:
                                              typeof option.color === "string"
                                                ? ".5px .5px .5px #000, -.5px .5px .5px #000, -.5px -.5px 0px #000, .5px -.5px 0px #000"
                                                : undefined,
                                          },
                                        }}
                                      />
                                    </MenuItem>
                                  )
                                )
                              )}
                            </Select>
                          </FormControl>
                        ) : field.compute ? (
                          (() => {
                            const computedValue =
                              field.key === "assignedDriver" || field.key === "assignedTime"
                                ? field.compute?.(row, clusters, clientOverrides)
                                : field.compute?.(row);

                            if (field.key === "fullname") {
                              const rowRecord = row as Record<string, unknown>;
                              const missedStrikeCount =
                                typeof rowRecord.missedStrikeCount === "number"
                                  ? rowRecord.missedStrikeCount
                                  : undefined;
                              const statusPresentation = getClientStatusPresentation(
                                rowRecord.activeStatus === false ? false : true,
                                missedStrikeCount
                              );

                              const statusIcon = statusPresentation.isActive ? (
                                <CheckCircleIcon
                                  sx={{
                                    color: statusPresentation.color,
                                    fontSize: "1.1rem",
                                  }}
                                />
                              ) : (
                                <CancelIcon
                                  sx={{
                                    color: statusPresentation.color,
                                    fontSize: "1.1rem",
                                  }}
                                />
                              );

                              return (
                                <span
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "flex-start",
                                    width: "100%",
                                    gap: "4px",
                                  }}
                                >
                                  <Tooltip title={statusPresentation.tooltip} placement="right">
                                    <span
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        width: "18px",
                                        minWidth: "18px",
                                      }}
                                    >
                                      {statusIcon}
                                    </span>
                                  </Tooltip>
                                  <Link
                                    to={`/profile/${row.id}`}
                                    style={{
                                      color: "var(--color-primary-darker)",
                                      textDecoration: "none",
                                      fontWeight: "500",
                                      lineHeight: 1.2,
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {computedValue}
                                  </Link>
                                </span>
                              );
                            } else if (field.key === "tags") {
                              const tags = normalizeDeliveryTags(row.tags);
                              return tags.length === 0 ? (
                                <span
                                  style={{ color: "var(--color-text-medium)", fontStyle: "italic" }}
                                >
                                  None
                                </span>
                              ) : (
                                <div
                                  style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    gap: "4px",
                                    justifyContent: "center",
                                  }}
                                >
                                  {tags.map((tag: string) => {
                                    const color = getTagColor(tag, tagColors);
                                    return (
                                      <Chip
                                        key={tag}
                                        label={tag}
                                        size="small"
                                        sx={{
                                          backgroundColor: color,
                                          color: getReadableTagTextColor(color),
                                          fontSize: "0.75rem",
                                          fontWeight: 500,
                                          "&:hover": { backgroundColor: color },
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              );
                            } else {
                              return renderSafeCellValue(computedValue);
                            }
                          })()
                        ) : (
                          (() => {
                            const val = row[field.key as keyof DeliveryRowData];
                            // Only for LastDeliveryDate, always blank if missing or 'N/A'
                            // Globally blank out any cell with 'N/A'
                            if (
                              val === null ||
                              val === undefined ||
                              val === "" ||
                              (typeof val === "string" && val.trim().toUpperCase() === "N/A")
                            )
                              return "";
                            return formatTimestampLikeDate(val);
                          })()
                        )}
                      </TableCell>
                    ))}
                    {customColumns.map((col) => (
                      <TableCell
                        sx={getCellSx()}
                        onClick={() => handleRowClick(row.id)}
                        key={col.id}
                        style={{
                          width: "150px",
                          textAlign: "center",
                          padding: "10px",
                        }}
                      >
                        {col.propertyKey !== "none"
                          ? col.propertyKey === "address"
                            ? `${formatAddressWithQuadrantAndUnit(row.address, row.quadrant, row.address2)}${row.zipCode ? " " + row.zipCode : ""}`.trim()
                            : col.propertyKey === "deliveryDetails.dietaryRestrictions"
                              ? (() => {
                                  const dr = row.deliveryDetails?.dietaryRestrictions;
                                  if (!dr)
                                    return (
                                      <span
                                        style={{
                                          color: "var(--color-text-medium)",
                                          fontStyle: "italic",
                                        }}
                                      >
                                        None
                                      </span>
                                    );
                                  const restrictions: string[] = [];
                                  if (dr.vegetarian) restrictions.push("Vegetarian");
                                  if (dr.vegan) restrictions.push("Vegan");
                                  if (dr.glutenFree) restrictions.push("Gluten Free");
                                  if (dr.nutFree) restrictions.push("Nut Free");
                                  if (dr.dairyFree) restrictions.push("Dairy Free");
                                  if (dr.halal) restrictions.push("Halal");
                                  if (dr.kosher) restrictions.push("Kosher");
                                  if (dr.other) {
                                    const otherStr = String(dr.other).trim();
                                    if (otherStr) restrictions.push(`Other: ${otherStr}`);
                                  }

                                  return restrictions.length > 0 ? (
                                    <Box
                                      sx={{
                                        display: "flex",
                                        flexWrap: "wrap",
                                        gap: 0.5,
                                        justifyContent: "center",
                                      }}
                                    >
                                      {restrictions.map((restriction, index) => (
                                        <Chip
                                          key={index}
                                          label={restriction}
                                          size="small"
                                          sx={{
                                            backgroundColor: "var(--color-warning)",
                                            color: "var(--color-white)",
                                            fontSize: "0.7rem",
                                          }}
                                        />
                                      ))}
                                    </Box>
                                  ) : (
                                    <span
                                      style={{
                                        color: "var(--color-text-medium)",
                                        fontStyle: "italic",
                                      }}
                                    >
                                      None
                                    </span>
                                  );
                                })()
                              : col.propertyKey.includes("deliveryInstructions")
                                ? (() => {
                                    const instructions = row.deliveryDetails?.deliveryInstructions;
                                    return instructions && instructions.trim() !== ""
                                      ? instructions
                                      : "No instructions";
                                  })()
                                : col.propertyKey ===
                                    "deliveryDetails.dietaryRestrictions.dietaryPreferences"
                                  ? row.deliveryDetails?.dietaryRestrictions?.dietaryPreferences &&
                                    row.deliveryDetails?.dietaryRestrictions?.dietaryPreferences.trim() !==
                                      ""
                                    ? formatTimestampLikeDate(
                                        row.deliveryDetails?.dietaryRestrictions?.dietaryPreferences.trim()
                                      )
                                    : ""
                                  : (() => {
                                      const val = row[col.propertyKey as keyof DeliveryRowData];
                                      if (
                                        col.propertyKey === "LastDeliveryDate" ||
                                        col.propertyKey === "lastDeliveryDate"
                                      ) {
                                        if (
                                          val === null ||
                                          val === undefined ||
                                          val === "" ||
                                          (typeof val === "string" &&
                                            val.trim().toUpperCase() === "N/A")
                                        )
                                          return "";
                                      }
                                      if (
                                        col.propertyKey === "ReferralEntity" ||
                                        col.propertyKey === "referralEntity"
                                      ) {
                                        if (val && typeof val === "object") {
                                          const name = val.name || "";
                                          const org = val.organization || "";
                                          const display = [name, org].filter(Boolean).join(", ");
                                          return display || "";
                                        }
                                      }
                                      return formatTimestampLikeDate(val);
                                    })()
                          : ""}
                      </TableCell>
                    ))}
                    <TableCell
                      sx={getCellSx()}
                      onClick={() => handleRowClick(row.id)}
                      style={{ width: "50px" }}
                    >
                      {/* Add button space */}
                    </TableCell>
                  </>
                );
              }}
              fixedHeaderContent={() => (
                <TableRow>
                  {fields.map((field) => (
                    <TableCell
                      key={field.key}
                      className="table-header"
                      style={{
                        position: "sticky",
                        top: 0,
                        zIndex: 3,
                        width:
                          field.type === "checkbox"
                            ? "60px"
                            : field.key === "fullname"
                              ? "250px"
                              : field.key === "clusterIdChange"
                                ? "180px"
                                : field.key === "deliveryDetails.deliveryInstructions"
                                  ? "300px"
                                  : field.key === "assignedDriver" || field.key === "assignedTime"
                                    ? "180px"
                                    : "150px",
                        textAlign: "center",
                        padding: "10px",
                        cursor:
                          field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions"
                            ? "pointer"
                            : "default",
                        userSelect: "none",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                      onClick={() =>
                        (field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions") &&
                        handleSort(field)
                      }
                    >
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 1,
                        }}
                      >
                        {field.label}
                        {(field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions") && (
                          <>
                            {String(field.key) === sortedColumn ? (
                              sortOrder === "asc" ? (
                                <ArrowDropUpIcon />
                              ) : (
                                <ArrowDropDownIcon />
                              )
                            ) : (
                              <UnfoldMoreIcon sx={{ opacity: 0.3 }} />
                            )}
                          </>
                        )}
                      </Box>
                    </TableCell>
                  ))}
                  {customColumns.map((col) => (
                    <TableCell
                      className="table-header"
                      key={col.id}
                      style={{
                        position: "sticky",
                        top: 0,
                        zIndex: 3,
                        width: "150px",
                        userSelect: "none",
                        cursor: col.propertyKey !== "none" ? "pointer" : "default",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                      onClick={() =>
                        col.propertyKey !== "none" && handleSort({ key: col.propertyKey } as Field)
                      }
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <Select
                          value={col.propertyKey}
                          onChange={(event) => handleCustomHeaderChange(event, col.id)}
                          variant="outlined"
                          displayEmpty
                          size="small"
                          onClick={(e) => e.stopPropagation()} // Prevent sorting when clicking dropdown
                          sx={{
                            minWidth: 120,
                            color: "var(--color-primary)",
                            "& .MuiOutlinedInput-notchedOutline": {
                              borderColor: "#bfdfd4",
                            },
                            "&:hover .MuiOutlinedInput-notchedOutline": {
                              borderColor: "var(--color-primary)",
                            },
                          }}
                        >
                          {allowedPropertyKeys.map((key: string) => {
                            let label = key;
                            if (key === "none") label = "None";
                            if (key === "address") label = "Address";
                            if (key === "adults") label = "Adults";
                            if (key === "children") label = "Children";
                            if (key === "famStartDate") label = "Fam Start Date";
                            if (key === "deliveryFreq") label = "Delivery Freq";
                            if (key === "deliveryDetails.dietaryRestrictions")
                              label = "Dietary Restrictions";
                            if (key === "deliveryDetails.dietaryRestrictions.dietaryPreferences")
                              label = "Dietary Preferences";
                            if (key === "ethnicity") label = "Ethnicity";
                            if (key === "gender") label = "Gender";
                            if (key === "language") label = "Language";
                            if (key === "lifeChallenges") label = "Lifestyle Challenges";
                            if (key === "notes") label = "Notes";
                            if (key === "phone") label = "Phone";
                            if (key === "referralEntity") label = "Referral Entity";
                            if (key === "tags") label = "Tags";
                            if (key === "tefapCertDate") label = "TEFAP Cert";
                            if (key === "dob") label = "DOB";
                            if (key === "lastDeliveryDate") label = "Last Delivery Date";
                            return (
                              <MenuItem key={key} value={key}>
                                {label}
                              </MenuItem>
                            );
                          })}
                        </Select>
                        {/* Show sort icon if this custom column is currently sorted */}
                        {col.propertyKey !== "none" &&
                          (sortedColumn === col.propertyKey ? (
                            sortOrder === "asc" ? (
                              <ArrowDropUpIcon />
                            ) : (
                              <ArrowDropDownIcon />
                            )
                          ) : (
                            <UnfoldMoreIcon sx={{ opacity: 0.3 }} />
                          ))}
                        {/*Add Remove Button*/}
                        <IconButton
                          size="small"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveCustomColumn(col.id);
                          }}
                          aria-label={`Remove ${col.label || "custom"} column`}
                          title={`Remove ${col.label || "custom"} column`}
                          sx={{
                            color: "var(--color-error-text)",
                            "&:hover": {
                              backgroundColor: "rgba(211, 47, 47, 0.04)",
                            },
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </TableCell>
                  ))}
                  {/* Add button cell */}
                  <TableCell
                    className="table-header"
                    align="right"
                    style={{
                      position: "sticky",
                      top: 0,
                      zIndex: 3,
                      backgroundColor: "var(--color-background-green-tint)",
                    }}
                  >
                    <IconButton
                      onClick={handleAddCustomColumn}
                      color="primary"
                      aria-label="add custom column"
                      sx={{
                        backgroundColor: "rgba(37, 126, 104, 0.06)",
                        "&:hover": {
                          backgroundColor: "rgba(37, 126, 104, 0.12)",
                        },
                      }}
                    >
                      <AddIcon sx={{ color: "var(--color-primary)" }} />
                    </IconButton>
                  </TableCell>
                  {/* Add empty cell for the action menu - keeping this for now */}
                  {/* <TableCell 
                  className="table-header"
                  style={{
                    width: "50px",
                    textAlign: "center",
                    padding: "10px",
                  }}
                ></TableCell> */}
                </TableRow>
              )}
            />
          ) : (
            // No data state - just show headers
            <Table stickyHeader>
              <TableHead>
                <TableRow>
                  {fields.map((field) => (
                    <TableCell
                      key={field.key}
                      className="table-header"
                      style={{
                        width:
                          field.type === "checkbox"
                            ? "60px"
                            : field.key === "fullname"
                              ? "250px"
                              : field.key === "clusterIdChange"
                                ? "180px"
                                : field.key === "deliveryDetails.deliveryInstructions"
                                  ? "300px"
                                  : field.key === "assignedDriver" || field.key === "assignedTime"
                                    ? "180px"
                                    : "150px",
                        textAlign: "center",
                        padding: "10px",
                        cursor:
                          field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions"
                            ? "pointer"
                            : "default",
                        userSelect: "none",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                      onClick={() =>
                        (field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions") &&
                        handleSort(field)
                      }
                    >
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 1,
                        }}
                      >
                        {field.label}
                        {(field.key === "fullname" ||
                          field.key === "clusterIdChange" ||
                          field.key === "tags" ||
                          field.key === "zipCode" ||
                          field.key === "ward" ||
                          field.key === "assignedDriver" ||
                          field.key === "assignedTime" ||
                          field.key === "deliveryDetails.deliveryInstructions") && (
                          <>
                            {String(field.key) === sortedColumn ? (
                              sortOrder === "asc" ? (
                                <ArrowDropUpIcon />
                              ) : (
                                <ArrowDropDownIcon />
                              )
                            ) : (
                              <UnfoldMoreIcon sx={{ opacity: 0.3 }} />
                            )}
                          </>
                        )}
                      </Box>
                    </TableCell>
                  ))}
                  {customColumns.map((col) => (
                    <TableCell
                      className="table-header"
                      key={col.id}
                      style={{
                        width: "150px",
                        userSelect: "none",
                        cursor: col.propertyKey !== "none" ? "pointer" : "default",
                        backgroundColor: "var(--color-background-green-tint)",
                      }}
                      onClick={() =>
                        col.propertyKey !== "none" && handleSort({ key: col.propertyKey } as Field)
                      }
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <Select
                          value={col.propertyKey}
                          onChange={(event) => handleCustomHeaderChange(event, col.id)}
                          variant="outlined"
                          displayEmpty
                          size="small"
                          onClick={(e) => e.stopPropagation()} // Prevent sorting when clicking dropdown
                          sx={{
                            minWidth: 120,
                            color: "var(--color-primary)",
                            "& .MuiOutlinedInput-notchedOutline": {
                              borderColor: "#bfdfd4",
                            },
                            "&:hover .MuiOutlinedInput-notchedOutline": {
                              borderColor: "var(--color-primary)",
                            },
                          }}
                        >
                          {allowedPropertyKeys.map((key: string) => {
                            let label = key;
                            if (key === "none") label = "None";
                            if (key === "address") label = "Address";
                            if (key === "adults") label = "Adults";
                            if (key === "children") label = "Children";
                            if (key === "famStartDate") label = "Fam Start Date";
                            if (key === "deliveryFreq") label = "Delivery Freq";
                            if (key === "deliveryDetails.dietaryRestrictions")
                              label = "Dietary Restrictions";
                            if (key === "ethnicity") label = "Ethnicity";
                            if (key === "gender") label = "Gender";
                            if (key === "language") label = "Language";
                            if (key === "lifeChallenges") label = "Lifestyle Challenges";
                            if (key === "notes") label = "Notes";
                            if (key === "phone") label = "Phone";
                            if (key === "referralEntity") label = "Referral Entity";
                            if (key === "tefapCertDate") label = "TEFAP Cert";
                            if (key === "dob") label = "DOB";
                            if (key === "lastDeliveryDate") label = "Last Delivery Date";
                            return (
                              <MenuItem key={key} value={key}>
                                {label}
                              </MenuItem>
                            );
                          })}
                        </Select>
                        {/* Show sort icon if this custom column is currently sorted */}
                        {col.propertyKey !== "none" &&
                          (sortedColumn === col.propertyKey ? (
                            sortOrder === "asc" ? (
                              <ArrowDropUpIcon />
                            ) : (
                              <ArrowDropDownIcon />
                            )
                          ) : (
                            <UnfoldMoreIcon sx={{ opacity: 0.3 }} />
                          ))}
                        {/*Add Remove Button*/}
                        <IconButton
                          size="small"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveCustomColumn(col.id);
                          }}
                          aria-label={`Remove ${col.label || "custom"} column`}
                          title={`Remove ${col.label || "custom"} column`}
                          sx={{
                            color: "var(--color-error-text)",
                            "&:hover": {
                              backgroundColor: "rgba(211, 47, 47, 0.04)",
                            },
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </TableCell>
                  ))}
                  {/* Add button cell */}
                  <TableCell
                    className="table-header"
                    align="right"
                    style={{
                      backgroundColor: "var(--color-background-green-tint)",
                    }}
                  >
                    <IconButton
                      onClick={handleAddCustomColumn}
                      color="primary"
                      aria-label="add custom column"
                      sx={{
                        backgroundColor: "rgba(37, 126, 104, 0.06)",
                        "&:hover": {
                          backgroundColor: "rgba(37, 126, 104, 0.12)",
                        },
                      }}
                    >
                      <AddIcon sx={{ color: "var(--color-primary)" }} />
                    </IconButton>
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>{/* Empty table body - just headers shown */}</TableBody>
            </Table>
          )}
        </TableContainer>
      </Box>

      {/* Assign Driver Popup */}
      <Dialog open={popupMode === "Driver"} onClose={resetSelections} maxWidth="xs" fullWidth>
        <DialogTitle>Assign Driver & Time</DialogTitle>
        <DialogContent>
          <AssignDriverPopup
            assignDriverAndTime={assignDriverAndTime}
            setPopupMode={setPopupMode}
            initialDriverName={selectedRouteAssignment.driverName}
            initialTime={selectedRouteAssignment.time}
            onDriversUpdated={triggerDriverRefresh}
          />
        </DialogContent>
      </Dialog>

      {/* Export Options Popup */}

      {popupMode === "Reports" ? (
        <RouteReportsPreview reportData={routeReportData} onClose={resetSelections} />
      ) : null}

      <Dialog
        open={popupMode === "ReportOptions"}
        onClose={resetSelections}
        maxWidth="sm"
        fullWidth
        disableScrollLock
      >
        <DialogTitle>Print Route Reports</DialogTitle>
        <DialogContent sx={{ pt: 3, overflowY: "auto", overflowX: "hidden" }}>
          <RouteExportOptions
            exportOption={exportOption}
            exportScope={exportScope}
            scopeCounts={routeTypeScopeCounts}
            scopeIssueCounts={reportScopeIssueCounts}
            purpose="report"
            onSelectOption={handleSelectExportOption}
            onSelectScope={setExportScope}
            onDownload={() => setPopupMode("Reports")}
            onBack={() => {
              if (exportOption) {
                setExportOption(null);
                setExportScope(defaultExportScope);
                return;
              }

              resetSelections();
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={popupMode === "Export"} onClose={resetSelections} maxWidth="sm" fullWidth>
        <DialogTitle>Export Options</DialogTitle>
        <DialogContent sx={{ pt: 3, overflowY: "auto", overflowX: "hidden" }}>
          <RouteExportOptions
            exportOption={exportOption}
            exportScope={exportScope}
            scopeCounts={routeTypeScopeCounts}
            onSelectOption={handleSelectExportOption}
            onSelectScope={setExportScope}
            onDownload={handleDownloadExport}
            onBack={() => {
              if (exportOption) {
                setExportOption(null);
                setExportScope(defaultExportScope);
                return;
              }

              resetSelections();
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Generate Clusters Popup */}
      {popupMode === "Clusters" && (
        <Dialog open onClose={resetSelections} maxWidth="xs" fullWidth>
          <DialogTitle>Generate Clusters</DialogTitle>
          <DialogContent>
            <GenerateClustersPopup
              onGenerateClusters={generateClusters}
              onClose={resetSelections}
            />
          </DialogContent>
        </Dialog>
      )}
    </Box>
  );
};

export default DeliverySpreadsheet;
