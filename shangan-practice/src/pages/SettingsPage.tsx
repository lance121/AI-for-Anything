import { Eye, EyeOff, KeyRound, Save, ShieldAlert, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PageHeader } from '../components/PageHeader'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { useAppData } from '../context/AppDataContext'
import { storage } from '../lib/storage'
import { normalizeBaseUrl } from '../lib/llm'

export function SettingsPage() {
  const { revision, refresh } = useAppData()
  const initial = useMemo(() => storage.getSettings(), [revision])
  const [apiKey, setApiKey] = useState(initial.apiKey)
  const [baseURL, setBaseURL] = useState(initial.baseURL)
  const [model, setModel] = useState(initial.model)
  const [showKey, setShowKey] = useState(false)
  const [feedback, setFeedback] = useState('')

  const save = () => {
    try {
      const address = normalizeBaseUrl(baseURL)
      storage.saveSettings({ apiKey: apiKey.trim(), baseURL: address, model: model.trim() })
      setBaseURL(address)
      setFeedback('已保存')
      refresh()
    } catch (error) {
      setFeedback(error instanceof TypeError ? '请填写完整的模型地址，例如 https://api.deepseek.com' : String(error))
    }
  }

  const clearKey = () => {
    storage.saveSettings({ ...initial, apiKey: '' })
    setApiKey('')
    setFeedback('已清除本机 Key')
    refresh()
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="AI 设置" description="使用自己的 API Key 生成学情报告。" />
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-teal-700" /><h2 className="font-semibold">模型服务</h2></div>
        </CardHeader>
        <CardContent className="space-y-5 pt-5" onChange={() => setFeedback('')}>
          <label className="block text-sm font-medium">模型 API 基础 URI
            <Input className="mt-2" value={baseURL} placeholder="https://api.deepseek.com" onChange={(event) => {
              setBaseURL(event.target.value)
              setApiKey('')
            }} />
            <span className="mt-1.5 block text-xs font-normal leading-5 text-stone-500">系统会自动追加 /chat/completions。修改地址后请重新填写 Key。</span>
          </label>
          <label className="block text-sm font-medium">模型名称
            <Input className="mt-2" value={model} placeholder="deepseek-flash" onChange={(event) => setModel(event.target.value)} />
          </label>
          <label className="block text-sm font-medium">API Key
            <div className="relative mt-2">
              <Input type={showKey ? 'text' : 'password'} value={apiKey} autoComplete="off" spellCheck={false} placeholder="sk-..." className="pr-11" onChange={(event) => setApiKey(event.target.value)} />
              <button className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-md text-stone-400 hover:bg-stone-100" aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
            </div>
          </label>
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-stone-100 pt-5">
            {initial.apiKey && <Button variant="outline" onClick={clearKey}><Trash2 className="h-4 w-4" />清除本机 Key</Button>}
            <span role="status" className="text-sm text-teal-700">{feedback}</span>
            <Button disabled={!apiKey.trim() || !baseURL.trim() || !model.trim()} onClick={save}><Save className="h-4 w-4" />保存设置</Button>
          </div>
        </CardContent>
      </Card>
      <div className="mt-5 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p>设置保存在当前浏览器。生成报告时，浏览器会直接向所填地址发送 API Key 和汇总统计，模型服务商可能按用量收费。</p>
          <p className="mt-2">请使用可信服务。模型需要支持 Chat Completions，服务需要允许浏览器跨域请求。</p>
        </div>
      </div>
    </div>
  )
}
