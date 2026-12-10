import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PulseGridProvider } from './context/PulseGridContext';
import { LandingPage } from './pages/LandingPage';
import { DocsPage } from './pages/DocsPage';
import { ConsoleLayout } from './pages/ConsoleLayout';
import { OverviewPage } from './pages/OverviewPage';
import { ModulesPage } from './pages/ModulesPage';
import { InfraPage } from './pages/InfraPage';
import { TracesPage } from './pages/TracesPage';
import { LogsPage } from './pages/LogsPage';
import { UptimePage } from './pages/UptimePage';
import { SloPage } from './pages/SloPage';
import { AlertsPage } from './pages/AlertsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { McpStudioPage } from './pages/McpStudioPage';

export const App: React.FC = () => {
  return (
    <PulseGridProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/console" element={<ConsoleLayout />}>
            <Route index element={<OverviewPage />} />
            <Route path="modules" element={<ModulesPage />} />
            <Route path="infra" element={<InfraPage />} />
            <Route path="traces" element={<TracesPage />} />
            <Route path="logs" element={<LogsPage />} />
            <Route path="uptime" element={<UptimePage />} />
            <Route path="slo" element={<SloPage />} />
            <Route path="alerts" element={<AlertsPage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="mcp" element={<McpStudioPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </PulseGridProvider>
  );
};

export default App;
