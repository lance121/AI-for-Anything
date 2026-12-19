import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/AppLayout'
import { DashboardPage } from './pages/DashboardPage'
import { ModulesPage } from './pages/ModulesPage'
import { PracticePage } from './pages/PracticePage'
import { ReportPage } from './pages/ReportPage'
import { ResultPage } from './pages/ResultPage'
import { SettingsPage } from './pages/SettingsPage'
import { StatsPage } from './pages/StatsPage'
import { WrongBookPage } from './pages/WrongBookPage'

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/modules" element={<ModulesPage />} />
        <Route path="/wrongbook" element={<WrongBookPage />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/report" element={<ReportPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="/practice/result" element={<ResultPage />} />
      <Route path="/practice/:moduleId" element={<PracticePage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
