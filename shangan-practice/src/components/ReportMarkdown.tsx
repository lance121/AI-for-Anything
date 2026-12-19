import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export function ReportMarkdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
      components={{
        table: ({ node: _node, ...props }) => (
          <div className="markdown-table-scroll" role="region" aria-label="报告表格，可横向滚动" tabIndex={0}>
            <table {...props} />
          </div>
        ),
      }}
    >
      {content}
    </ReactMarkdown>
  )
}
