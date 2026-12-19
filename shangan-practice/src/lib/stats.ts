import type { AggregateStat, AnswerRecord, Module, Question, WrongNote } from '../types'
import { dateKey, startOfDay } from './utils'

function aggregate(
  records: AnswerRecord[],
  getId: (record: AnswerRecord) => string,
  getName: (record: AnswerRecord) => string,
) {
  const groups = new Map<string, { name: string; records: AnswerRecord[] }>()
  records.forEach((record) => {
    const id = getId(record)
    const current = groups.get(id) ?? { name: getName(record), records: [] }
    current.records.push(record)
    groups.set(id, current)
  })
  return Array.from(groups.entries()).map<AggregateStat>(([id, group]) => {
    const correctCount = group.records.filter((record) => record.correct).length
    const totalTime = group.records.reduce((sum, record) => sum + record.timeSpentSec, 0)
    return {
      id,
      name: group.name,
      count: group.records.length,
      correctCount,
      accuracy: group.records.length ? (correctCount / group.records.length) * 100 : 0,
      averageTime: group.records.length ? totalTime / group.records.length : 0,
    }
  })
}

export function getModuleStats(records: AnswerRecord[], modules: Module[]) {
  const names = new Map(modules.map((module) => [module.id, module.name]))
  const stats = aggregate(records, (record) => record.moduleId, (record) => names.get(record.moduleId) ?? '未知模块')
  const statMap = new Map(stats.map((stat) => [stat.id, stat]))
  return modules.map(
    (module) =>
      statMap.get(module.id) ?? {
        id: module.id,
        name: module.name,
        count: 0,
        correctCount: 0,
        accuracy: 0,
        averageTime: 0,
      },
  )
}

export function getKnowledgeStats(records: AnswerRecord[], moduleId?: string) {
  const scoped = moduleId ? records.filter((record) => record.moduleId === moduleId) : records
  return aggregate(
    scoped,
    (record) => `${record.moduleId}::${record.knowledgePoint}`,
    (record) => record.knowledgePoint,
  )
}

export function getWeakPoints(records: AnswerRecord[]) {
  return getKnowledgeStats(records)
    .filter((stat) => stat.count >= 5 && stat.accuracy < 60)
    .map((stat) => ({ ...stat, score: (60 - stat.accuracy) * stat.count }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
}

export function getOverallStats(records: AnswerRecord[]) {
  const correct = records.filter((record) => record.correct).length
  return {
    count: records.length,
    accuracy: records.length ? (correct / records.length) * 100 : 0,
    averageTime: records.length
      ? records.reduce((sum, record) => sum + record.timeSpentSec, 0) / records.length
      : 0,
  }
}

export function getStreak(records: AnswerRecord[]) {
  if (!records.length) return 0
  const activeDays = new Set(records.map((record) => dateKey(record.timestamp)))
  const today = startOfDay()
  const yesterday = today - 24 * 60 * 60 * 1000
  let cursor = activeDays.has(dateKey(today)) ? today : yesterday
  if (!activeDays.has(dateKey(cursor))) return 0
  let streak = 0
  while (activeDays.has(dateKey(cursor))) {
    streak += 1
    cursor -= 24 * 60 * 60 * 1000
  }
  return streak
}

export function getDailyCounts(records: AnswerRecord[], days = 14) {
  const today = startOfDay()
  return Array.from({ length: days }, (_, index) => {
    const timestamp = today - (days - index - 1) * 24 * 60 * 60 * 1000
    const key = dateKey(timestamp)
    return {
      key,
      label: `${new Date(timestamp).getMonth() + 1}/${new Date(timestamp).getDate()}`,
      count: records.filter((record) => dateKey(record.timestamp) === key).length,
    }
  })
}

export function getUniqueProgress(records: AnswerRecord[], questions: Question[], moduleId: string) {
  const total = questions.filter((question) => question.moduleId === moduleId).length
  const attempted = new Set(
    records.filter((record) => record.moduleId === moduleId).map((record) => record.questionId),
  ).size
  return { total, attempted, percent: total ? Math.min(100, (attempted / total) * 100) : 0 }
}

export function buildReportSnapshot(
  records: AnswerRecord[],
  modules: Module[],
  wrongNotes: WrongNote[],
  questions: Question[],
) {
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000
  const recent = records.filter((record) => record.timestamp >= since)
  const moduleStats = getModuleStats(recent, modules).map((module) => ({
    module: module.name,
    count: module.count,
    accuracy: Math.round(module.accuracy),
    averageTimeSec: Math.round(module.averageTime),
    knowledgePoints: getKnowledgeStats(recent, module.id).map((point) => ({
      name: point.name,
      count: point.count,
      accuracy: Math.round(point.accuracy),
      averageTimeSec: Math.round(point.averageTime),
    })),
  }))
  const questionMap = new Map(questions.map((question) => [question.id, question]))
  const reasonDistribution = wrongNotes.filter((note) => note.createdAt >= since).reduce<Record<string, Record<string, number>>>((result, note) => {
    if (!note.reasonTag) return result
    const moduleId = questionMap.get(note.questionId)?.moduleId ?? 'unknown'
    result[moduleId] ??= {}
    result[moduleId][note.reasonTag] = (result[moduleId][note.reasonTag] ?? 0) + 1
    return result
  }, {})
  return {
    meta: {
      generatedAt: Date.now(),
      period: '近7天',
      totalAnswerCount: records.length,
      recentAnswerCount: recent.length,
    },
    modules: moduleStats,
    wrongReasonDistribution: reasonDistribution,
  }
}
