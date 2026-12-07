import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AdminLayout } from "@/components/AdminLayout";
import { ConfirmProvider } from "@/components/ui/confirm";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { can, type Permission } from "@/lib/roles";
import AccountPage from "@/pages/AccountPage";
import NotificationsPage from "@/pages/NotificationsPage";
import MorePage from "@/pages/MorePage";
import ContractPage from "@/pages/ContractPage";
import ContractsPage from "@/pages/ContractsPage";
import DemoEntryPage from "@/pages/DemoEntryPage";
import LoginPage from "@/pages/LoginPage";
import NotFound from "@/pages/NotFound";
import ListingPage from "@/pages/ListingPage";
import NewReservationPage from "@/pages/NewReservationPage";
import ImportReservationsPage from "@/pages/ImportReservationsPage";
import InboundEmailsPage from "@/pages/InboundEmailsPage";
import WhatsappInboxPage from "@/pages/WhatsappInboxPage";
import RemindersPage from "@/pages/RemindersPage";
import ExtrasTodoPage from "@/pages/ExtrasTodoPage";
import DeletedReservationsPage from "@/pages/DeletedReservationsPage";
import RevenuePage from "@/pages/RevenuePage";
import StatsPage from "@/pages/StatsPage";
import ParkingPage from "@/pages/ParkingPage";
import DashboardPage from "@/pages/DashboardPage";
import PlanningPage from "@/pages/PlanningPage";
import ForecastPage from "@/pages/ForecastPage";
import ShuttleWavesPage from "@/pages/ShuttleWavesPage";
import { QuickCardProvider } from "@/components/reservations/ReservationQuickCard";
import PricingPage from "@/pages/PricingPage";
import ReservationPage from "@/pages/ReservationPage";
import ReservationsPage from "@/pages/ReservationsPage";
import TeamPage from "@/pages/TeamPage";
import { PlatformLayout } from "@/components/platform/PlatformLayout";
import AcceptInvitationPage from "@/pages/AcceptInvitationPage";
import SignupPage from "@/pages/SignupPage";
import VerifyEmailPage from "@/pages/VerifyEmailPage";
import { lazy, Suspense } from "react";

// The platform space is only loaded by the platform owner; the capacity estimator (maps, geometry) on demand.
// 17/11/2026: pdf-lib and pdf.js load with this page only.
const FlyerPage = lazy(() => import("@/pages/FlyerPage"));
const SitePage = lazy(() => import("@/pages/SitePage"));
const SubscriptionPage = lazy(() => import("@/pages/SubscriptionPage"));
const OperatorsPage = lazy(() => import("@/pages/platform/OperatorsPage"));
const PlatformOverviewPage = lazy(() => import("@/pages/platform/PlatformOverviewPage"));
const PlatformMorePage = lazy(() => import("@/pages/platform/PlatformMorePage"));
const PlatformOperatorPage = lazy(() => import("@/pages/platform/PlatformOperatorPage"));
const PlatformListingsPage = lazy(
  () => import("@/pages/platform/ListingsPage"),
);
const PlatformReservationsPage = lazy(
  () => import("@/pages/platform/PlatformReservationsPage"),
);
const PlatformPaymentsPage = lazy(
  () => import("@/pages/platform/PaymentsPage"),
);
const PlatformNotificationsPage = lazy(
  () => import("@/pages/platform/NotificationsPage"),
);
const PlatformProspectingPage = lazy(
  () => import("@/pages/platform/ProspectingPage"),
);
const PlatformSeoPage = lazy(() => import("@/pages/platform/SeoPage"));
const PlatformArticlesPage = lazy(() => import("@/pages/platform/ArticlesPage"));
const PlatformInvitationsPage = lazy(() => import("@/pages/platform/InvitationsPage"));
const PlatformContactMessagesPage = lazy(() => import("@/pages/platform/ContactMessagesPage"));
const PlatformAppsPage = lazy(() => import("@/pages/platform/AppsPage"));
const PlatformWelcomeEmailsPage = lazy(() => import("@/pages/platform/WelcomeEmailsPage"));
const CapacityStudiesPage = lazy(
  () => import("@/pages/capacity/CapacityStudiesPage"),
);
const CapacityStudyPage = lazy(
  () => import("@/pages/capacity/CapacityStudyPage"),
);
const ParkingPlanPage = lazy(() => import("@/pages/parking/ParkingPlanPage"));
// The parking's PDF drawn by pdf.js: loaded with the editor only (30/10/2026).
const ContractFieldsPage = lazy(() => import("@/pages/ContractFieldsPage"));
const OccupationPage = lazy(() => import("@/pages/parking/OccupationPage"));
const SpotPlanningPage = lazy(() => import("@/pages/parking/SpotPlanningPage"));

const lazyPage = (page: React.ReactNode) => (
  <Suspense fallback={null}>{page}</Suspense>
);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-lime-deep border-t-transparent" />
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/** The "Plateforme" space: only for the platform owner (PLATFORM_ADMIN_EMAILS on the API). */
function RequirePlatformAdmin({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user?.isPlatformAdmin ? <>{children}</> : <Navigate to="/" replace />;
}

/** 24/11/2026: the Plazo Pro billing pages, gone when the platform hides the billing from the operator. */
function RequireBillingShown({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return user?.proBillingHidden ? <Navigate to="/" replace /> : <>{children}</>;
}

function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  return can(user?.role, permission) ? (
    <>{children}</>
  ) : (
    <Navigate to="/" replace />
  );
}

/** "Parking" opens on the plan for managers, on the occupation for the rest of the staff. */
function ParkingIndex() {
  const { user } = useAuth();
  return (
    <Navigate
      to={
        can(user?.role, "parking:manage")
          ? "/parking/plan"
          : "/parking/occupation"
      }
      replace
    />
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Sonner position="top-center" theme="dark" />
        <BrowserRouter
          basename={import.meta.env.BASE_URL.replace(/\/$/, "")}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/demo" element={<DemoEntryPage />} />
            <Route path="/demo/:token" element={<DemoEntryPage />} />
            <Route path="/inscription" element={<SignupPage />} />
            <Route path="/invitation" element={<AcceptInvitationPage />} />
            <Route path="/verifier-email" element={<VerifyEmailPage />} />
            <Route
              element={
                <ProtectedRoute>
                  <ConfirmProvider>
                    <QuickCardProvider>
                      <AdminLayout />
                    </QuickCardProvider>
                  </ConfirmProvider>
                </ProtectedRoute>
              }
            >
              <Route path="/" element={<DashboardPage />} />
              <Route path="/planning" element={<PlanningPage />} />
              <Route path="/planning/previsionnel" element={<ForecastPage />} />
              <Route path="/navettes" element={<ShuttleWavesPage />} />
              <Route path="/reservations" element={<ReservationsPage />} />
              <Route
                path="/reservations/nouvelle"
                element={
                  <RequirePermission permission="reservations:manage">
                    <NewReservationPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reservations/a-verifier"
                element={
                  <RequirePermission permission="reservations:manage">
                    <InboundEmailsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reservations/whatsapp"
                element={
                  <RequirePermission permission="reservations:status">
                    <WhatsappInboxPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reservations/importer"
                element={
                  <RequirePermission permission="parking:manage">
                    <ImportReservationsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/reservations/supprimees"
                element={
                  <RequirePermission permission="parking:manage">
                    <DeletedReservationsPage />
                  </RequirePermission>
                }
              />
              <Route path="/reservations/services" element={<ExtrasTodoPage />} />
              <Route
                path="/reservations/sms-veille"
                element={<RemindersPage />}
              />
              <Route path="/reservations/:id" element={<ReservationPage />} />
              <Route path="/parking" element={<ParkingIndex />} />
              <Route
                path="/parking/occupation"
                element={lazyPage(<OccupationPage />)}
              />
              <Route
                path="/parking/planning"
                element={lazyPage(<SpotPlanningPage />)}
              />
              <Route
                path="/parking/plan"
                element={
                  <RequirePermission permission="parking:manage">
                    {lazyPage(<ParkingPlanPage />)}
                  </RequirePermission>
                }
              />
              <Route
                path="/parking/plan/:step"
                element={
                  <RequirePermission permission="parking:manage">
                    {lazyPage(<ParkingPlanPage />)}
                  </RequirePermission>
                }
              />
              <Route
                path="/parking/reglages"
                element={
                  <RequirePermission permission="parking:manage">
                    <ParkingPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/parking/contrat/:templateId/champs"
                element={
                  <RequirePermission permission="parking:manage">
                    {lazyPage(<ContractFieldsPage />)}
                  </RequirePermission>
                }
              />
              <Route
                path="/chiffre-affaires"
                element={
                  <RequirePermission permission="revenue:view">
                    <RevenuePage />
                  </RequirePermission>
                }
              />
              <Route
                path="/statistiques"
                element={
                  <RequirePermission permission="revenue:view">
                    <StatsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/equipe"
                element={
                  <RequirePermission permission="team:manage">
                    <TeamPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/plazo"
                element={<Navigate to="/plazo/fiche" replace />}
              />
              <Route
                path="/plazo/fiche"
                element={
                  <RequirePermission permission="parking:manage">
                    <ListingPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/plazo/site"
                element={
                  <RequirePermission permission="parking:manage">
                    {lazyPage(<SitePage />)}
                  </RequirePermission>
                }
              />
              <Route
                path="/plazo/flyer"
                element={
                  <RequirePermission permission="parking:manage">
                    {lazyPage(<FlyerPage />)}
                  </RequirePermission>
                }
              />
              <Route
                path="/plazo/tarifs"
                element={
                  <RequirePermission permission="parking:manage">
                    <PricingPage />
                  </RequirePermission>
                }
              />
              <Route path="/mon-compte" element={<AccountPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/plus" element={<MorePage />} />
              <Route
                path="/contrats"
                element={
                  <RequirePermission permission="parking:manage">
                    <ContractsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/mon-contrat"
                element={
                  <RequirePermission permission="parking:manage">
                    <ContractPage />
                  </RequirePermission>
                }
              />
              <Route
                path="/abonnement"
                element={
                  <RequirePermission permission="parking:manage">
                    <RequireBillingShown>{lazyPage(<SubscriptionPage />)}</RequireBillingShown>
                  </RequirePermission>
                }
              />
            </Route>
            <Route
              element={
                <ProtectedRoute>
                  <RequirePlatformAdmin>
                    <PlatformLayout />
                  </RequirePlatformAdmin>
                </ProtectedRoute>
              }
            >
              <Route
                path="/plateforme"
                element={lazyPage(<PlatformOverviewPage />)}
              />
              <Route
                path="/plateforme/plus"
                element={lazyPage(<PlatformMorePage />)}
              />
              <Route
                path="/plateforme/loueurs"
                element={lazyPage(<OperatorsPage />)}
              />
              <Route
                path="/plateforme/loueurs/:id"
                element={lazyPage(<PlatformOperatorPage />)}
              />
              <Route
                path="/plateforme/annonces"
                element={lazyPage(<PlatformListingsPage />)}
              />
              <Route
                path="/plateforme/reservations"
                element={lazyPage(<PlatformReservationsPage />)}
              />
              <Route
                path="/plateforme/paiements"
                element={lazyPage(<PlatformPaymentsPage />)}
              />
              <Route
                path="/plateforme/notifications"
                element={lazyPage(<PlatformNotificationsPage />)}
              />
              <Route
                path="/plateforme/prospection"
                element={lazyPage(<PlatformProspectingPage />)}
              />
              <Route
                path="/plateforme/invitations"
                element={lazyPage(<PlatformInvitationsPage />)}
              />
              <Route
                path="/plateforme/messages-site"
                element={lazyPage(<PlatformContactMessagesPage />)}
              />
              <Route
                path="/plateforme/referencement"
                element={lazyPage(<PlatformSeoPage />)}
              />
              <Route
                path="/plateforme/articles"
                element={lazyPage(<PlatformArticlesPage />)}
              />
              <Route
                path="/plateforme/applications"
                element={lazyPage(<PlatformAppsPage />)}
              />
              <Route
                path="/plateforme/mails-accueil"
                element={lazyPage(<PlatformWelcomeEmailsPage />)}
              />
              <Route
                path="/plateforme/capacite"
                element={lazyPage(<CapacityStudiesPage />)}
              />
              <Route
                path="/plateforme/capacite/:id"
                element={<Navigate to="terrain" replace />}
              />
              <Route
                path="/plateforme/capacite/:id/:step"
                element={lazyPage(<CapacityStudyPage />)}
              />
            </Route>
            {/* The capacity estimator's former address. */}
            <Route
              path="/outil/*"
              element={<Navigate to="/plateforme/capacite" replace />}
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
