import { QuestionText } from '../components/QuestionText'
import { ArrowLeft, Check, Clock3, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { Progress } from '../components/ui/progress'
import { useAppData } from '../context/AppDataContext'
import { storage } from '../lib/storage'
import { getQuestionById, warmQuestion } from '../lib/question-bank'
import { cn, createId, formatDuration } from '../lib/utils'
import type { AnswerRecord, OptionKey, PracticeSession, Question, WrongNote } from '../types'

export function PracticePage() {
  const navigate = useNavigate()
  const { moduleId } = useParams()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session') ?? ''
  const { refresh } = useAppData()
  const questions = useMemo(() => storage.getQuestions(), [])
  const modules = useMemo(() => storage.getModules(), [])
  const [session, setSession] = useState<PracticeSession | undefined>(() => storage.getSession(sessionId))
  const [currentIndex, setCurrentIndex] = useState(() => Math.min(session?.answers.length ?? 0, Math.max((session?.questionIds.length ?? 1) - 1, 0)))
  const [loadedQuestion, setLoadedQuestion] = useState<Question | undefined>()
  const [loadError, setLoadError] = useState(false)
  const [selected, setSelected] = useState<OptionKey | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [timeSpent, setTimeSpent] = useState(0)

  const questionMap = useMemo(() => new Map(questions.map((question) => [question.id, question])), [questions])
  const currentQuestionId = session?.questionIds[currentIndex]
  const currentQuestion = loadedQuestion?.id === currentQuestionId ? loadedQuestion : currentQuestionId ? questionMap.get(currentQuestionId) : undefined
  const nextId = session?.questionIds[currentIndex + 1]
  useEffect(() => { if (currentQuestion) warmQuestion(nextId) }, [currentQuestion, nextId])
  const moduleName = modules.find((module) => module.id === (moduleId ?? currentQuestion?.moduleId))?.name ?? session?.title ?? '专项练习'

  useEffect(() => {
    if (!currentQuestionId || questionMap.has(currentQuestionId)) return
    let cancelled = false
    setLoadError(false)
    getQuestionById(currentQuestionId)
      .then((question) => {
        if (!cancelled && question) setLoadedQuestion(question)
        if (!question && !cancelled) setLoadError(true)
      })
      .catch(() => { if (!cancelled) setLoadError(true) })
    return () => { cancelled = true }
  }, [currentQuestionId, questionMap])

  useEffect(() => {
    if (submitted || !currentQuestion) return
    const timer = window.setInterval(() => setTimeSpent((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [currentQuestion, submitted])

  useEffect(() => {
    if (session?.completedAt && !submitted) navigate(`/practice/result?session=${session.id}`, { replace: true })
  }, [navigate, session, submitted])

  if (!session || (!currentQuestion && (loadError || !currentQuestionId))) {
    return (
      <div className="grid min-h-screen place-items-center bg-paper px-4">
        <Card className="w-full max-w-md">
          <CardContent className="p-8 text-center">
            <h1 className="text-lg font-semibold">练习会话不存在</h1>
            <p className="mt-2 text-sm text-stone-500">可能是链接已失效，请重新选择模块开始。</p>
            <Button className="mt-6" onClick={() => navigate('/modules')}>返回模块选择</Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!currentQuestion) return <div className="grid min-h-screen place-items-center bg-paper text-sm text-stone-500">正在加载题目…</div>

  const submitAnswer = () => {
    if (!selected || submitted) return
    const correct = selected === currentQuestion.answer
    const record: AnswerRecord = {
      id: createId('answer'),
      questionId: currentQuestion.id,
      moduleId: currentQuestion.moduleId,
      knowledgePoint: currentQuestion.knowledgePoint,
      selected,
      correct,
      timeSpentSec: Math.max(1, timeSpent),
      timestamp: Date.now(),
    }
    storage.addAnswer(record)
    if (!correct) {
      const notes = storage.getWrongNotes()
      const existing = notes.find((note) => note.questionId === currentQuestion.id)
      const nextNotes: WrongNote[] = existing
        ? notes.map((note) => note.questionId === currentQuestion.id ? { ...note, mastered: false } : note)
        : [...notes, { id: createId('wrong'), questionId: currentQuestion.id, reasonTag: null, mastered: false, createdAt: Date.now() }]
      storage.saveWrongNotes(nextNotes)
    }
    const isLast = currentIndex === session.questionIds.length - 1
    const updated: PracticeSession = {
      ...session,
      answers: [...session.answers, { questionId: currentQuestion.id, selected, correct, timeSpentSec: Math.max(1, timeSpent) }],
      completedAt: isLast ? Date.now() : null,
    }
    storage.saveSession(updated)
    if (isLast) storage.setLastCompletedSession(updated.id)
    setSession(updated)
    setSubmitted(true)
    refresh()

  }

  const nextQuestion = () => {
    if (currentIndex >= session.questionIds.length - 1) {
      navigate(`/practice/result?session=${session.id}`)
      return
    }
    setCurrentIndex((value) => value + 1)
    setSelected(null)
    setSubmitted(false)
    setTimeSpent(0)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const progress = ((currentIndex + (submitted ? 1 : 0)) / session.questionIds.length) * 100

  return (
    <div className="min-h-screen bg-paper pb-32">
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-paper/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[760px] items-center justify-between px-4">
          <button className="flex items-center gap-1.5 text-sm text-stone-500 hover:text-ink" onClick={() => navigate('/modules')}>
            <ArrowLeft className="h-4 w-4" />退出练习
          </button>
          <div className="flex items-center gap-1.5 font-mono text-sm text-stone-500">
            <Clock3 className="h-4 w-4" />{formatDuration(timeSpent)}
          </div>
        </div>
        <Progress value={progress} className="h-1 rounded-none" />
      </header>

      <main className="mx-auto max-w-[720px] px-4 py-6 sm:py-9">
        <div className="flex items-center justify-between gap-4 text-xs text-stone-400">
          <div className="truncate"><span className="text-teal-700">{moduleName}</span><span className="mx-2">·</span>{currentQuestion.knowledgePoint}</div>
          <div className="shrink-0">第 {currentIndex + 1} / 共 {session.questionIds.length} 题</div>
        </div>

        <Card className="mt-4">
          <CardContent className="p-5 sm:p-7">
            <h1 className="text-[17px] font-medium leading-[1.8] text-ink sm:text-lg"><QuestionText html={currentQuestion.stemHtml} text={currentQuestion.stem} /></h1>
            {(currentQuestion.material || currentQuestion.materialHtml) && <div className="mt-5 whitespace-pre-wrap rounded-lg bg-paper p-4 text-sm leading-7 text-stone-600"><QuestionText html={currentQuestion.materialHtml} text={currentQuestion.material} /></div>}
            <div className="mt-7 space-y-3">
              {currentQuestion.options.map((option) => {
                const isSelected = selected === option.key
                const isCorrectOption = submitted && option.key === currentQuestion.answer
                const isWrongSelected = submitted && isSelected && option.key !== currentQuestion.answer
                return (
                  <button
                    key={option.key}
                    disabled={submitted}
                    onClick={() => setSelected(option.key)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-lg border px-4 py-3.5 text-left text-sm leading-6 transition-colors duration-150 sm:text-[15px]',
                      !submitted && isSelected && 'border-teal-700 bg-teal-50',
                      !submitted && !isSelected && 'border-stone-200 bg-white hover:border-teal-700/60 hover:bg-teal-50/50',
                      isCorrectOption && 'border-teal-600 bg-teal-50 text-teal-800',
                      isWrongSelected && 'border-rust bg-red-50 text-rust',
                    )}
                  >
                    <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-md border text-xs font-semibold', isSelected ? 'border-current' : 'border-stone-200 text-stone-500')}>
                      {isCorrectOption ? <Check className="h-4 w-4" /> : isWrongSelected ? <X className="h-4 w-4" /> : option.key}
                    </span>
                    <span><QuestionText html={option.html} text={option.text} /></span>
                  </button>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {submitted && (
          <Card className="mt-4 animate-[fadeIn_150ms_ease-out] border-teal-700/20">
            <CardContent className="p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={cn('font-semibold', selected === currentQuestion.answer ? 'text-teal-700' : 'text-rust')}>
                  {selected === currentQuestion.answer ? '回答正确' : '回答错误'}
                </div>
                <div className="text-sm text-stone-500">正确答案：<span className="font-semibold text-teal-700">{currentQuestion.answer}</span></div>
              </div>
              <div className="my-4 h-px bg-stone-100" />
              <div className="text-xs font-medium text-stone-400">题目解析</div>
              <p className="mt-2 text-sm leading-7 text-stone-600"><QuestionText html={currentQuestion.analysisHtml} text={currentQuestion.analysis} /></p>
              {!!currentQuestion.difficulty && <div className="mt-4 text-xs text-stone-400">难度：{'●'.repeat(currentQuestion.difficulty)}{'○'.repeat(5 - currentQuestion.difficulty)}</div>}
            </CardContent>
          </Card>
        )}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto max-w-[720px]">
          {!submitted ? (
            <Button className="w-full" size="lg" disabled={!selected} onClick={submitAnswer}>提交答案</Button>
          ) : (
            <Button className="w-full" size="lg" onClick={nextQuestion}>{currentIndex === session.questionIds.length - 1 ? '查看结果' : '下一题'}</Button>
          )}
        </div>
      </div>
    </div>
  )
}
