import { storagePrefix } from './showcase'
import questionsJson from '../data/questions.json'
import { builtinModules } from '../data/modules'
import type {
  AIReport,
  AnswerRecord,
  Module,
  PracticeSession,
  Question,
  Settings,
  WrongNote,
} from '../types'

const keys = {
  modules: storagePrefix + 'modules',
  importedQuestions: storagePrefix + 'importedQuestions',
  answers: storagePrefix + 'answers',
  wrongNotes: storagePrefix + 'wrongNotes',
  reports: storagePrefix + 'reports',
  settings: storagePrefix + 'settings',
  sessions: storagePrefix + 'sessions',
  lastCompletedSession: storagePrefix + 'lastCompletedSession',
} as const

const defaultSettings: Settings = {
  apiKey: '',
  baseURL: 'https://api.deepseek.com',
  model: 'deepseek-flash',
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value))
}

function ensureModules() {
  const stored = read<Module[]>(keys.modules, [])
  const custom = stored.filter((item) => !item.builtin)
  const modules = [...builtinModules, ...custom].sort((a, b) => a.order - b.order)
  write(keys.modules, modules)
  return modules
}

export const storage = {
  getModules: ensureModules,
  saveModules(modules: Module[]) {
    write(keys.modules, modules)
  },
  getQuestions(): Question[] {
    const builtin = questionsJson as unknown as Question[]
    return [...builtin, ...read<Question[]>(keys.importedQuestions, [])]
  },
  getImportedQuestions() {
    return read<Question[]>(keys.importedQuestions, [])
  },
  saveImportedQuestions(questions: Question[]) {
    write(keys.importedQuestions, questions)
  },
  getAnswers() {
    return read<AnswerRecord[]>(keys.answers, [])
  },
  saveAnswers(records: AnswerRecord[]) {
    write(keys.answers, records)
  },
  addAnswer(record: AnswerRecord) {
    write(keys.answers, [...this.getAnswers(), record])
  },
  getWrongNotes() {
    return read<WrongNote[]>(keys.wrongNotes, [])
  },
  saveWrongNotes(notes: WrongNote[]) {
    write(keys.wrongNotes, notes)
  },
  getReports() {
    return read<AIReport[]>(keys.reports, []).sort((a, b) => b.createdAt - a.createdAt)
  },
  saveReports(reports: AIReport[]) {
    write(keys.reports, reports)
  },
  getSettings() {
    return { ...defaultSettings, ...read<Partial<Settings>>(keys.settings, {}) }
  },
  saveSettings(settings: Settings) {
    write(keys.settings, settings)
  },
  getSessions() {
    return read<PracticeSession[]>(keys.sessions, [])
  },
  getSession(id: string) {
    return this.getSessions().find((session) => session.id === id)
  },
  saveSession(session: PracticeSession) {
    const sessions = this.getSessions()
    const next = sessions.some((item) => item.id === session.id)
      ? sessions.map((item) => (item.id === session.id ? session : item))
      : [...sessions, session]
    write(keys.sessions, next.slice(-20))
  },
  setLastCompletedSession(id: string) {
    localStorage.setItem(keys.lastCompletedSession, id)
  },
  getLastCompletedSession() {
    return localStorage.getItem(keys.lastCompletedSession)
  },
}
