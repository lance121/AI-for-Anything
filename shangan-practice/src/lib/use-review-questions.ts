import { useEffect, useMemo, useState } from 'react'
import { getQuestionById } from './question-bank'
import type { Question } from '../types'

export function useReviewQuestions(ids: string[], local: Question[]) {
  const key = JSON.stringify(ids)
  const [attempt, setAttempt] = useState(0)
  const [data, setData] = useState<{ key: string; attempt: number; questions: Question[]; missing: string[] }>()
  useEffect(() => {
    let active = true
    const known = new Set(local.map(q => q.id))
    const wanted = [...new Set<string>(JSON.parse(key))].filter(id => !known.has(id))
    Promise.all(wanted.map(async id => ({ id, q: await getQuestionById(id).catch(() => undefined) }))).then(rows => {
      if (active) setData({ key, attempt, questions: rows.flatMap(r => r.q ? [r.q] : []), missing: rows.filter(r => !r.q).map(r => r.id) })
    })
    return () => { active = false }
  }, [key, attempt, local])
  const questionMap = useMemo(() => new Map([...local, ...(data?.key === key ? data.questions : [])].map(q => [q.id, q])), [local, data, key])
  return { questionMap, missing: data?.key === key ? data.missing : [], loading: data?.key !== key || data.attempt !== attempt, retry: () => setAttempt(n => n + 1) }
}
