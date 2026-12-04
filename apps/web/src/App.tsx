import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { TicketsPage } from "./pages/TicketsPage";
import { TicketPage } from "./pages/TicketPage";
import { ActivityPage } from "./pages/ActivityPage";
import { WorkloadPage } from "./pages/WorkloadPage";
import { ProfilePage } from "./pages/ProfilePage";

export function App() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="splash">Loading…</div>;

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* keep the query string so ?reset=<token> survives the redirect */}
        <Route path="*" element={<Navigate to={{ pathname: "/login", search: location.search }} replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<TicketsPage />} />
        <Route path="t/:key" element={<TicketPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="workload" element={<WorkloadPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
