// Centralized route configuration for Food for All DC
import React from "react";
import Login from "./pages/Login/Login";
import ForgotPasswordPage from "./pages/Login/forgot-password";
import AuthActionPage from "./pages/Login/auth-action";
import CalendarPage from "./pages/Calendar/CalendarPage";
import Spreadsheet from "./components/Spreadsheet/Spreadsheet";
import UsersSpreadsheet from "./components/UsersSpreadsheet/UsersSpreadsheet";
import Profile from "./pages/Profile/Profile";
import BasePage from "./pages/Base/Base";
import DeliverySpreadsheet from "./pages/Delivery/DeliverySpreadsheet";
import SummaryReport from "./pages/Reports/SummaryReport";
import ClientReport from "./pages/Reports/ClientReport";
import ReferralAgenciesReport from "./pages/Reports/ReferralAgenciesReport";
import ProtectedRoute from "./auth/ProtectedRoute";
import ClientQueryTool from "./pages/ClientQueryTool/ClientQueryTool";
import TefapFormsPage from "./pages/TefapForms/TefapFormsPage";
import DownloadTefapFormsPage from "./pages/TefapForms/DownloadTefapFormsPage";
import { UserType } from "./types";

export interface RouteMeta {
  title?: string;
  description?: string;
  icon?: string;
}

export interface AppRoute {
  path?: string;
  element?: React.ReactNode;
  public?: boolean;
  meta?: RouteMeta;
  children?: AppRoute[];
}

const dashboardRoles = [UserType.Admin, UserType.Manager, UserType.ClientIntake];

export const routesConfig: AppRoute[] = [
  {
    path: "/",
    element: <Login />,
    public: true,
    meta: { title: "Login", description: "User login page", icon: "login" },
  },
  {
    path: "/forgot-password",
    element: <ForgotPasswordPage />,
    public: true,
    meta: { title: "Forgot Password", description: "Password recovery page", icon: "lock" },
  },
  {
    path: "/auth/action",
    element: <AuthActionPage />,
    public: true,
    meta: {
      title: "Reset Password",
      description: "Handles password reset and email verification links",
      icon: "lock_reset",
    },
  },
  {
    path: "/*",
    element: (
      <ProtectedRoute allowedRoles={dashboardRoles}>
        <BasePage />
      </ProtectedRoute>
    ),
    meta: { title: "Dashboard", description: "Main app dashboard", icon: "dashboard" },
    children: [
      // The layout route above already requires one of `dashboardRoles`, so these
      // need no further gate. Routes below narrow it further.
      {
        path: "tefap/download",
        element: <DownloadTefapFormsPage />,
        meta: { title: "Download TEFAP Forms", icon: "download" },
      },
      {
        path: "clients",
        element: <Spreadsheet />,
        meta: { title: "Clients", description: "Client management spreadsheet", icon: "group" },
      },
      {
        path: "calendar",
        element: <CalendarPage />,
        meta: {
          title: "Calendar",
          description: "Delivery and event calendar",
          icon: "calendar_today",
        },
      },
      {
        path: "profile/:clientId?",
        element: <Profile />,
        meta: { title: "Profile", description: "Client profile page", icon: "person" },
      },
      {
        path: "routes",
        element: <DeliverySpreadsheet />,
        meta: { title: "Routes", description: "Route management", icon: "local_shipping" },
      },
      {
        path: "reports/summary",
        element: <SummaryReport />,
        meta: { title: "Summary Report", icon: "assessment" },
      },
      {
        path: "reports/clients",
        element: <ClientReport />,
        meta: { title: "Snapshot Client Report", icon: "group" },
      },
      {
        path: "reports/referral-agencies",
        element: <ReferralAgenciesReport />,
        meta: { title: "Referral Agencies Report", icon: "business" },
      },
      {
        element: <ProtectedRoute allowedRoles={[UserType.Admin, UserType.Manager]} />,
        children: [
          {
            path: "users",
            element: <UsersSpreadsheet />,
            meta: {
              title: "Users",
              description: "User management spreadsheet",
              icon: "admin_panel_settings",
            },
          },
        ],
      },
      {
        element: <ProtectedRoute allowedRoles={[UserType.Admin]} />,
        children: [
          {
            path: "clients/query",
            element: <ClientQueryTool />,
            meta: {
              title: "Ad-Hoc Query Tool",
              description: "Read-only ad-hoc client query tool",
              icon: "travel_explore",
            },
          },
          {
            path: "tefap/archive",
            element: <DownloadTefapFormsPage archiveAdmin />,
            meta: { title: "TEFAP Archive Settings", icon: "settings" },
          },
          {
            path: "tefap",
            element: <TefapFormsPage />,
            meta: {
              title: "TEFAP Forms",
              description: "TEFAP template upload and field mapping",
              icon: "description",
            },
          },
        ],
      },
    ],
  },
];
