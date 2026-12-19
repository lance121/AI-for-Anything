import { useEffect, useMemo, useState } from 'react'
import type { EChartsOption } from 'echarts'
import { EChart } from '../components/EChart'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { Card, CardContent, CardHeader } from '../components/ui/card'
import { useAppData } from '../context/AppDataContext'
import { getDailyCounts, getKnowledgeStats, getModuleStats, getWeakPoints } from '../lib/stats'
import { storage } from '../lib/storage'
import { getQuestionCatalog, toCatalogQuestion } from '../lib/question-bank'
import { formatPercent } from '../lib/utils'

export function StatsPage() {
  const { revision } = useAppData()
  const modules = useMemo(() => storage.getModules(), [revision])
  const [catalogQuestions, setCatalogQuestions] = useState<ReturnType<typeof toCatalogQuestion>[]>([])
  useEffect(() => {
    getQuestionCatalog().then((catalog) => setCatalogQuestions(catalog.map(toCatalogQuestion))).catch(() => {})
  }, [])
  const questions = useMemo(() => [...storage.getQuestions(), ...catalogQuestions], [catalogQuestions, revision])
  const records = useMemo(() => storage.getAnswers(), [revision])
  const [scope, setScope] = useState('all')
  const moduleStats = getModuleStats(records, modules)
  const daily = getDailyCounts(records)
  const weakPoints = getWeakPoints(records)

  const radarItems = useMemo(() => {
    if (scope === 'all') return moduleStats.map((stat) => ({ name: stat.name.replace('与表达', ''), value: stat.accuracy }))
    const pointNames = Array.from(new Set(questions.filter((question) => question.moduleId === scope).map((question) => question.knowledgePoint)))
    const stats = new Map(getKnowledgeStats(records, scope).map((stat) => [stat.name, stat]))
    return pointNames.map((name) => ({ name, value: stats.get(name)?.accuracy ?? 0 }))
  }, [scope, moduleStats, questions, records])

  const radarOption = useMemo<EChartsOption>(
    () => ({
      animationDuration: 700,
      tooltip: { trigger: 'item', formatter: '{b}<br/>正确率：{c}%' },
      radar: {
        radius: '62%',
        splitNumber: 5,
        indicator: radarItems.map((item) => ({ name: item.name, max: 100 })),
        axisName: { color: '#57534E', fontSize: 11 },
        splitLine: { lineStyle: { color: '#E7E5E4' } },
        splitArea: { areaStyle: { color: ['#FFFFFF', '#FAFAF8'] } },
        axisLine: { lineStyle: { color: '#D6D3D1' } },
      },
      series: [{
        type: 'radar',
        data: [{ value: radarItems.map((item) => Math.round(item.value)), name: '正确率' }],
        symbolSize: 5,
        lineStyle: { color: '#0F766E', width: 2 },
        itemStyle: { color: '#0F766E' },
        areaStyle: { color: 'rgba(15, 118, 110, 0.18)' },
      }],
    }),
    [radarItems],
  )

  const lineOption = useMemo<EChartsOption>(
    () => ({
      animationDuration: 600,
      tooltip: { trigger: 'axis' },
      grid: { left: 36, right: 16, top: 24, bottom: 30 },
      xAxis: { type: 'category', data: daily.map((item) => item.label), boundaryGap: false, axisLine: { lineStyle: { color: '#D6D3D1' } }, axisLabel: { color: '#78716C', fontSize: 10 } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#F0EFED' } }, axisLabel: { color: '#A8A29E' } },
      series: [{
        name: '做题量', type: 'line', smooth: true, data: daily.map((item) => item.count),
        symbolSize: 6, lineStyle: { color: '#0F766E', width: 2.5 }, itemStyle: { color: '#0F766E' },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(15,118,110,.22)' }, { offset: 1, color: 'rgba(15,118,110,.02)' }] } },
      }],
    }),
    [daily],
  )

  return (
    <div>
      <PageHeader title="学情分析" description="所有指标均由本地作答记录实时计算，不存储冗余统计表。" />
      {!records.length ? (
        <EmptyState title="还没有学情数据" description="完成第一组练习后，这里会出现模块雷达图、耗时与趋势分析。" />
      ) : (
        <>
          <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-3">
                <div><h2 className="font-semibold">能力雷达</h2><p className="mt-1 text-xs text-stone-400">切换模块可下钻到知识点</p></div>
                <select className="select-base max-w-[180px]" value={scope} onChange={(event) => setScope(event.target.value)}>
                  <option value="all">全部模块</option>
                  {modules.filter((module) => questions.some((question) => question.moduleId === module.id)).map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}
                </select>
              </CardHeader>
              <CardContent className="pt-2"><EChart option={radarOption} className="h-[330px]" /></CardContent>
            </Card>
            <Card>
              <CardHeader><h2 className="font-semibold">薄弱知识点</h2><p className="mt-1 text-xs text-stone-400">正确率低于 60% 且做题数不少于 5</p></CardHeader>
              <CardContent className="space-y-3 pt-4">
                {weakPoints.length ? weakPoints.map((point, index) => (
                  <div key={point.id} className="rounded-lg border border-stone-100 bg-paper p-4">
                    <div className="flex items-center justify-between"><span className="text-sm font-medium">{index + 1}. {point.name}</span><span className="text-sm font-semibold text-rust">{formatPercent(point.accuracy)}</span></div>
                    <div className="mt-2 text-xs text-stone-400">累计 {point.count} 题 · 平均 {Math.round(point.averageTime)} 秒/题</div>
                  </div>
                )) : <div className="grid min-h-[230px] place-items-center text-center text-sm leading-6 text-stone-400">暂无满足判定条件的薄弱点<br/>继续积累每个知识点的作答数据</div>}
              </CardContent>
            </Card>
          </div>

          <Card className="mt-5">
            <CardHeader><h2 className="font-semibold">模块明细</h2></CardHeader>
            <CardContent className="pt-4">
              <div className="hidden md:block">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-stone-400"><tr className="border-b border-stone-100"><th className="pb-3 font-medium">模块</th><th className="pb-3 font-medium">做题量</th><th className="pb-3 font-medium">答对</th><th className="pb-3 font-medium">正确率</th><th className="pb-3 font-medium">平均耗时</th></tr></thead>
                  <tbody>{moduleStats.map((stat) => <tr key={stat.id} className="border-b border-stone-100 last:border-0"><td className="py-4 font-medium">{stat.name}</td><td className="py-4 text-stone-500">{stat.count}</td><td className="py-4 text-stone-500">{stat.correctCount}</td><td className="py-4 font-medium text-teal-700">{stat.count ? formatPercent(stat.accuracy) : '未开始'}</td><td className="py-4 text-stone-500">{stat.count ? `${Math.round(stat.averageTime)} 秒` : '-'}</td></tr>)}</tbody>
                </table>
              </div>
              <div className="grid gap-3 md:hidden">{moduleStats.map((stat) => <div key={stat.id} className="rounded-lg bg-paper p-4"><div className="font-medium">{stat.name}</div><div className="mt-3 grid grid-cols-3 text-xs text-stone-400"><div>题量<br/><span className="mt-1 inline-block text-sm text-ink">{stat.count}</span></div><div>正确率<br/><span className="mt-1 inline-block text-sm text-teal-700">{stat.count ? formatPercent(stat.accuracy) : '-'}</span></div><div>平均耗时<br/><span className="mt-1 inline-block text-sm text-ink">{stat.count ? `${Math.round(stat.averageTime)}秒` : '-'}</span></div></div></div>)}</div>
            </CardContent>
          </Card>

          <Card className="mt-5">
            <CardHeader><h2 className="font-semibold">近 14 天练习趋势</h2><p className="mt-1 text-xs text-stone-400">每日完成题量</p></CardHeader>
            <CardContent className="pt-2"><EChart option={lineOption} className="h-[280px]" /></CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
