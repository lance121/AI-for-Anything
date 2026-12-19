import {
  BarChart3,
  BookOpenCheck,
  BrainCircuit,
  Grid2X2,
  LayoutDashboard,
  Settings,
} from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { cn } from '../lib/utils'
import { showcase } from '../lib/showcase'

const navigation = [
  { to: '/', label: '仪表盘', icon: LayoutDashboard, exact: true },
  { to: '/modules', label: '刷题', icon: Grid2X2 },
  { to: '/wrongbook', label: '错题本', icon: BookOpenCheck },
  { to: '/stats', label: '学情', icon: BarChart3 },
  { to: '/report', label: 'AI 报告', icon: BrainCircuit },
  { to: '/settings', label: 'AI 设置', icon: Settings },
]

export function AppLayout() {
  const location = useLocation()

  return (
    <div className="min-h-screen bg-paper text-ink">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[220px] border-r border-stone-200/80 bg-white/80 px-4 py-6 backdrop-blur lg:block">
        <NavLink to="/" className="flex items-center gap-3 px-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-teal-700 font-serif text-lg font-semibold text-white">岸</span>
          <div>
            <div className="font-semibold tracking-wide">上岸练习室</div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-stone-400">
              <span className="whitespace-nowrap">行测练习工作台</span>
              {showcase && <span className="shrink-0 whitespace-nowrap rounded-full bg-teal-50 px-1 py-0.5 text-[10px] font-medium text-teal-700">演示版</span>}
            </div>
          </div>
        </NavLink>
        <nav className="mt-9 space-y-1.5">
          {navigation.map((item) => {
            const active = item.exact ? location.pathname === '/' : location.pathname.startsWith(item.to)
            return (
              <NavLink key={item.to} to={item.to} className={cn('flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors', active ? 'bg-teal-50 text-teal-800' : 'text-stone-500 hover:bg-stone-100 hover:text-ink')}>
                <item.icon className="h-[18px] w-[18px]" />
                {item.label}
              </NavLink>
            )
          })}
        </nav>
        <div className="absolute bottom-6 left-6 right-6 rounded-lg border border-stone-200 bg-paper p-3 text-xs leading-5 text-stone-500">
          {showcase ? '演示记录与个人学习记录分开保存。' : '学习记录与模型设置保存在当前浏览器。'}
        </div>
      </aside>

      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-stone-200/80 bg-paper/90 px-4 backdrop-blur lg:hidden">
        <NavLink to="/" className="flex items-center gap-2 font-semibold">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-teal-700 font-serif text-sm text-white">岸</span>
          上岸练习室
          {showcase && <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700">演示版</span>}
        </NavLink>
      </header>

      <main className="min-h-screen pb-24 lg:ml-[220px] lg:pb-8">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-9"><Outlet /></div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-stone-200 bg-white/95 px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1 backdrop-blur lg:hidden">
        {navigation.map((item) => {
          const active = item.exact ? location.pathname === '/' : location.pathname.startsWith(item.to)
          return <NavLink key={item.to} to={item.to} className={cn('flex min-h-14 flex-col items-center justify-center gap-1 text-[11px]', active ? 'text-teal-700' : 'text-stone-400')}><item.icon className="h-5 w-5" />{item.label}</NavLink>
        })}
      </nav>
    </div>
  )
}
