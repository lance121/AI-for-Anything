import { showcase, storagePrefix } from './showcase'
import { storage } from './storage'
import questionsJson from '../data/questions.json'
import type { AnswerRecord, AIReport, Question, WrongNote } from '../types'

const seedVersion = 'v3'
const markerKey = storagePrefix + 'seedVersion'
const modules = ['reasoning', 'quantity', 'verbal', 'common-sense', 'data-analysis'] as const
const moduleQuestionIds: Record<(typeof modules)[number], string[]> = Object.fromEntries(
  modules.map((moduleId) => [moduleId, (questionsJson as unknown as Question[]).filter((question) => question.moduleId === moduleId).map((question) => question.id)]),
) as Record<(typeof modules)[number], string[]>
const questionMap = new Map((questionsJson as unknown as Question[]).map((question) => [question.id, question]))
const now = Date.now()
const day = 24 * 60 * 60 * 1000

const answers: AnswerRecord[] = Array.from({ length: 61 }, (_, index) => {
  const initialVerbalSet = index < 12
  const moduleId = initialVerbalSet ? 'verbal' : modules[(index - 12) % modules.length]
  const questionIndex = initialVerbalSet
    ? 0
    : moduleId === 'verbal'
      ? 5 + Math.floor((index - 12) / modules.length) % 5
      : Math.floor((index - 12) / modules.length)
  const questionId = index === 59 ? '言语理解-1878' : moduleQuestionIds[moduleId][questionIndex % moduleQuestionIds[moduleId].length]
  const question = questionMap.get(questionId)
  const correct = initialVerbalSet ? index % 3 === 0 : index !== 59 && index % 4 !== 0

  return {
    id: `showcase-answer-${index + 1}`,
    questionId,
    moduleId,
    knowledgePoint: question?.knowledgePoint ?? '语句表达 / 主旨概括',
    selected: index === 59 ? 'B' : correct ? question?.answer ?? 'A' : question?.answer === 'A' ? 'B' : 'A',
    correct,
    timeSpentSec: 14 + index % 23,
    timestamp: now - (index % 7) * day - index * 60_000,
  }
})

const wrongNotes: WrongNote[] = Array.from(
  new Map(
    answers.filter((answer) => !answer.correct).map((answer, index) => [answer.questionId, {
      id: `showcase-wrong-${index + 1}`,
      questionId: answer.questionId,
      reasonTag: (['粗心', '知识点不会', '题型不熟'] as const)[index % 3],
      mastered: false,
      createdAt: answer.timestamp,
    }]),
  ).values(),
)

const reportContent = `# AI 学情报告 + 薄弱点练习推荐

## 1. 整体表现
累计作答 61 题，答对 39 题，综合正确率约 64%，覆盖行测五大模块。数量关系正确率 80%，言语理解约 50%；资料分析约 67%。模块间表现有差异，建议结合后续练习持续观察。

## 2. 最明显的薄弱点
- **逻辑填空（言语理解）**：12 题答对 4 题，正确率约 33%，是当前最明显的薄弱点。
- **语句表达（言语理解）**：本组仅 1 题且答错，样本量不足，先作为待验证项，不宜据此下定论。
- **其他模块**：数量关系约 80%，资料分析约 67%，判断推理和常识判断约 70%。建议在补强言语的同时保持各模块练习。

## 3. 针对性练习推荐
先做 10 道逻辑填空基础题，复盘搭配、语境和逻辑关系；再做 10 道混合题检验迁移。语句表达先补做 5—10 道题，再判断是否属于稳定短板。每道错题记录排除理由和关键提示词。

## 4. 下周行动计划
前 3 天每天练 10 道逻辑填空并复盘；第 4 天完成语句表达小样本摸底；第 5—6 天交替练习判断推理、数量关系与资料分析；第 7 天做一组混合练习，比较正确率与平均耗时后调整计划。

> 这是演示用示例报告，供界面展示，不代表真实模型诊断。`

const reportSnapshot = JSON.stringify({
  demo: true,
  totalAnswers: answers.length,
  correctAnswers: answers.filter((answer) => answer.correct).length,
  moduleAccuracy: {
    verbal: '50%',
    quantity: '80%',
    reasoning: '70%',
    commonSense: '70%',
    dataAnalysis: '约67%',
  },
  weakPoints: [{ knowledgePoint: '逻辑填空', count: 12, correct: 4, accuracy: '约33%' }],
}, null, 2)

const reports: AIReport[] = [{
  id: 'showcase-report-v1',
  createdAt: now - 60_000,
  statsSnapshot: reportSnapshot,
  content: reportContent,
  source: 'demo',
}]

export function seedShowcaseDemoData() {
  if (!showcase || localStorage.getItem(markerKey) === seedVersion) return
  storage.saveAnswers(answers)
  storage.saveWrongNotes(wrongNotes)
  storage.saveReports(reports)
  localStorage.setItem(markerKey, seedVersion)
}
