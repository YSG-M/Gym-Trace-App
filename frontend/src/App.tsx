import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { AppShell } from './components/AppShell';
import { CardioDetailPage } from './pages/CardioDetailPage';
import { CardioPage } from './pages/CardioPage';
import { CollectionsPage } from './pages/CollectionsPage';
import { DataPage } from './pages/DataPage';
import { RequireAuth } from './components/RequireAuth';
import { EquipmentPage } from './pages/EquipmentPage';
import { ExerciseDetailPage, ExercisesPage } from './pages/ExercisesPage';
import { ExerciseFormPage } from './pages/ExerciseFormPage';
import { ReferencePage } from './pages/ReferencePage';
import { HistoryDetailPage } from './pages/HistoryDetailPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { PlanPage } from './pages/PlanPage';
import { SettingsPage } from './pages/SettingsPage';
import { WorkoutPage } from './pages/WorkoutPage';

// Charts (Recharts) are a separate chunk: training pages never load or depend on them.
const ProgressPage = lazy(() => import('./pages/ProgressPage').then((m) => ({ default: m.ProgressPage })));

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        {/* The workout screen hides the main navigation and has its own fixed bottom bar. */}
        <Route path="workout/:id" element={<WorkoutPage />} />
        <Route path="cardio/:id" element={<CardioPage />} />
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="plan" element={<PlanPage />} />
          <Route path="plan/equipment" element={<EquipmentPage />} />
          <Route path="plan/:planId" element={<PlanPage />} />
          <Route path="exercises" element={<ExercisesPage />} />
          <Route path="exercises/new" element={<ExerciseFormPage />} />
          <Route path="exercises/reference" element={<ReferencePage />} />
          <Route path="exercises/:id" element={<ExerciseDetailPage />} />
          <Route path="exercises/:id/edit" element={<ExerciseFormPage />} />
          <Route path="collections" element={<CollectionsPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="history/:id" element={<HistoryDetailPage />} />
          <Route path="history/cardio/:id" element={<CardioDetailPage />} />
          <Route
            path="progress"
            element={
              <Suspense fallback={<p>加载中…</p>}>
                <ProgressPage />
              </Suspense>
            }
          />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/data" element={<DataPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
