import { ArrowRight, CalendarDays, CheckCircle2, FileText, Sparkles, Target } from 'lucide-react'
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import type { EChartsOption } from 'echarts'
import { EChart } from '../components/EChart'
import { PageHeader } from '../components/PageHeader'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader } from '../components/ui/card'
import { useAppData } from '../context/AppDataContext'
import { storage } from '../lib/storage'
import { getDailyCounts, getModuleStats, getOverallStats, getStreak, getWeakPoints } from '../lib/stats'
import { formatPercent } from '../lib/utils'

export function DashboardPage() {
  const navigate = useNavigate()
  const { revision } = useAppData()
  const records = useMemo(() => storage.getAnswers(), [revision])
  const modules = useMemo(() => storage.getModules(), [revision])
  const reports = useMemo(() => storage.getReports(), [revision])
  const overall = getOverallStats(records)
  const streak = getStreak(records)
  const builtinStats = getModuleStats(records, modules.filter((module) => module.builtin))
  const todayCount = getDailyCounts(records, 1)[0]?.count ?? 0
  const dailyGoal = 10
  const goalPercent = Math.min(100, Math.round((todayCount / dailyGoal) * 100))
  const topWeakPoint = getWeakPoints(records)[0]

  const radarOption = useMemo<EChartsOption>(
    () => ({
      animationDuration: 650,
      tooltip: { trigger: 'item' },
      radar: {
        radius: '63%',
        splitNumber: 4,
        axisName: { color: '#57534E', fontSize: 11 },
        splitArea: { areaStyle: { color: ['#FFFFFF', '#FAFAF8'] } },
        splitLine: { lineStyle: { color: '#E7E5E4' } },
        axisLine: { lineStyle: { color: '#D6D3D1' } },
        indicator: builtinStats.map((stat) => ({ name: stat.name.replace('与表达', ''), max: 100 })),
      },
      series: [
        {
          type: 'radar',
          data: [{ value: builtinStats.map((stat) => Math.round(stat.accuracy)), name: '正确率' }],
          symbolSize: 5,
          lineStyle: { color: '#0F766E', width: 2 },
          itemStyle: { color: '#0F766E' },
          areaStyle: { color: 'rgba(15, 118, 110, 0.16)' },
        },
      ],
    }),
    [builtinStats],
  )

  const latestReport = reports[0]

  const statCards = [
    { label: '累计做题', value: `${overall.count}`, suffix: '题', icon: Target },
    { label: '综合正确率', value: formatPercent(overall.accuracy), suffix: overall.count ? '' : '未开始', icon: CheckCircle2 },
    { label: '连续学习', value: `${streak}`, suffix: '天', icon: CalendarDays },
  ]

  return (
    <div>
      <PageHeader title="学习总览" description="循序渐进，今天也向目标靠近。" />

      <section className="relative mb-5 overflow-hidden rounded-2xl bg-teal-800 px-5 py-6 text-white shadow-sm sm:px-7 sm:py-7" aria-labelledby="daily-goal-title">
        <div className="pointer-events-none absolute -right-10 -top-24 h-64 w-64 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-2 -top-16 h-48 w-48 rounded-full border border-white/10" />
        <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div className="max-w-xl">
            <div className="flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-teal-100/80">
              <Sparkles className="h-4 w-4" /> DAILY PRACTICE
            </div>
            <h2 id="daily-goal-title" className="mt-3 text-xl font-semibold tracking-tight sm:text-2xl">今天的练习目标</h2>
            <p className="mt-1.5 text-sm text-teal-50/80">完成 10 道题，保持稳定节奏。</p>
            <div className="mt-5 max-w-md">
              <div className="mb-2 flex justify-between text-xs text-teal-50/80">
                <span>{todayCount >= dailyGoal ? '今日目标已达成，继续保持' : `再练 ${dailyGoal - todayCount} 题，完成今日目标`}</span>
                <span>{goalPercent}%</span>
              </div>
              <div role="progressbar" aria-label="今日练习目标进度" aria-valuemin={0} aria-valuemax={dailyGoal} aria-valuenow={Math.min(todayCount, dailyGoal)} className="h-2 overflow-hidden rounded-full bg-white/20">
                <div className="h-full rounded-full bg-teal-200 transition-[width] duration-500" style={{ width: `${goalPercent}%` }} />
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between gap-5 sm:flex-col sm:items-end sm:gap-4">
            <div className="text-right">
              <div className="font-mono text-4xl font-semibold tracking-tight sm:text-5xl">{String(Math.min(todayCount, dailyGoal)).padStart(2, '0')}<span className="mx-1 text-2xl font-normal text-teal-100/60">/</span><span className="text-2xl font-medium text-teal-100/80 sm:text-3xl">{dailyGoal}</span></div>
              <div className="mt-1 text-xs text-teal-100/70">今日已完成题数</div>
            </div>
            <Button className="border border-white/15 bg-white text-teal-900 shadow-sm hover:bg-teal-50" onClick={() => navigate('/modules')}>继续练习<ArrowRight className="h-4 w-4" /></Button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        {statCards.map((item) => (
          <Card key={item.label} className="min-w-0">
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-stone-500 sm:text-sm">
                <span>{item.label}</span>
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-teal-50 text-teal-700"><item.icon className="h-4 w-4" /></span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-1">
                <span className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{item.value}</span>
                <span className="text-xs text-stone-400">{item.suffix}</span>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.25fr_0.75fr]">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold">五大模块能力图谱</h2>
                <p className="mt-1 text-xs text-stone-400">基于全部作答记录实时聚合</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => navigate('/stats')}>查看详情</Button>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <EChart option={radarOption} className="h-[310px]" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-teal-700" />
              <h2 className="font-semibold">最近诊断</h2>
            </div>
          </CardHeader>
          <CardContent className="flex min-h-[280px] flex-col pt-4">
            {latestReport ? (
              <>
                <p className="text-sm font-medium">第 {reports.length} 次诊断</p>
                <p className="mt-2 text-xs text-stone-400">诊断时间：{new Date(latestReport.createdAt).toLocaleString('zh-CN')}</p>
                <div className="mt-5 rounded-lg bg-paper p-3">
                  <div className="text-[11px] font-medium tracking-wide text-stone-400">优先关注</div>
                  <div className="mt-1 text-sm font-semibold text-ink">{topWeakPoint?.name ?? '保持均衡练习'}</div>
                  {topWeakPoint && <div className="mt-1 text-xs text-stone-500">{topWeakPoint.count} 题 · 正确率 {formatPercent(topWeakPoint.accuracy)}</div>}
                </div>
                <Button variant="outline" className="mt-auto w-full" onClick={() => navigate('/report')}>查看完整报告</Button>
              </>
            ) : (
              <>
                <div className="my-auto text-center">
                  <div className="text-sm font-medium">尚未生成学情报告</div>
                  <p className="mt-2 text-xs leading-5 text-stone-400">积累练习数据后，让 AI 帮你定位薄弱点。</p>
                </div>
                <Button variant="outline" className="w-full" onClick={() => navigate('/report')}>前往 AI 报告</Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
