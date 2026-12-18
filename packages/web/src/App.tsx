import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './theme/ThemeProvider';
import { AuthGate, AuthProvider } from './components/AuthGate';
import { PulseGridProvider } from './context/PulseGridContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './pages/LandingPage';
import { DocsPage } from './pages/DocsPage';
import { ConsoleLayout } from './pages/ConsoleLayout';
import { OverviewPage } from './pages/OverviewPage';
import { InfraPage } from './pages/InfraPage';
import { TracesPage } from './pages/TracesPage';
import { LogsPage } from './pages/LogsPage';
import { UptimePage } from './pages/UptimePage';
import { SloPage } from './pages/SloPage';
import { AlertsPage } from './pages/AlertsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import DashboardsPage from './pages/DashboardsPage';
import AiCopilotPage from './pages/AiCopilotPage';
import LoginPage from './pages/LoginPage';
import SettingsPage from './pages/SettingsPage';

const RouteGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  return <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>;
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/docs/*" element={<DocsPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/console"
              element={
                <AuthGate>
                  <PulseGridProvider>
                    <ConsoleLayout />
                  </PulseGridProvider>
                </AuthGate>
              }
            >
                <Route
                  index
                  element={
                    <RouteGuard>
                      <OverviewPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="overview"
                  element={
                    <RouteGuard>
                      <OverviewPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="dashboards"
                  element={
                    <RouteGuard>
                      <DashboardsPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="dashboards/:id"
                  element={
                    <RouteGuard>
                      <DashboardsPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="ai"
                  element={
                    <RouteGuard>
                      <AiCopilotPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="infra"
                  element={
                    <RouteGuard>
                      <InfraPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="traces"
                  element={
                    <RouteGuard>
                      <TracesPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="logs"
                  element={
                    <RouteGuard>
                      <LogsPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="uptime"
                  element={
                    <RouteGuard>
                      <UptimePage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="slo"
                  element={
                    <RouteGuard>
                      <SloPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="alerts"
                  element={
                    <RouteGuard>
                      <AlertsPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="integrations"
                  element={
                    <RouteGuard>
                      <IntegrationsPage />
                    </RouteGuard>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <RouteGuard>
                      <SettingsPage />
                    </RouteGuard>
                  }
                />
                {/* Backward-compatible redirects: these pages now live under Settings. */}
                <Route path="modules" element={<Navigate to="/console/settings?tab=features" replace />} />
                <Route path="mcp" element={<Navigate to="/console/settings?tab=mcp" replace />} />
                <Route path="users" element={<Navigate to="/console/settings?tab=access" replace />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
};

export default App;
