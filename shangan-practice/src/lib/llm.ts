import type { Settings } from '../types'

export function normalizeBaseUrl(value: string) {
  const url = new URL(value.trim())
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('远程模型服务需要 HTTPS 地址。')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('请填写不带账号、密码或参数的模型基础地址。')
  }
  return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
}

export class LLMProvider {
  constructor(private settings: Settings) {}

  async generateReport(statsSnapshot: string) {
    const { apiKey, baseURL, model } = this.settings
    if (!apiKey.trim()) throw new Error('请先在 AI 设置中填写自己的 API Key。')
    const base = normalizeBaseUrl(baseURL)
    const response = await fetch(base + '/chat/completions', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey.trim() },
      body: JSON.stringify({
        model,
        ...(new URL(base).hostname === 'api.deepseek.com' ? { thinking: { type: 'disabled' } } : {}),
        messages: [
          { role: 'system', content: '根据行测作答统计生成 Markdown 学情报告，包括薄弱点证据、练习推荐和下周计划。样本不足时明确说明。' },
          { role: 'user', content: statsSnapshot },
        ],
      }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const message = typeof data.error === 'string' ? data.error : data.error?.message
      throw new Error(message || '请求失败，状态码 ' + response.status)
    }
    const content = data.choices?.[0]?.message?.content?.trim()
    if (!content) throw new Error('模型未返回有效内容，请稍后重试')
    return content as string
  }
}
