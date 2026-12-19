import layout from '../data/bank-layout.json'
import type { Question } from '../types'

type CatalogEntry = Pick<Question, 'id' | 'moduleId' | 'knowledgePoint'>
let catalog: Promise<CatalogEntry[]> | undefined
const base = `${import.meta.env.BASE_URL}question-bank/`
async function json<T>(file: string): Promise<T> {
  const response = await fetch(base + file)
  if (!response.ok) throw new Error('题库加载失败')
  return response.json()
}
export function getQuestionCatalog() {
  return catalog ??= json<CatalogEntry[]>('catalog.json').catch(error => { catalog = undefined; throw error })
}
export function bankModule(id: string) { return layout.modules.find(m => m.id === id) }
const excluded = new Set<string>(layout.modules.flatMap(m => m.excluded))
export const isPlayable = (id: string) => !excluded.has(id)
const pages = new Map<string, Promise<Question[]>>()
export async function getQuestionById(id: string) {
  const match = /^(.+)-(\d{4})$/.exec(id)
  if (!match) return
  const module = layout.modules.find(m => m.name === match[1])
  const n = Number(match[2]) - 1
  if (!module || n < 0 || n >= module.count) return
  const key = `${module.id}-${Math.floor(n / layout.chunkSize)}`
  let page = pages.get(key)
  if (!page) {
    page = json<Question[]>(`pages-v2/${key}.json`).catch(error => { pages.delete(key); throw error })
    pages.set(key, page)
    if (pages.size > 64) pages.delete(pages.keys().next().value!)
  }
  return (await page)[n % layout.chunkSize]
}
export async function getQuestionsByIds(ids: string[]) {
  return (await Promise.all(Array.from(new Set(ids), getQuestionById))).filter((q): q is Question => !!q)
}
export function warmQuestion(id?: string) {
  if (!id) return
  void getQuestionById(id).then(q => {
    if (!q) return
    const html = [q.stemHtml, q.materialHtml, ...q.options.map(o => o.html)].join(' ')
    for (const src of q.images ?? []) if (html.includes(src)) new Image().src = src
  }).catch(() => {})
}
export function toCatalogQuestion(entry: CatalogEntry): Question {
  return { ...entry, stem: '', options: [], answer: 'A', analysis: '', source: 'imported' }
}
