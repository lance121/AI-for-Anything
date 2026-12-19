import { QuestionText } from '../components/QuestionText'
import { CheckCircle2, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { useAppData } from '../context/AppDataContext'
import { createPracticeSession } from '../lib/practice'
import { storage } from '../lib/storage'
import { isPlayable } from '../lib/question-bank'
import { useReviewQuestions } from '../lib/use-review-questions'
import { cn, shuffle } from '../lib/utils'
import type { WrongNote, WrongReason } from '../types'

const reasonOptions: Exclude<WrongReason, null>[] = ['粗心', '知识点不会', '题型不熟']

export function WrongBookPage() {
  const navigate = useNavigate()
  const { revision, refresh } = useAppData()
  const modules = useMemo(() => storage.getModules(), [revision])
  const questions = useMemo(() => storage.getQuestions(), [revision])
  const notes = useMemo(() => storage.getWrongNotes(), [revision])
  const [archive, setArchive] = useState(false)
  const scoped = notes.filter(note => Boolean(note.mastered) === archive)
  const masteredCount = notes.filter(note => note.mastered).length
  const { questionMap, missing, retry, loading } = useReviewQuestions(scoped.map(n => n.questionId), questions)
  const [moduleFilter, setModuleFilter] = useState('all')
  const [reasonFilter, setReasonFilter] = useState('all')

  const filtered = scoped.filter((note) => {
    const question = questionMap.get(note.questionId)
    if (!question) return false
    return (
      (moduleFilter === 'all' || question.moduleId === moduleFilter) &&
      (reasonFilter === 'all' || note.reasonTag === reasonFilter)
    )
  })
  const retrainNotes = filtered.filter((note) => !note.mastered && isPlayable(note.questionId))

  const saveNotes = (next: WrongNote[]) => {
    storage.saveWrongNotes(next)
    refresh()
  }

  const updateNote = (id: string, changes: Partial<WrongNote>) => {
    saveNotes(notes.map((note) => (note.id === id ? { ...note, ...changes } : note)))
  }

  const startRetrain = () => {
    if (!retrainNotes.length) return
    const ids = shuffle(retrainNotes.map((note) => note.questionId))
    const session = createPracticeSession('wrongbook', '错题重练', ids, 'wrongbook')
    storage.saveSession(session)
    navigate(`/practice/wrongbook?session=${session.id}`)
  }

  return (
    <div>
      <PageHeader
        title="错题本"
        description={`共收录 ${notes.length} 道错题，${notes.filter((note) => !note.mastered).length} 道待掌握。`}
        action={!archive && <Button disabled={!retrainNotes.length} onClick={startRetrain}>重练错题（{retrainNotes.length} 题）</Button>}
      />

      <div className="mb-4 flex gap-2" role="group" aria-label="错题状态">
        {[false, true].map(value => <Button key={String(value)} aria-pressed={archive === value} variant={archive === value ? 'default' : 'outline'} onClick={() => { setArchive(value); setModuleFilter('all'); setReasonFilter('all') }}>{value ? '已掌握归档' : '待掌握'} ({value ? masteredCount : notes.length - masteredCount})</Button>)}
      </div>
      <Card className="mb-5 shadow-none">
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2">
          <label className="text-xs text-stone-500">模块
            <select className="select-base mt-1.5 w-full" value={moduleFilter} onChange={(event) => setModuleFilter(event.target.value)}>
              <option value="all">全部模块</option>
              {modules.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-stone-500">错因标签
            <select className="select-base mt-1.5 w-full" value={reasonFilter} onChange={(event) => setReasonFilter(event.target.value)}>
              <option value="all">全部错因</option>
              {reasonOptions.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
            </select>
          </label>
        </CardContent>
      </Card>

      {missing.length > 0 && <p role="alert">{missing.length} 道错题暂时无法加载，作答记录仍保留。<Button onClick={retry} disabled={loading}>重试</Button></p>}
      {loading && scoped.length > 0 && <p role="status">正在加载错题…</p>}
      {!filtered.length ? (loading || missing.length ? null :
        <EmptyState
          title={scoped.length ? '当前筛选下没有错题' : archive ? '还没有已掌握的错题' : '没有待掌握的错题'}
          description={scoped.length ? '试试其他模块或错因。' : archive ? '标记已掌握后，题目会保存在这里，随时可以恢复。' : '新答错的题会出现在这里，也可以从已掌握归档中恢复。'}
          action={!archive && !scoped.length ? <Button onClick={() => navigate('/modules')}>去刷题</Button> : undefined}
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((note, index) => {
            const question = questionMap.get(note.questionId)!
            const module = modules.find((item) => item.id === question.moduleId)
            return (
              <Card key={note.id} className={cn(note.mastered && 'bg-stone-50/70 opacity-75')}>
                <CardContent className="p-5 sm:p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
                        <span>错题 {index + 1}</span><span>·</span><span>{module?.name}</span><span>·</span><span>{question.knowledgePoint}</span>
                        {note.mastered && <Badge className="bg-teal-50 text-teal-700">已掌握</Badge>}
                      </div>
                      <h2 className="mt-3 text-[16px] font-medium leading-7"><QuestionText html={question.stemHtml} text={question.stem} /></h2>
                      {(question.material || question.materialHtml) && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-paper p-3 text-sm leading-6 text-stone-600"><QuestionText html={question.materialHtml} text={question.material} /></p>}
                    </div>
                    <button className="shrink-0 rounded-md p-2 text-stone-300 hover:bg-red-50 hover:text-rust" aria-label="移除错题" onClick={() => saveNotes(notes.filter((item) => item.id !== note.id))}><Trash2 className="h-4 w-4" /></button>
                  </div>

                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    {question.options.map((option) => (
                      <div key={option.key} className={cn('rounded-lg border px-3 py-2.5 text-sm', option.key === question.answer ? 'border-teal-700/30 bg-teal-50 text-teal-800' : 'border-stone-100 text-stone-500')}>
                        <span className="mr-2 font-semibold">{option.key}</span><QuestionText html={option.html} text={option.text} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 rounded-lg bg-paper p-4 text-sm leading-7 text-stone-600"><span className="font-medium text-ink">解析：</span><QuestionText html={question.analysisHtml} text={question.analysis} /></div>

                  <div className="mt-5 flex flex-col gap-4 border-t border-stone-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mr-1 text-xs text-stone-400">错因</span>
                      {reasonOptions.map((reason) => (
                        <button key={reason} className={cn('rounded-full border px-3 py-1.5 text-xs transition', note.reasonTag === reason ? 'border-teal-700 bg-teal-50 text-teal-800' : 'border-stone-200 text-stone-500 hover:border-teal-700')} onClick={() => updateNote(note.id, { reasonTag: note.reasonTag === reason ? null : reason })}>{reason}</button>
                      ))}
                    </div>
                    <Button variant={note.mastered ? 'outline' : 'soft'} size="sm" onClick={() => updateNote(note.id, { mastered: !note.mastered })}><CheckCircle2 className="h-4 w-4" />{note.mastered ? '恢复到错题本' : '标记已掌握'}</Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
