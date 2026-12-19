import { useMemo } from 'react'

export function QuestionText({ html, text }: { html?: string; text?: string }) {
  return useMemo(() => {
    if (!html) return text ?? ''
    const doc = document.createElement('template')
    doc.innerHTML = html
    function render(node: Node, key: number): React.ReactNode {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent
      if (!(node instanceof Element)) return null
      const tag = node.tagName.toLowerCase()
      if (tag === 'img') {
        const src = node.getAttribute('src') ?? ''
        return /^\/question-bank\/assets\/[^?#:]+\.(webp|png|jpe?g|gif)$/i.test(src) ? <img key={key} src={src} alt={node.getAttribute('flag') === 'tex' ? '公式' : '配图'} loading="lazy" className="inline-block max-w-full align-middle" /> : null
      }
      if (tag === 'br') return <br key={key} />
      if (tag === 'script' || tag === 'style') return null
      return <span key={key} className={tag === 'p' ? 'block' : tag === 'u' ? 'underline' : undefined}>{Array.from(node.childNodes, render)}</span>
    }
    return Array.from(doc.content.childNodes, render)
  }, [html, text])
}
