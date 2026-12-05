import React, { useMemo } from 'react'
import katex from 'katex'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Safely renders Anki text containing basic safe HTML (<br>, <b>, <i>, <code>, <small>, <sub>, <sup>)
 * and LaTeX math delimiters: \[...\], \(...\), $$...$$, $...$
 */
function renderMathAndText(raw: string): string {
  // Preserve safe Anki tags before escaping
  const placeholders: string[] = []
  const keepTag = (match: string) => {
    const idx = placeholders.push(match) - 1
    return `\u0000TAG${idx}\u0000`
  }

  let working = raw
    .replace(/<br\s*\/?>/gi, keepTag)
    .replace(/<\/?(b|strong|i|em|u|code|pre|small|sub|sup|ul|ol|li)\b[^>]*>/gi, keepTag)

  // Render display math \[...\] and $$...$$
  const renderLatex = (expr: string, displayMode: boolean) => {
    try {
      const rendered = katex.renderToString(expr.trim(), {
        displayMode,
        throwOnError: false,
        strict: false
      })
      return keepTag(rendered)
    } catch {
      return escapeHtml(expr)
    }
  }

  working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => renderLatex(expr, true))
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => renderLatex(expr, true))
  working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr) => renderLatex(expr, false))
  working = working.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, expr) => renderLatex(expr, false))

  working = escapeHtml(working).replace(/\n/g, '<br />')

  working = working.replace(/\u0000TAG(\d+)\u0000/g, (_, idxStr) => placeholders[Number(idxStr)] || '')
  return working
}

export const MathText: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const html = useMemo(() => renderMathAndText(text || ''), [text])
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
}
