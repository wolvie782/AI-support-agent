import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';

/**
 * Model output is rendered as markdown, which makes it an injection surface:
 * an assistant can be talked into emitting raw HTML, and a knowledge base
 * article could contain some by accident. Everything goes through
 * rehype-sanitize against an allowlist, so an `<img onerror=...>` or a
 * `javascript:` link is stripped rather than rendered.
 *
 * react-markdown does not enable dangerouslySetInnerHTML, but the sanitiser
 * stays because the safe default is one prop away from being turned off.
 */
const schema = {
  ...defaultSchema,
  tagNames: [
    'p',
    'br',
    'strong',
    'em',
    'del',
    'code',
    'pre',
    'blockquote',
    'ul',
    'ol',
    'li',
    'a',
    'h1',
    'h2',
    'h3',
    'h4',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'hr',
  ],
  attributes: {
    ...defaultSchema.attributes,
    a: [['href'], ['title']],
    code: [['className']],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto'],
  },
};

export const Markdown = memo(function Markdown({ children }: { children: string }) {
  return (
    <div
      className={[
        'text-[0.9375rem] leading-relaxed',
        '[&>*+*]:mt-3',
        '[&_p]:text-ink',
        '[&_strong]:font-semibold [&_strong]:text-ink',
        '[&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5',
        '[&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5',
        '[&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold',
        '[&_h3]:text-sm [&_h3]:font-semibold',
        '[&_code]:rounded [&_code]:bg-surface-raised [&_code]:px-1.5 [&_code]:py-0.5',
        '[&_code]:font-mono [&_code]:text-[0.8125rem]',
        '[&_pre]:overflow-x-auto [&_pre]:rounded-[--radius-field] [&_pre]:bg-surface-raised [&_pre]:p-3',
        '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
        '[&_blockquote]:border-l-2 [&_blockquote]:border-border-strong [&_blockquote]:pl-3 [&_blockquote]:text-ink-muted',
        '[&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2',
        '[&_table]:w-full [&_table]:text-sm [&_th]:border-b [&_th]:py-1.5 [&_th]:text-left',
        '[&_td]:border-b [&_td]:border-border-subtle [&_td]:py-1.5',
      ].join(' ')}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        components={{
          a: ({ children: linkText, ...props }) => (
            // Untrusted destinations, so the new tab gets no handle back to
            // this page and no referrer.
            <a {...props} target="_blank" rel="noopener noreferrer nofollow">
              {linkText}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});
