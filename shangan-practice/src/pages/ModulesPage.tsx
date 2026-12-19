import { ArrowRight, BarChart3, BookOpen, BrainCircuit, Calculator, Lightbulb, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '../components/PageHeader'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { Dialog } from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Progress } from '../components/ui/progress'
import { useAppData } from '../context/AppDataContext'
import { createPracticeSession } from '../lib/practice'
import { getModuleStats } from '../lib/stats'
import { storage } from '../lib/storage'
import { bankModule, warmQuestion, isPlayable } from '../lib/question-bank'
import { createId, formatPercent, shuffle } from '../lib/utils'
import type { Module } from '../types'

export function ModulesPage() {
  const navigate = useNavigate()
  const { revision, refresh } = useAppData()
  const modules = useMemo(() => storage.getModules(), [revision])
  const [message, setMessage] = useState('')
  const questions = useMemo(() => storage.getQuestions(), [revision])
  const records = useMemo(() => storage.getAnswers(), [revision])
  const statsMap = new Map(getModuleStats(records, modules).map((stat) => [stat.id, stat]))
  const [selectedModule, setSelectedModule] = useState<Module | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [moduleName, setModuleName] = useState('')

  const choices = useMemo(() => {
    if (!selectedModule) return { ordered: [], random: [] }
    const bank = bankModule(selectedModule.id)
    const bankIds = Array.from({ length: bank?.count ?? 0 }, (_, i) => bank!.name + '-' + String(i + 1).padStart(4, '0'))
    const ordered = Array.from(new Set([...bankIds.filter(isPlayable), ...questions.filter(q => q.moduleId === selectedModule.id).map(q => q.id)]))
    return { ordered, random: shuffle(ordered.slice()).slice(0, 20) }
  }, [selectedModule, questions])
  useEffect(() => { warmQuestion(choices.ordered[0]); warmQuestion(choices.random[0]) }, [choices])

  const startPractice = (count?: number) => {
    if (!selectedModule) return
    const questionIds = count ? choices.random.slice(0, count) : choices.ordered
    if (!questionIds.length) return
    const title = count ? `${selectedModule.name} · 快速练习` : `${selectedModule.name} · 顺序练习`
    const session = createPracticeSession(selectedModule.id, title, questionIds)
    storage.saveSession(session)
    navigate(`/practice/${selectedModule.id}?session=${session.id}`)
  }

  const createModule = () => {
    const name = moduleName.trim()
    if (!name) return
    const next = [
      ...modules,
      { id: createId('module'), name, builtin: false, order: Math.max(...modules.map((item) => item.order), 0) + 1 },
    ]
    storage.saveModules(next)
    setModuleName('')
    setCreateOpen(false)
    refresh()
  }

  const moduleIcons = {
    verbal: BookOpen,
    quantity: Calculator,
    reasoning: BrainCircuit,
    'data-analysis': BarChart3,
    'common-sense': Lightbulb,
  }

  const removeModule = (module: Module) => {
    const questionCount = questions.filter((question) => question.moduleId === module.id).length
    if (questionCount > 0) {
      setMessage('模块内已有题目，暂不能删除。')
      return
    }
    storage.saveModules(modules.filter((item) => item.id !== module.id))
    refresh()
  }

  return (
    <div>
      <PageHeader
        title="选择练习模块"
        description="从一个模块开始，完成后会自动记录正确率与知识点表现。"
        action={<Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" /><span className="hidden sm:inline">新建模块</span></Button>}
      />
      {message && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{message}</div>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {modules.map((module) => {
          const stat = statsMap.get(module.id)!
          const bank = bankModule(module.id)
          const total = (bank ? bank.count - bank.excluded.length : 0) + questions.filter(q => q.moduleId === module.id).length
          const attempted = new Set(records.filter(r => r.moduleId === module.id).map(r => r.questionId)).size
          const progress = { total, attempted, percent: total ? Math.min(100, attempted * 100 / total) : 0 }
          const weak = stat.count > 0 && stat.accuracy < 60
          const ModuleIcon = moduleIcons[module.id as keyof typeof moduleIcons] ?? BookOpen
          return (
            <Card
              key={module.id}
              className="group relative transition duration-150 hover:-translate-y-0.5 hover:border-teal-700/40 hover:shadow-lg"
            >
              <CardContent className="p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700 transition-colors group-hover:bg-teal-700 group-hover:text-white"><ModuleIcon className="h-5 w-5" /></span>
                    <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-semibold text-ink">{module.name}</h2>
                      {weak && <Badge className="bg-red-50 text-rust">薄弱</Badge>}
                    </div>
                    <p className="mt-2 text-xs text-stone-400">{module.builtin ? '内置模块' : '自定义模块'}</p>
                    </div>
                  </div>
                  {!module.builtin && (
                    <button
                      className="rounded-md p-2 text-stone-300 hover:bg-red-50 hover:text-rust"
                      aria-label={`删除${module.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        removeModule(module)
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="mt-6 grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-xs text-stone-400">题量</div>
                    <div className="mt-1 font-medium">{progress.total} 题</div>
                  </div>
                  <div>
                    <div className="text-xs text-stone-400">我的正确率</div>
                    <div className="mt-1 font-medium">{stat.count ? formatPercent(stat.accuracy) : '未开始'}</div>
                  </div>
                </div>
                <div className="mt-5">
                  <div className="mb-2 flex justify-between text-[11px] text-stone-400">
                    <span>练习进度</span><span>{progress.attempted}/{progress.total}</span>
                  </div>
                  <Progress value={progress.percent} />
                </div>
                {!progress.total && <div className="mt-4 text-xs text-stone-400">暂无题目，等待后续导入</div>}
                {progress.total > 0 && <button type="button" className="mt-5 flex w-full items-center justify-between border-t border-stone-100 pt-4 text-left text-xs font-medium text-teal-700 outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2" onClick={() => setSelectedModule(module)}>
                  <span>选择练习方式</span><ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </button>}
              </CardContent>
            </Card>
          )
        })}
      </div>

      <Dialog open={Boolean(selectedModule)} onOpenChange={(open) => !open && setSelectedModule(null)} title={selectedModule?.name ?? ''} description="选择本次练习方式">
        <div className="space-y-3">
          <button className="w-full rounded-lg border border-stone-200 p-4 text-left transition hover:border-teal-700 hover:bg-teal-50" onClick={() => startPractice()}>
            <div className="font-medium">顺序刷题</div><div className="mt-1 text-xs text-stone-400">完成模块内全部题目</div>
          </button>
          <button className="w-full rounded-lg border border-stone-200 p-4 text-left transition hover:border-teal-700 hover:bg-teal-50" onClick={() => startPractice(10)}>
            <div className="font-medium">快速练习 · 10 题</div><div className="mt-1 text-xs text-stone-400">随机抽题，适合碎片时间</div>
          </button>
          <button className="w-full rounded-lg border border-stone-200 p-4 text-left transition hover:border-teal-700 hover:bg-teal-50" onClick={() => startPractice(20)}>
            <div className="font-medium">快速练习 · 20 题</div><div className="mt-1 text-xs text-stone-400">题量不足时使用模块全部题目</div>
          </button>
        </div>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen} title="新建自定义模块" description="模块创建后可参与刷题、统计与错题筛选。">
        <Input autoFocus value={moduleName} maxLength={24} placeholder="例如：申论素材积累" onChange={(event) => setModuleName(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && createModule()} />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
          <Button disabled={!moduleName.trim()} onClick={createModule}>创建模块</Button>
        </div>
      </Dialog>
    </div>
  )
}
