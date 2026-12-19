export type OptionKey = 'A' | 'B' | 'C' | 'D'

export interface Module {
  id: string
  name: string
  builtin: boolean
  order: number
}

export interface Question {
  id: string
  moduleId: string
  knowledgePoint: string
  stem: string
  stemHtml?: string
  material?: string
  materialHtml?: string
  category?: string
  images?: string[]
  options: { key: OptionKey; text: string; html?: string }[]
  answer: OptionKey
  analysis: string
  analysisHtml?: string
  difficulty?: 1 | 2 | 3 | 4 | 5
  source: 'builtin' | 'imported'
}

export interface AnswerRecord {
  id: string
  questionId: string
  moduleId: string
  knowledgePoint: string
  selected: OptionKey
  correct: boolean
  timeSpentSec: number
  timestamp: number
}

export type WrongReason = '粗心' | '知识点不会' | '题型不熟' | null

export interface WrongNote {
  id: string
  questionId: string
  reasonTag: WrongReason
  mastered: boolean
  createdAt: number
}

export interface AIReport {
  id: string
  createdAt: number
  statsSnapshot: string
  content: string
  source?: 'demo' | 'ai'
}

export interface Settings {
  apiKey: string
  baseURL: string
  model: string
}

export interface SessionAnswer {
  questionId: string
  selected: OptionKey
  correct: boolean
  timeSpentSec: number
}

export interface PracticeSession {
  id: string
  moduleId: string
  title: string
  questionIds: string[]
  answers: SessionAnswer[]
  startedAt: number
  completedAt: number | null
  kind: 'module' | 'wrongbook' | 'targeted'
}

export interface AggregateStat {
  id: string
  name: string
  count: number
  correctCount: number
  accuracy: number
  averageTime: number
}
