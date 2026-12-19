import type { Module } from '../types'

export const builtinModules: Module[] = [
  { id: 'verbal', name: '言语理解与表达', builtin: true, order: 1 },
  { id: 'quantity', name: '数量关系', builtin: true, order: 2 },
  { id: 'reasoning', name: '判断推理', builtin: true, order: 3 },
  { id: 'data-analysis', name: '资料分析', builtin: true, order: 4 },
  { id: 'common-sense', name: '常识判断', builtin: true, order: 5 },
]
