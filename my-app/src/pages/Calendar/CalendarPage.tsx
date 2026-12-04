import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import Drawer from "@mui/material/Drawer";
import Toolbar from "@mui/material/Toolbar";
import IconButton from "@mui/material/IconButton";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import { DayPilot } from "@daypilot/daypilot-lite-react";
import { AppBar, Box, styled, Typography } from "@mui/material";
import { collection, doc, getDoc } from "firebase/firestore";
import { db } from "../../auth/firebaseConfig";
import { useNavigate, useSearchParams } from "react-router-dom";
import { auth } from "../../auth/firebaseConfig";
import AddDeliveryDialog from "./components/AddDeliveryDialog";
import CalendarHeader from "./components/CalendarHeader";
import CalendarPopper from "./components/CalendarPopper";
import DayView from "./components/DayView";
import MonthView from "./components/MonthView";
import {
  CalendarConfig,
  CalendarEvent,
  DateLimit,
  DeliveryEvent,
  Driver,
  NewDelivery,
  ViewType,
} from "../../types/calendar-types";
import { ClientProfile } from "../../types/client-types";
import { useLimits } from "./components/useLimits";
import DeliveryService from "../../services/delivery-service";
import { clientService } from "../../services/client-service";
import DriverService from "../../services/driver-service";
import { deliveryDate } from "../../utils/deliveryDate";
import { RecurringDeliveryProvider } from "../../context/RecurringDeliveryContext";
import CalendarSkeleton from "../../components/skeletons/CalendarSkeleton";
import CalendarHeaderSkeleton from "../../components/skeletons/CalendarHeaderSkeleton";
import { useNotifications } from "../../components/NotificationProvider";
import { buildHouseholdSnapshot } from "../../utils/householdSnapshot";
import { deliveryEventEmitter } from "../../utils/deliveryEventEmitter";
import { getCalendarViewRange, getTodayDayPilotDate } from "./components/calendarDateRange";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH_EVENTS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLIENT_PRELOAD_PAGE_SIZE = 500;

const StyledCalendarContainer = styled(Box)(({ theme }) => ({
  display: "flex",
  padding: theme.spacing(1),
  flexGrow: 1,
  minHeight: 0, // Allow flex item to shrink below content size
  overflow: "hidden",
  "& .calendar_default_main": {
    fontFamily: theme.typography.fontFamily,
  },
  "&[data-view='Month']": {
    "& > div > div": {
      borderBottom: "2px solid #e0e0e0 !important",
    },
    "& .calendar_default_main, & [class*='calendar'], & .daypilot_month_main, & [class*='daypilot']":
      {
        borderBottom: "2px solid var(--color-border-medium) !important",
      },
    "& .daypilot_month": {
      borderBottom: "2px solid var(--color-border-medium) !important",
    },
    "& [class*='daypilot']": {
      borderBottom: "2px solid #e0e0e0 !important",
    },
  },
}));

const CalendarContent = styled(Box)(({ theme }) => ({
  flexGrow: 1,
  position: "relative",
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  overflow: "hidden",
  // Add border to calendar content when parent has data-view="Month"
  "[data-view='Month'] &": {
    borderBottom: "2px solid var(--color-border-medium)",
  },
}));

const CalendarPage: React.FC = React.memo(() => {
  const { showSuccess, showError } = useNotifications();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerWidth = 240;
  const renderCount = useRef(0);
  renderCount.current += 1;

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Initialize currentDate from URL params or default to today
  const getInitialDate = () => {
    const dateParam = searchParams.get("date");
    if (dateParam) {
      try {
        return new DayPilot.Date(dateParam);
      } catch {
        // If date param is invalid, fall back to today
        return getTodayDayPilotDate();
      }
    }
    return getTodayDayPilotDate();
  };
  const [currentDate, setCurrentDate] = useState<DayPilot.Date>(getInitialDate());
  // Date most recently written to the URL by updateCurrentDate that the router
  // has not applied yet (see the URL sync effect below).
  const pendingUrlDateRef = useRef<string | null>(null);
  // Date in the URL as of the last applied location.
  const urlDateRef = useRef<string | null>(searchParams.get("date"));
  // Custom function to update both state and URL params
  const updateCurrentDate = useCallback(
    (newDate: DayPilot.Date) => {
      const dateKey = newDate.toString("yyyy-MM-dd");
      // Writing the date the URL already has leaves searchParams unchanged, so the
      // sync effect would never run to clear a pending marker.
      pendingUrlDateRef.current = dateKey === urlDateRef.current ? null : dateKey;
      setCurrentDate(newDate);
      setSearchParams((prev) => {
        const newParams = new URLSearchParams(prev);
        newParams.set("date", dateKey);
        return newParams;
      });
    },
    [setSearchParams]
  );
  const [viewType, setViewType] = useState<ViewType>("Day");
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [calendarConfig, setCalendarConfig] = useState<CalendarConfig>({
    viewType: "Day",
    startDate: getTodayDayPilotDate(),
    events: [],
  });
  const [anchorEl, setAnchorEl] = React.useState<null | HTMLElement>(null);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [clientsLoaded, setClientsLoaded] = useState<boolean>(false);
  // Preload all clients from client-profile2 when Add Delivery is triggered
  const preloadAllClients = useCallback(async () => {
    if (!clientsLoaded) {
      try {
        const allClients: ClientProfile[] = [];
        let lastDoc: unknown;

        do {
          const page = await clientService.getAllClients(CLIENT_PRELOAD_PAGE_SIZE, lastDoc);
          allClients.push(...page.clients);
          lastDoc = page.lastDoc;

          if (page.clients.length < CLIENT_PRELOAD_PAGE_SIZE) {
            break;
          }
        } while (lastDoc);

        setClients(allClients);
        setClientsLoaded(true);
      } catch (error) {
        console.error("Error preloading clients:", error);
      }
    }
  }, [clientsLoaded]);
  const [dailyLimits, setDailyLimits] = useState<DateLimit[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true); // Start as loading
  const [isInitialLoad, setIsInitialLoad] = useState<boolean>(true);
  const limits = useLimits();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fetchEventsRequestIdRef = useRef(0);
  const monthEventsCacheRef = useRef(
    new Map<string, { timestamp: number; events: DeliveryEvent[]; formattedEvents: CalendarEvent[] }>()
  );
  const monthEventsCacheVersionRef = useRef(0);
  const monthPrefetchInFlightRef = useRef(
    new Map<string, Promise<{ events: DeliveryEvent[]; formattedEvents: CalendarEvent[] }>>()
  );

  // Memoized client lookup map for O(1) performance instead of O(n) array.find
  const clientLookupMap = useMemo(() => {
    const map = new Map<string, ClientProfile>();
    clients.forEach((client) => {
      if (client.uid) {
        map.set(client.uid, client);
      }
    });
    return map;
  }, [clients]);

  // Memoized events with client names to prevent repeated calculations
  const eventsWithClientNames = useMemo(() => {
    return events.map((event) => {
      const client = clientLookupMap.get(event.clientId);
      if (client) {
        const fullName = `${client.firstName} ${client.lastName}`.trim();
        return {
          ...event,
          clientName: fullName,
          phone: client.phone,
          address: client.address,
          deliveryDetails: client.deliveryDetails,
          tags: client.tags,
          notes: client.notes,
        };
      }
      return event;
    });
  }, [events, clientLookupMap]);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      // Check if the click target is contained within the container ref.
      if (containerRef.current && containerRef.current.contains(event.target as Node)) {
        return; // Click is inside, so do nothing.
      }
      // Otherwise, close the popper.
      setAnchorEl(null);
    };

    document.addEventListener("mousedown", handleDocumentClick);
    return () => {
      document.removeEventListener("mousedown", handleDocumentClick);
    };
  }, [setAnchorEl]);

  const fetchDrivers = async () => {
    try {
      const driverService = DriverService.getInstance();
      const driverList = await driverService.getAllDrivers();
      setDrivers(driverList);
    } catch (error) {
      console.error("Error fetching drivers:", error);
    }
  };

  const clientCacheRef = useRef(new Map<string, ClientProfile>());
  const clientDeliverySummaryCacheRef = useRef(
    new Map<string, { missedStrikeCount: number; lastDeliveryDate: string }>()
  );

  const fetchClientsLazy = useCallback(async (clientIds: string[]) => {
    const uncachedIds = clientIds.filter((id) => !clientCacheRef.current.has(id));
    if (uncachedIds.length > 0) {
      try {
        const clientsData = await clientService.getClientsByIds(uncachedIds);
        clientsData.forEach((client) => {
          if (client.uid) {
            clientCacheRef.current.set(client.uid, client);
          }
        });
      } catch (error) {
        console.error("Error fetching clients:", error);
        return [];
      }
    }
    const requestedClients = clientIds.map((id) => clientCacheRef.current.get(id)).filter(Boolean);

    const uncachedSummaryIds = clientIds.filter(
      (id) => !clientDeliverySummaryCacheRef.current.has(id)
    );
    if (uncachedSummaryIds.length > 0) {
      try {
        const deliverySummaries = await clientService.getClientDeliverySummaries(uncachedSummaryIds);
        uncachedSummaryIds.forEach((id) => {
          clientDeliverySummaryCacheRef.current.set(
            id,
            deliverySummaries.get(id) ?? {
              missedStrikeCount: 0,
              lastDeliveryDate: "",
              firstDeliveryDate: "",
            }
          );
        });
      } catch (error) {
        console.error("Error fetching client delivery summaries:", error);
      }
    }

    const clientsWithSummaries = requestedClients.map((client) => {
      if (!client?.uid) {
        return client;
      }

      const summary = clientDeliverySummaryCacheRef.current.get(client.uid);
      return {
        ...client,
        missedStrikeCount: summary?.missedStrikeCount ?? 0,
      };
    });

    setClients((prev) => {
      const isClient = (c: unknown): c is ClientProfile =>
        !!c && typeof c === "object" && "uid" in c;
      const prevMap = new Map(prev.filter(isClient).map((c) => [c.uid, c]));
      clientsWithSummaries.filter(isClient).forEach((c) => prevMap.set(c.uid, c));
      return Array.from(prevMap.values());
    });
    return clientsWithSummaries;
  }, []);

  const fetchLimits = async () => {
    try {
      const deliveryService = DeliveryService.getInstance();
      const limitsData = await deliveryService.getDailyLimits();
      setDailyLimits(limitsData);
    } catch (error) {
      console.error("Error fetching daily limits:", error);
    }
  };

  const getMonthCacheKey = useCallback((targetDate: DayPilot.Date): string => {
    const { queryStart, queryEndExclusive } = getCalendarViewRange(targetDate, "Month");
    return `${queryStart.toISOString()}::${queryEndExclusive.toISOString()}`;
  }, []);

  const getCachedMonthPayload = useCallback(
    (targetDate: DayPilot.Date):
      | { events: DeliveryEvent[]; formattedEvents: CalendarEvent[] }
      | null => {
      const cacheKey = getMonthCacheKey(targetDate);
      const cached = monthEventsCacheRef.current.get(cacheKey);
      if (!cached) {
        return null;
      }

      if (Date.now() - cached.timestamp > MONTH_EVENTS_CACHE_TTL_MS) {
        monthEventsCacheRef.current.delete(cacheKey);
        return null;
      }

      return {
        events: cached.events,
        formattedEvents: cached.formattedEvents,
      };
    },
    [getMonthCacheKey]
  );

  const invalidateMonthEventsCache = useCallback(() => {
    monthEventsCacheVersionRef.current += 1;
    monthEventsCacheRef.current.clear();
    monthPrefetchInFlightRef.current.clear();
  }, []);

  const buildEventsPayload = useCallback(
    async (
      targetDate: DayPilot.Date,
      targetView: ViewType
    ): Promise<{ events: DeliveryEvent[]; formattedEvents: CalendarEvent[] }> => {
      const { queryStart, queryEndExclusive } = getCalendarViewRange(targetDate, targetView);

      const deliveryService = DeliveryService.getInstance();
      const fetchedEvents = await deliveryService.getEventsByDateRange(queryStart, queryEndExclusive);

      if (targetView === "Month") {
        const formattedEvents = fetchedEvents.map((event) => ({
          id: event.id,
          text: `Client: ${event.clientName || ""} (Driver: ${event.assignedDriverName})`,
          start: new DayPilot.Date(deliveryDate.toJSDate(event.deliveryDate)),
          end: new DayPilot.Date(deliveryDate.toJSDate(event.deliveryDate)),
          backColor: "var(--color-primary)",
        }));

        return {
          events: fetchedEvents,
          formattedEvents,
        };
      }

      const uniqueClientIds = [...new Set(fetchedEvents.map((event) => event.clientId))];
      const neededClients = await fetchClientsLazy(uniqueClientIds);

      const eventClientLookupMap = new Map();
      neededClients.forEach((client) => {
        if (client && client.uid) {
          eventClientLookupMap.set(client.uid, client);
        }
      });

      const updatedEvents = fetchedEvents.map((event) => {
        const client = eventClientLookupMap.get(event.clientId);
        if (client) {
          const fullName = `${client.firstName} ${client.lastName}`.trim();
          return {
            ...event,
            clientName: fullName,
          };
        }
        return event;
      });

      const formattedEvents = updatedEvents.map((event) => ({
        id: event.id,
        text: `Client: ${event.clientName} (Driver: ${event.assignedDriverName})`,
        start: new DayPilot.Date(deliveryDate.toJSDate(event.deliveryDate)),
        end: new DayPilot.Date(deliveryDate.toJSDate(event.deliveryDate)),
        backColor: "var(--color-primary)",
      }));

      return {
        events: updatedEvents,
        formattedEvents,
      };
    },
    [fetchClientsLazy]
  );

  const prefetchMonthData = useCallback(
    async (targetDate: DayPilot.Date): Promise<void> => {
      const cacheKey = getMonthCacheKey(targetDate);

      if (getCachedMonthPayload(targetDate)) {
        return;
      }

      if (monthPrefetchInFlightRef.current.has(cacheKey)) {
        try {
          await monthPrefetchInFlightRef.current.get(cacheKey);
        } catch {
          // Prefetch failures should not interrupt primary calendar flow.
        }
        return;
      }

      const cacheVersion = monthEventsCacheVersionRef.current;
      const prefetchPromise = buildEventsPayload(targetDate, "Month")
        .then((payload) => {
          if (cacheVersion === monthEventsCacheVersionRef.current) {
            monthEventsCacheRef.current.set(cacheKey, {
              timestamp: Date.now(),
              events: payload.events,
              formattedEvents: payload.formattedEvents,
            });
          }
          return payload;
        })
        .catch((error) => {
          console.error("Error prefetching month events:", error);
          throw error;
        })
        .finally(() => {
          if (monthPrefetchInFlightRef.current.get(cacheKey) === prefetchPromise) {
            monthPrefetchInFlightRef.current.delete(cacheKey);
          }
        });

      monthPrefetchInFlightRef.current.set(cacheKey, prefetchPromise);
      try {
        await prefetchPromise;
      } catch {
        // Prefetch failures should not interrupt primary calendar flow.
      }
    },
    [buildEventsPayload, getCachedMonthPayload, getMonthCacheKey]
  );

  const fetchEvents = useCallback(async () => {
    const requestId = ++fetchEventsRequestIdRef.current;

    try {
      let payload:
        | { events: DeliveryEvent[]; formattedEvents: CalendarEvent[] }
        | null = null;

      if (viewType === "Month") {
        payload = getCachedMonthPayload(currentDate);

        if (!payload) {
          const cacheVersion = monthEventsCacheVersionRef.current;
          payload = await buildEventsPayload(currentDate, viewType);
          const cacheKey = getMonthCacheKey(currentDate);
          if (
            requestId === fetchEventsRequestIdRef.current &&
            cacheVersion === monthEventsCacheVersionRef.current
          ) {
            monthEventsCacheRef.current.set(cacheKey, {
              timestamp: Date.now(),
              events: payload.events,
              formattedEvents: payload.formattedEvents,
            });
          }
        }
      } else {
        payload = await buildEventsPayload(currentDate, viewType);
      }

      if (requestId !== fetchEventsRequestIdRef.current || !payload) {
        return [];
      }

      const resolvedPayload = payload;

      setEvents(resolvedPayload.events);

      setCalendarConfig((prev) => ({
        ...prev,
        events: resolvedPayload.formattedEvents,
        startDate: currentDate,
        durationBarVisible: false,
      }));

      return resolvedPayload.events;
    } catch (error) {
      if (requestId !== fetchEventsRequestIdRef.current) {
        return [];
      }
      console.error("Error fetching events:", error);
      return [];
    }
  }, [buildEventsPayload, currentDate, getCachedMonthPayload, getMonthCacheKey, viewType]);

  const handleAddDelivery = async (newDelivery: NewDelivery) => {
    try {
      const selectedClient =
        clientLookupMap.get(newDelivery.clientId) ??
        clients.find((client) => client.uid === newDelivery.clientId);
      const clientName = selectedClient
        ? `${selectedClient.firstName} ${selectedClient.lastName}`.trim()
        : newDelivery.clientName || "";
      const deliveryService = DeliveryService.getInstance();
      const snapshotClient =
        selectedClient ?? (await clientService.getClientById(newDelivery.clientId));
      const householdSnapshot = snapshotClient ? buildHouseholdSnapshot(snapshotClient) : undefined;
      await deliveryService.scheduleClientDeliveries({
        ...newDelivery,
        clientName,
        householdSnapshot,
      });

      invalidateMonthEventsCache();
      await fetchEvents();
      setIsModalOpen(false);
      showSuccess(`Delivery schedule saved for ${clientName}`);
    } catch (error) {
      console.error("Error adding delivery:", error);
      const message =
        error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message || "")
          : "";
      showError(message || "Failed to add delivery. Please try again.");
      throw error;
    }
  };

  const handleNavigatePrev = useCallback(() => {
    const newDate = viewType === "Month" ? currentDate.addMonths(-1) : currentDate.addDays(-1);
    updateCurrentDate(newDate);
  }, [viewType, currentDate, updateCurrentDate]);

  const handleNavigateNext = useCallback(() => {
    const newDate = viewType === "Month" ? currentDate.addMonths(1) : currentDate.addDays(1);
    updateCurrentDate(newDate);
  }, [viewType, currentDate, updateCurrentDate]);

  const handleNavigateToday = useCallback(() => {
    updateCurrentDate(getTodayDayPilotDate());
  }, [updateCurrentDate]);

  // Clear events immediately when view type changes to prevent flickering
  useEffect(() => {
    setEvents([]);
  }, [viewType]);

  // Update calendar when view type or date changes
  useEffect(() => {
    fetchEvents();
  }, [fetchEvents, currentDate, viewType]); // Clients are now fetched lazily within fetchEvents

  useEffect(() => {
    if (isLoading) {
      return;
    }

    // Preload month data after initial day experience is ready.
    void prefetchMonthData(currentDate);
  }, [currentDate, isLoading, prefetchMonthData]);

  useEffect(() => {
    if (viewType !== "Month") {
      return;
    }

    // Keep adjacent months warm for < and > navigation.
    void prefetchMonthData(currentDate.addMonths(-1));
    void prefetchMonthData(currentDate.addMonths(1));
  }, [currentDate, prefetchMonthData, viewType]);

  useEffect(() => {
    const unsubscribe = deliveryEventEmitter.subscribe(() => {
      clientDeliverySummaryCacheRef.current.clear();
      invalidateMonthEventsCache();
      void fetchEvents();
    });

    return unsubscribe;
  }, [fetchEvents, invalidateMonthEventsCache]);

  // Handle URL parameter changes (e.g., browser back/forward, direct URL access).
  // Runs only when the URL changes, not when currentDate changes: updateCurrentDate
  // sets currentDate immediately but the router applies the URL update in a
  // transition, so reacting to currentDate here would briefly see the old URL and
  // snap the date back, triggering extra out-of-order fetches. For the same reason,
  // while one of our own URL writes is pending, an older date from an earlier write
  // (e.g. rapid prev/next clicks) is ignored rather than applied.
  useEffect(() => {
    const dateParam = searchParams.get("date");
    const pendingDate = pendingUrlDateRef.current;
    urlDateRef.current = dateParam;

    if (!dateParam) {
      // e.g. Back to /calendar, or the sidebar link: show today.
      pendingUrlDateRef.current = null;
      const today = getTodayDayPilotDate();
      setCurrentDate((prev) =>
        prev.toString("yyyy-MM-dd") === today.toString("yyyy-MM-dd") ? prev : today
      );
      return;
    }

    if (pendingDate !== null) {
      if (dateParam !== pendingDate) {
        return;
      }
      pendingUrlDateRef.current = null;
    }

    let urlDate: DayPilot.Date;
    try {
      urlDate = new DayPilot.Date(dateParam);
    } catch {
      // If date param is invalid, don't update
      return;
    }
    setCurrentDate((prev) =>
      prev.toString("yyyy-MM-dd") === urlDate.toString("yyyy-MM-dd") ? prev : urlDate
    );
  }, [searchParams]);

  // Initial data fetch - combined for better performance
  useEffect(() => {
    const fetchAllData = async () => {
      try {
        setIsLoading(true);
        // Fetch all data in parallel for better performance
        await Promise.all([
          fetchLimits(),
          fetchDrivers(),
          // Removed fetchClients() - we now fetch clients lazily when events are loaded
        ]);
      } catch (error) {
        console.error("❌ [CALENDAR] Error fetching initial data:", error);
      } finally {
        setIsLoading(false);
        setIsInitialLoad(false);
      }
    };

    fetchAllData();
  }, []);

  // Calculate if current month has 6+ rows
  const getMonthRowCount = () => {
    const startOfMonth = currentDate.firstDayOfMonth();
    const endOfMonth = currentDate.lastDayOfMonth();
    const startOfWeek = startOfMonth.firstDayOfWeek();
    const endOfWeek = endOfMonth.firstDayOfWeek().addDays(6); // Get last day of week containing end of month
    const totalDays =
      Math.ceil((endOfMonth.getTime() - startOfWeek.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    return Math.ceil(totalDays / 7);
  };

  const monthHasSixOrMoreRows = viewType === "Month" && getMonthRowCount() >= 6;

  const renderCalendarView = () => {
    if (isLoading) {
      return <CalendarSkeleton viewType={viewType} />;
    }

    if (viewType === "Day") {
      // Calculate the daily limit for the current day
      const currentDayOfWeek = currentDate.dayOfWeek(); // 0 = Sunday, 1 = Monday, etc.
      const dailyLimit = limits[currentDayOfWeek];

      return (
        <DayView
          events={eventsWithClientNames}
          clients={clients}
          onEventModified={fetchEvents}
          dailyLimit={dailyLimit}
          weeklyLimits={limits}
          dailyLimits={dailyLimits}
        />
      );
    }

    if (viewType === "Month") {
      return (
        <MonthView
          calendarConfig={calendarConfig}
          dailyLimits={dailyLimits}
          limits={DAYS.reduce(
            (acc, day, index) => {
              acc[day.charAt(0).toUpperCase() + day.slice(1)] = limits[index];
              return acc;
            },
            {} as Record<string, number>
          )}
          onTimeRangeSelected={(args: any) => {
            // DayPilotMonth passes a DayPilot.Date as args.start
            updateCurrentDate(args.start);
            setViewType("Day");
          }}
        />
      );
    }

    return null;
  };

  return (
    <RecurringDeliveryProvider>
      <Box sx={{ display: "flex", height: "100vh", width: "100vw" }}>
        {drawerOpen && (
          <Drawer
            sx={{
              width: drawerWidth,
              flexShrink: 0,
              "& .MuiDrawer-paper": {
                width: drawerWidth,
                boxSizing: "border-box",
              },
            }}
            variant="persistent"
            anchor="left"
            open={drawerOpen}
          >
            <Toolbar>
              <IconButton onClick={() => setDrawerOpen(false)}>
                <MenuRoundedIcon />
              </IconButton>
              {/* Add drawer content here if needed */}
              <Box
                sx={{
                  width: "100%",
                  mt: 2,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                }}
              >
                <a
                  href="https://docs.google.com/document/d/1qA8MNYnMxeXeDq9cvLfTzQKuDl1PcsgOUSmWMVi0uPg/edit?tab=t.0#heading=h.sm8g6losixn5"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: "none", width: "100%" }}
                >
                  <Box
                    sx={{
                      width: "90%",
                      bgcolor: "var(--color-primary)",
                      color: "var(--color-white)",
                      borderRadius: 2,
                      p: 1.5,
                      textAlign: "center",
                      fontWeight: 600,
                      fontSize: "1rem",
                      boxShadow: 1,
                      cursor: "pointer",
                      mt: 1,
                      "&:hover": { bgcolor: "#1a5c4a" },
                    }}
                  >
                    Documentation
                  </Box>
                </a>
              </Box>
            </Toolbar>
          </Drawer>
        )}
        <Box
          sx={{
            flexGrow: 1,
            transition: "margin 0.3s",
            marginLeft: drawerOpen ? `${drawerWidth}px` : 0,
            display: "flex",
            flexDirection: "column",
            height: "100vh",
            overflow: "hidden",
            alignItems: "center",
          }}
        >
          {isLoading ? (
            <CalendarHeaderSkeleton />
          ) : (
            <AppBar position="static" color="default" elevation={1}></AppBar>
          )}
          <Box
            component="main"
            sx={{
              flexGrow: 1,
              overflow: "hidden",
              width: "95vw",
              maxWidth: "95vw",
              marginLeft: drawerOpen ? `${drawerWidth}px` : "2.5vw",
              marginRight: drawerOpen ? "0" : "2.5vw",
              boxSizing: "border-box",
            }}
          >
            {!isLoading && (
              <CalendarHeader
                viewType={viewType}
                currentDate={currentDate}
                setCurrentDate={updateCurrentDate}
                onViewTypeChange={setViewType}
                onPrefetchMonthView={() => {
                  if (viewType === "Day") {
                    void prefetchMonthData(currentDate);
                  }
                }}
                onNavigatePrev={handleNavigatePrev}
                onPrefetchPrevMonth={() => {
                  if (viewType === "Month") {
                    void prefetchMonthData(currentDate.addMonths(-1));
                  }
                }}
                onNavigateToday={handleNavigateToday}
                onNavigateNext={handleNavigateNext}
                onPrefetchNextMonth={() => {
                  if (viewType === "Month") {
                    void prefetchMonthData(currentDate.addMonths(1));
                  }
                }}
                onAddDelivery={() => {
                  setIsModalOpen(true);
                  preloadAllClients();
                }}
                onEditLimits={
                  viewType === "Month"
                    ? (event) => setAnchorEl(anchorEl ? null : event.currentTarget)
                    : undefined
                }
              />
            )}
            <StyledCalendarContainer
              data-view={viewType}
              sx={{
                paddingBottom: viewType === "Month" ? 8 : 1,
                transform: monthHasSixOrMoreRows ? "scale(0.95)" : "scale(1)",
                transformOrigin: "top center",
              }}
            >
              <CalendarContent>{renderCalendarView()}</CalendarContent>
            </StyledCalendarContainer>
            {!isLoading && (
              <>
                <span ref={containerRef} style={{ zIndex: 1100, position: "relative" }}>
                  <CalendarPopper
                    anchorEl={anchorEl}
                    viewType={viewType}
                    calendarConfig={calendarConfig}
                    dailyLimits={dailyLimits}
                    setDailyLimits={setDailyLimits}
                  />
                </span>
                <AddDeliveryDialog
                  open={isModalOpen}
                  onClose={() => setIsModalOpen(false)}
                  onAddDelivery={handleAddDelivery}
                  clients={clients}
                  limits={limits}
                  dailyLimits={dailyLimits}
                  clientsLoaded={clientsLoaded}
                  startDate={currentDate}
                />
              </>
            )}
          </Box>
        </Box>
      </Box>
    </RecurringDeliveryProvider>
  );
});

// Add display name for debugging
CalendarPage.displayName = "CalendarPage";

export default CalendarPage;
