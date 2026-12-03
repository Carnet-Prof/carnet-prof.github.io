import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { UiHosts } from './components/ui';
import { useData } from './store/data';
import { useAccount } from './store/account';
import { AuthScreen } from './components/AuthScreen';
import { DashboardPage } from './pages/Dashboard';
import { PlanningPage } from './pages/Planning';
import { ClassesPage } from './pages/Classes';
import { ClassDetailPage } from './pages/ClassDetail';
import { CycleDetailPage } from './pages/CycleDetail';
import { LessonPage } from './pages/Lesson';
import { LessonRunPage } from './pages/LessonRun';
import { LessonPrintPage } from './pages/LessonPrint';
import { LibraryPage } from './pages/Library';
import { ExerciseEditorPage } from './pages/ExerciseEditor';
import { SearchPage } from './pages/Search';
import { SettingsPage } from './pages/Settings';
import { PreparationPage } from './pages/Preparation';
import { FichesPage } from './pages/Fiches';
import { FichePage, FichesHubPage } from './pages/Fiche';
import { TodayPage } from './pages/Today';
import { EvalFillPage } from './pages/EvalFill';
import { OnboardingPage } from './pages/Onboarding';

export function App() {
  const loaded = useData((s) => s.loaded);
  const user = useAccount((s) => s.user);
  const offline = useAccount((s) => s.offline);
  if (!loaded) return <div className="splash">Chargement…</div>;
  // Pas de compte relié à cet appareil : connexion ou inscription d'abord.
  if (!user && !offline)
    return (
      <>
        <AuthScreen />
        <UiHosts />
      </>
    );

  return (
    <>
      <Routes>
        {/* Écrans plein écran, sans barre de navigation */}
        <Route path="/lessons/:id/run" element={<LessonRunPage />} />
        <Route path="/lessons/:id/print" element={<LessonPrintPage />} />
        <Route path="/lessons/:id/evaluation" element={<EvalFillPage />} />
        <Route path="/cycles/:id/fiches" element={<FichesPage />} />
        <Route path="/fiches/:id" element={<FichePage />} />
        <Route path="/bienvenue" element={<OnboardingPage />} />

        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="aujourdhui" element={<TodayPage />} />
          <Route path="planning" element={<PlanningPage />} />
          <Route path="preparation" element={<PreparationPage />} />
          <Route path="fiches" element={<FichesHubPage />} />
          <Route path="classes" element={<ClassesPage />} />
          <Route path="classes/:id" element={<ClassDetailPage />} />
          <Route path="cycles/:id" element={<CycleDetailPage />} />
          <Route path="lessons/:id" element={<LessonPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="exercises/:id" element={<ExerciseEditorPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <UiHosts />
    </>
  );
}
