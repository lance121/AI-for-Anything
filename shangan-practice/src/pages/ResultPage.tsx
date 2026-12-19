import { ArrowLeft, BookOpenCheck, Check, Clock3, X } from 'lucide-react'
import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { EmptyState } from '../components/EmptyState'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { Progress } from '../components/ui/progress'
import { storage } from '../lib/storage'
import { QuestionText } from '../components/QuestionText'
import { useReviewQuestions } from '../lib/use-review-questions'
import { cn, formatDuration, formatPercent } from '../lib/utils'

export function ResultPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session') ?? storage.getLastCompletedSession() ?? ''
  const session = storage.getSession(sessionId)
  const questions = useMemo(() => storage.getQuestions(), [])
  const { questionMap, missing, retry, loading } = useReviewQuestions(session?.answers.map(a => a.questionId) ?? [], questions)

  if (!session || !session.answers.length) {
    return (
      <div className="min-h-screen bg-paper px-4 py-20">
        <div className="mx-auto max-w-xl">
          <EmptyState title="暂无练习结果" description="完成一次练习后，这里会显示得分和知识点表现。" action={<Button onClick={() => navigate('/modules')}>开始刷题</Button>} />
        </div>
      </div>
    )
  }

  const correctCount = session.answers.filter((answer) => answer.correct).length
  const score = (correctCount / session.answers.length) * 100
  const totalTime = session.answers.reduce((sum, answer) => sum + answer.timeSpentSec, 0)
  const knowledgeGroups = Array.from(
    session.answers.reduce<Map<string, { count: number; correct: number }>>((map, answer) => {
      const name = questionMap.get(answer.questionId)?.knowledgePoint ?? '其他'
      const group = map.get(name) ?? { count: 0, correct: 0 }
      group.count += 1
      if (answer.correct) group.correct += 1
      map.set(name, group)
      return map
    }, new Map()),
  )

  return (
    <div className="min-h-screen bg-paper pb-12">
      <header className="border-b border-stone-200 bg-white/70">
        <div className="mx-auto flex h-14 max-w-4xl items-center px-4">
          <button className="flex items-center gap-2 text-sm text-stone-500 hover:text-ink" onClick={() => navigate('/modules')}><ArrowLeft className="h-4 w-4" />返回模块</button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8">
        <div className="text-center">
          <p className="text-sm text-stone-400">练习完成</p>
          <h1 className="mt-2 text-2xl font-semibold">{session.title}</h1>
        </div>
        <div className="mt-7 grid grid-cols-3 gap-3">
          <Card><CardContent className="p-4 text-center"><div className="text-2xl font-semibold text-teal-700 sm:text-3xl">{Math.round(score)}</div><div className="mt-1 text-xs text-stone-400">本次得分</div></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><div className="text-2xl font-semibold sm:text-3xl">{correctCount}/{session.answers.length}</div><div className="mt-1 text-xs text-stone-400">答对题数</div></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><div className="flex items-center justify-center gap-1 text-lg font-semibold sm:text-2xl"><Clock3 className="hidden h-5 w-5 text-stone-400 sm:block" />{formatDuration(totalTime)}</div><div className="mt-1 text-xs text-stone-400">总用时</div></CardContent></Card>
        </div>

        <Card className="mt-5">
          <CardContent className="p-5 sm:p-6">
            <h2 className="font-semibold">知识点表现</h2>
            <div className="mt-5 space-y-5">
              {knowledgeGroups.map(([name, group]) => {
                const accuracy = (group.correct / group.count) * 100
                return <div key={name}><div className="mb-2 flex justify-between text-sm"><span>{name}</span><span className="text-stone-500">{group.correct}/{group.count} · {formatPercent(accuracy)}</span></div><Progress value={accuracy} /></div>
              })}
            </div>
          </CardContent>
        </Card>

        <Card className="mt-5">
          <CardContent className="p-5 sm:p-6">
            <h2 className="font-semibold">逐题回顾</h2>
            {missing.length > 0 && <p role="alert">{missing.length} 道题加载失败。<Button onClick={retry} disabled={loading}>重试</Button></p>}
            <div className="mt-4 divide-y divide-stone-100">
              {session.answers.map((answer, index) => {
                const question = questionMap.get(answer.questionId)
                return (
                  <div key={`${answer.questionId}-${index}`} className="flex items-start gap-3 py-4">
                    <span className={cn('mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full', answer.correct ? 'bg-teal-50 text-teal-700' : 'bg-red-50 text-rust')}>{answer.correct ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}</span>
                    <div className="min-w-0 flex-1">{question && <details className="text-sm leading-6"><summary className="cursor-pointer">第 {index + 1} 题 · {question.stem || '图片题'}（查看完整题面）</summary><div className="my-2"><QuestionText html={question.materialHtml} text={question.material} /></div><QuestionText html={question.stemHtml} text={question.stem} />{question.options.map(o => <div key={o.key}>{o.key}. <QuestionText html={o.html} text={o.text} /></div>)}<div className="mt-2">解析：<QuestionText html={question.analysisHtml} text={question.analysis} /></div></details>}<div className="mt-1 text-xs text-stone-400">你的答案 {answer.selected} · 正确答案 {question?.answer} · {answer.timeSpentSec} 秒</div></div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Button variant="outline" size="lg" onClick={() => navigate('/modules')}><ArrowLeft className="h-4 w-4" />继续刷题</Button>
          <Button size="lg" onClick={() => navigate('/wrongbook')}><BookOpenCheck className="h-4 w-4" />查看错题本</Button>
        </div>
      </main>
    </div>
  )
}
