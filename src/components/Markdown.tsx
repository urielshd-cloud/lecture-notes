import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';

/**
 * מציג Markdown עם נוסחאות KaTeX.
 * הבסיס מימין לשמאל; KaTeX וקוד מבודדים (unicode-bidi: isolate) כדי שנוסחאות
 * ומילים באנגלית לא ישברו את יישור השורה.
 */
export function Markdown({ text, className = 'prose-he' }: { text: string; className?: string }) {
  return (
    <div className={className} dir="rtl">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}>
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  );
}

/** מודלים כותבים לפעמים \( \) ו-\[ \] — ממירים לתחביר $ שה-remark-math מכיר */
export function normalizeMath(t: string) {
  return t
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `\n$$\n${m.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m.trim()}$`);
}

/** טקסט קצר בשורה אחת (פסקת תמלול) עם נוסחאות */
export function InlineMath({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
      components={{ p: ({ children }) => <span>{children}</span> }}
    >
      {normalizeMath(text)}
    </ReactMarkdown>
  );
}
