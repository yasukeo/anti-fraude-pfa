import { StrictMode, Suspense, lazy, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import Layout from "./components/Layout";
import { Empty, Loading } from "./components/ui";
import "./index.css";
import Login from "./pages/Login";
// Pages chargées à la demande (découpage du bundle : graphes et graphiques ne sont
// téléchargés que lorsqu'une page qui les utilise est ouverte).
const Account = lazy(() => import("./pages/Account"));
const AlertDetail = lazy(() => import("./pages/AlertDetail"));
const Alerts = lazy(() => import("./pages/Alerts"));
const Assistant = lazy(() => import("./pages/Assistant"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const GraphExplorer = lazy(() => import("./pages/GraphExplorer"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Patterns = lazy(() => import("./pages/Patterns").then((m) => ({ default: m.Patterns })));
const PatternDetail = lazy(() => import("./pages/Patterns").then((m) => ({ default: m.PatternDetail })));
const Simulator = lazy(() => import("./pages/Simulator"));
const Temporal = lazy(() => import("./pages/Temporal"));
const TransactionDetail = lazy(() => import("./pages/TransactionDetail"));
const Transactions = lazy(() => import("./pages/Transactions"));
const Audit = lazy(() => import("./pages/admin/Audit"));
const Imports = lazy(() => import("./pages/admin/Imports"));
const Models = lazy(() => import("./pages/admin/Models"));
const Runs = lazy(() => import("./pages/admin/Runs"));
const Settings = lazy(() => import("./pages/admin/Settings"));
const Users = lazy(() => import("./pages/admin/Users"));

/** Protège une route : connexion requise, puis permission du rôle. */
function Guard({ perm, children }: { perm?: string; children: ReactNode }) {
  const { user, ready, can } = useAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  if (perm && !can(perm))
    return <Empty title="Accès non autorisé" hint="Votre profil ne permet pas d'ouvrir cette page. Contactez un administrateur si vous pensez qu'il s'agit d'une erreur." />;
  return <Suspense fallback={<Loading />}>{children}</Suspense>;
}

function App() {
  const { ready } = useAuth();
  if (!ready) return <Loading label="Ouverture de la session…" />;
  return (
    <Routes>
      <Route path="/connexion" element={<Login />} />
      <Route
        element={
          <Guard>
            <Layout />
          </Guard>
        }
      >
        <Route index element={<Guard perm="dashboard:read"><Dashboard /></Guard>} />
        <Route path="alertes" element={<Guard perm="alerts:read"><Alerts /></Guard>} />
        <Route path="alertes/:ref" element={<Guard perm="alerts:read"><AlertDetail /></Guard>} />
        <Route path="transactions" element={<Guard perm="transactions:read"><Transactions /></Guard>} />
        <Route path="transactions/:ref" element={<Guard perm="transactions:read"><TransactionDetail /></Guard>} />
        <Route path="comptes/:id" element={<Guard perm="transactions:read"><Account /></Guard>} />
        <Route path="graphe" element={<Guard perm="graph:read"><GraphExplorer /></Guard>} />
        <Route path="temporel" element={<Guard perm="temporal:read"><Temporal /></Guard>} />
        <Route path="motifs" element={<Guard perm="graph:read"><Patterns /></Guard>} />
        <Route path="motifs/:id" element={<Guard perm="graph:read"><PatternDetail /></Guard>} />
        <Route path="assistant" element={<Guard perm="assistant:use"><Assistant /></Guard>} />
        <Route path="simulateur" element={<Guard perm="detection:run"><Simulator /></Guard>} />
        <Route path="notifications" element={<Guard perm="notifications:read"><Notifications /></Guard>} />
        <Route path="admin/imports" element={<Guard perm="data:import"><Imports /></Guard>} />
        <Route path="admin/analyses" element={<Guard perm="analysis:run"><Runs /></Guard>} />
        <Route path="admin/modeles" element={<Guard perm="models:manage"><Models /></Guard>} />
        <Route path="admin/utilisateurs" element={<Guard perm="users:manage"><Users /></Guard>} />
        <Route path="admin/parametres" element={<Guard perm="settings:manage"><Settings /></Guard>} />
        <Route path="admin/audit" element={<Guard perm="audit:read"><Audit /></Guard>} />
        <Route path="*" element={<Empty title="Page introuvable" hint="Utilisez le menu pour naviguer." />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Les animations respectent le réglage « réduire les animations » du système. */}
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>,
);
