import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

interface AppDataContextValue {
  revision: number
  refresh: () => void
}

const AppDataContext = createContext<AppDataContextValue | null>(null)

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const value = useMemo(() => ({ revision, refresh }), [revision, refresh])
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
}

export function useAppData() {
  const context = useContext(AppDataContext)
  if (!context) throw new Error('useAppData 必须在 AppDataProvider 内使用')
  return context
}
