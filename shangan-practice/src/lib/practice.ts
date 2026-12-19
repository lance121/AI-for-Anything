import type { AnswerRecord, Module, PracticeSession, Question } from '../types'
import { createId, shuffle } from './utils'
import { getKnowledgeStats, getWeakPoints } from './stats'

export function createPracticeSession(
  moduleId: string,
  title: string,
  questionIds: string[],
  kind: PracticeSession['kind'] = 'module',
): PracticeSession {
  return {
    id: createId('session'),
    moduleId,
    title,
    questionIds,
    answers: [],
    startedAt: Date.now(),
    completedAt: null,
    kind,
  }
}

export function selectModuleQuestions(questions: Question[], moduleId: string, count?: number) {
  const scoped = questions.filter((question) => question.moduleId === moduleId)
  return count ? shuffle(scoped).slice(0, count).map((question) => question.id) : scoped.map((question) => question.id)
}

export function buildTargetQuestionIds(
  questions: Question[],
  records: AnswerRecord[],
  modules: Module[],
  count = 15,
) {
  const recentThreshold = Date.now() - 7 * 24 * 60 * 60 * 1000
  const recentlyCorrect = new Set(
    records
      .filter((record) => record.correct && record.timestamp >= recentThreshold)
      .map((record) => record.questionId),
  )
  let weakPoints = getWeakPoints(records)
  if (!weakPoints.length) {
    weakPoints = getKnowledgeStats(records)
      .filter((stat) => stat.count > 0)
      .sort((a, b) => a.accuracy - b.accuracy || b.count - a.count)
      .slice(0, 3)
      .map((stat) => ({ ...stat, score: 0 }))
  }
  const weakKeys = new Set(weakPoints.map((point) => point.id))
  const weakModuleIds = new Set(weakPoints.map((point) => point.id.split('::')[0]))
  if (!weakModuleIds.size) {
    modules.slice(0, 2).forEach((module) => weakModuleIds.add(module.id))
  }
  const selected: Question[] = []
  const add = (pool: Question[]) => {
    shuffle(pool).forEach((question) => {
      if (selected.length < count && !selected.some((item) => item.id === question.id)) selected.push(question)
    })
  }
  add(
    questions.filter(
      (question) =>
        weakKeys.has(`${question.moduleId}::${question.knowledgePoint}`) && !recentlyCorrect.has(question.id),
    ),
  )
  add(
    questions.filter(
      (question) => weakModuleIds.has(question.moduleId) && !recentlyCorrect.has(question.id),
    ),
  )
  add(questions.filter((question) => !recentlyCorrect.has(question.id)))
  add(questions)
  return shuffle(selected).slice(0, count).map((question) => question.id)
}
