import { BookOpenCheck, BrainCircuit, Sparkles, Target } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ReportMarkdown } from '../components/ReportMarkdown'
import { useNavigate } from 'react-router-dom'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader } from '../components/ui/card'
import { Dialog } from '../components/ui/dialog'
import { useAppData } from '../context/AppDataContext'
import { showcase } from '../lib/showcase'
import { LLMProvider } from '../lib/llm'
import { buildTargetQuestionIds, createPracticeSession } from '../lib/practice'
import { buildReportSnapshot, getOverallStats, getWeakPoints } from '../lib/stats'
import { storage } from '../lib/storage'
import { getQuestionCatalog, toCatalogQuestion, isPlayable } from '../lib/question-bank'
import { createId, formatPercent, shuffle } from '../lib/utils'
import type { AIReport } from '../types'

function getEligibility(totalAnswers: number) {
  return totalAnswers
    ? { allowed: true, message: '练习数据已就绪，可以生成专属诊断与练习推荐。' }
    : { allowed: false, message: '至少完成 1 道题后才能生成诊断报告。' }
}

export function ReportPage() {
  const navigate = useNavigate()
  const { revision, refresh } = useAppData()
  const [consentRequired, setConsentRequired] = useState(false)
  const records = useMemo(() => storage.getAnswers(), [revision])
  const modules = useMemo(() => storage.getModules(), [revision])
  const [error, setError] = useState('')
  const [catalogQuestions, setCatalogQuestions] = useState<ReturnType<typeof toCatalogQuestion>[]>([])
  useEffect(() => {
    getQuestionCatalog().then((catalog) => setCatalogQuestions(catalog.map(toCatalogQuestion))).catch(() => setError('题库目录加载失败，薄弱点推荐可能不完整。'))
  }, [])
  const questions = useMemo(() => {
    const all = [...storage.getQuestions(), ...catalogQuestions]
    return Array.from(new Map(all.map((question) => [question.id, question])).values())
  }, [catalogQuestions, revision])
  const wrongNotes = useMemo(() => storage.getWrongNotes(), [revision])
  const reports = useMemo(() => storage.getReports(), [revision])
  const settings = useMemo(() => storage.getSettings(), [revision])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const eligibility = getEligibility(records.length)
  const currentReport = reports.find((report) => report.id === selectedId) ?? reports[0]
  const overall = getOverallStats(records)
  const weakest = getWeakPoints(records)[0]

  const generateReport = async (confirmedForThisRequest = false) => {
    if (!eligibility.allowed) return
    if (!settings.apiKey.trim()) {
      setError('请先在 AI 设置中填写自己的 API Key。')
      navigate('/settings')
      return
    }
    if (!confirmedForThisRequest) {
      setConsentRequired(true)
      return
    }
    setConsentRequired(false)
    setLoading(true)
    setError('')
    try {
      const snapshot = JSON.stringify(buildReportSnapshot(records, modules, wrongNotes, questions), null, 2)
      const content = await new LLMProvider(settings).generateReport(snapshot)
      const report: AIReport = { id: createId('report'), createdAt: Date.now(), statsSnapshot: snapshot, content, source: 'ai' }
      storage.saveReports([report, ...reports])
      setSelectedId(report.id)
      refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '生成失败，请检查配置后重试')
    } finally {
      setLoading(false)
    }
  }

  const startTargeted = () => {
    const ids = buildTargetQuestionIds(questions, records, modules, 15)
    if (!ids.length) return
    const session = createPracticeSession('targeted', '薄弱点靶向练习', ids, 'targeted')
    storage.saveSession(session)
    navigate(`/practice/targeted?session=${session.id}`)
  }

  const startWrongRetrain = () => {
    const ids = shuffle(wrongNotes.filter((note) => !note.mastered && isPlayable(note.questionId)).map((note) => note.questionId))
    if (!ids.length) {
      navigate('/wrongbook')
      return
    }
    const session = createPracticeSession('wrongbook', '未掌握错题重练', ids, 'wrongbook')
    storage.saveSession(session)
    navigate(`/practice/wrongbook?session=${session.id}`)
  }

  return (
    <div>
      <PageHeader
        title="AI 报告与薄弱点推荐"
        description="用练习数据定位短板，并生成针对性的训练计划。"
        action={<Button disabled={!eligibility.allowed || loading} onClick={() => void generateReport()}><BrainCircuit className="h-4 w-4" />{loading ? '生成中…' : '生成新报告'}</Button>}
      />

      <div className={`mb-5 rounded-lg border px-4 py-3 text-sm ${eligibility.allowed ? 'border-teal-200 bg-teal-50 text-teal-800' : 'border-stone-200 bg-white text-stone-500'}`}>
        {eligibility.message}
      </div>
      {currentReport?.source === 'ai' ? (
        <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm leading-6 text-teal-900">
          <SparklesNotice />
          <span><strong>模型已生成</strong> · 本报告依据本地汇总的练习统计生成，原始题目与逐题作答记录未发送。</span>
        </div>
      ) : showcase && <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
        <SparklesNotice />
        <span><strong>演示数据</strong> · 当前报告基于预置样例，用于展示分析与训练建议，不代表实时模型返回。</span>
      </div>}
      {error && <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-rust">{error}</div>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0">
          {currentReport ? (
            <>
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              <Card><CardContent className="p-4"><div className="text-xs text-stone-500">累计作答</div><div className="mt-2 text-2xl font-semibold tracking-tight">{overall.count}<span className="ml-1 text-xs font-normal text-stone-400">题</span></div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="text-xs text-stone-500">综合正确率</div><div className="mt-2 text-2xl font-semibold tracking-tight text-teal-700">{formatPercent(overall.accuracy)}</div></CardContent></Card>
              <Card><CardContent className="p-4"><div className="text-xs text-stone-500">优先补强</div><div className="mt-2 truncate text-base font-semibold tracking-tight">{weakest?.name ?? '持续积累练习数据'}</div>{weakest && <div className="mt-1 text-[11px] text-stone-400">{weakest.count} 题 · {formatPercent(weakest.accuracy)}</div>}</CardContent></Card>
            </div>
            <Card>
              <CardHeader className="border-b border-stone-100 pb-5">
                <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">学情诊断报告</h2><span className="text-xs text-stone-400">{new Date(currentReport.createdAt).toLocaleString('zh-CN')}</span></div>
              </CardHeader>
              <CardContent className="markdown-body p-5 text-[15px] text-stone-600 sm:p-7"><ReportMarkdown content={currentReport.content} /></CardContent>
            </Card>
            </>
          ) : (
            <EmptyState title="尚无诊断报告" description={records.length ? '使用页面上方的「生成新报告」，查看学情诊断与薄弱点练习推荐。' : '先完成一些练习，让报告有数据可分析。'} />
          )}

          <div className="sticky bottom-[72px] z-10 mt-4 grid gap-3 rounded-xl border border-stone-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:grid-cols-2 lg:bottom-4">
            <Button size="lg" disabled={!questions.length} onClick={startTargeted}><Target className="h-4 w-4" />🎯 针对薄弱点练 15 题</Button>
            <Button size="lg" variant="outline" onClick={startWrongRetrain}><BookOpenCheck className="h-4 w-4" />📖 重练未掌握错题</Button>
          </div>
        </div>

        <Card className="h-fit">
          <CardHeader><h2 className="font-semibold">历史报告</h2></CardHeader>
          <CardContent className="space-y-2 pt-4">
            {reports.length ? reports.map((report, index) => (
              <button key={report.id} className={`w-full rounded-lg border p-3 text-left transition ${currentReport?.id === report.id ? 'border-teal-700 bg-teal-50' : 'border-stone-100 hover:border-teal-700/40'}`} onClick={() => setSelectedId(report.id)}>
                <div className="text-sm font-medium">第 {reports.length - index} 次诊断</div>
                <div className="mt-1 text-xs text-stone-400">{new Date(report.createdAt).toLocaleDateString('zh-CN')}</div>
              </button>
            )) : <p className="py-8 text-center text-sm text-stone-400">暂无历史记录</p>}
          </CardContent>
        </Card>
      </div>

      <Dialog open={consentRequired} onOpenChange={setConsentRequired} title="确认生成学情报告" description="请先核对模型服务和发送内容。">
        <div className="space-y-3 text-sm leading-6 text-stone-600">
          <p className="break-all">将使用 {settings.model}，向 {settings.baseURL} 发送请求。API Key 用于身份验证。</p>
          <p>报告会用到累计作答数、近 7 天各模块与知识点的题量、正确率、平均用时及错因统计。题目原文和逐题作答保留在本机。</p>
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900">模型服务商可能按用量收费。</p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConsentRequired(false)}>取消</Button>
            <Button onClick={() => { setConsentRequired(false); void generateReport(true) }}>同意并生成报告</Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function SparklesNotice() {
  return <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
}
