import { Fragment, useState, type ReactNode } from 'react';
import { Check, Code2, Copy } from 'lucide-react';
import { eventBus } from '@/core/events';
import { openExternalUrlIpc } from '../services/antigravity-ipc';
import styles from './AntigravityPanel.module.scss';

interface CodeBlockProps {
  code: string;
  language: string;
  onCopy: (text: string, label: string) => void;
}

function CodeBlock({ code, language, onCopy }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    onCopy(code, 'Kode');
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleInsert = () => {
    eventBus.emit('editor:insertText', { text: code });
  };

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <span className={styles.codeLang}>{language || 'text'}</span>
        <div className={styles.codeActions}>
          <button
            type="button"
            className={styles.codeActionBtn}
            title="Sisipkan kode ke kursor Editor aktif"
            onClick={handleInsert}
          >
            <Code2 size={11} />
            <span>Sisipkan</span>
          </button>
          <button
            type="button"
            className={styles.codeActionBtn}
            title="Salin blok kode"
            onClick={handleCopy}
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
            <span>{copied ? 'Disalin' : 'Salin'}</span>
          </button>
        </div>
      </div>
      <pre className={styles.codePre}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches: `code`, **bold**, *italic*, [label](url)
  const tokenRe =
    /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\((https?:\/\/[^)\s]+|file:\/\/[^)\s]+)\))/g;
  let lastIndex = 0;
  let key = 0;

  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      nodes.push(text.slice(lastIndex, idx));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`ic-${key++}`} className={styles.inlineCode}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`b-${key++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={`i-${key++}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1] ?? '';
        const href = linkMatch[2] ?? '';
        if (href.startsWith('file://')) {
          const cleanPath = decodeURIComponent(href.replace(/^file:\/\//, '').split('#')[0] ?? '');
          nodes.push(
            <button
              key={`fl-${key++}`}
              type="button"
              className={styles.inlineFileLink}
              onClick={() => eventBus.emit('file:openRequested', { path: cleanPath })}
            >
              {label}
            </button>,
          );
        } else {
          nodes.push(
            <a
              key={`a-${key++}`}
              href={href}
              target="_blank"
              rel="noreferrer"
              className={styles.mdLink}
              onClick={(e) => {
                if (/^https?:\/\//i.test(href)) {
                  e.preventDefault();
                  void openExternalUrlIpc(href);
                }
              }}
            >
              {label}
            </a>,
          );
        }
      }
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

interface MarkdownContentProps {
  text: string;
  onCopy: (text: string, label: string) => void;
}

export function MarkdownContent({ text, onCopy }: MarkdownContentProps) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let bKey = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code block
    const fence = /^```([\w-]*)\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push(
        <CodeBlock
          key={`cb-${bKey++}`}
          code={codeLines.join('\n')}
          language={lang}
          onCopy={onCopy}
        />,
      );
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const content = renderInline(heading[2] ?? '');
      if (level === 1) blocks.push(<h3 key={`h-${bKey++}`} className={styles.mdH1}>{content}</h3>);
      else if (level === 2) blocks.push(<h4 key={`h-${bKey++}`} className={styles.mdH2}>{content}</h4>);
      else blocks.push(<h5 key={`h-${bKey++}`} className={styles.mdH3}>{content}</h5>);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`hr-${bKey++}`} className={styles.mdHr} />);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={`bq-${bKey++}`} className={styles.mdQuote}>
          {renderInline(quoteLines.join(' '))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${bKey++}`} className={styles.mdList}>
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${bKey++}`} className={styles.mdList}>
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !(lines[i] ?? '').trim().startsWith('```') &&
      !/^(#{1,4})\s+/.test(lines[i] ?? '') &&
      !/^\s*[-*+]\s+/.test(lines[i] ?? '') &&
      !/^\s*\d+\.\s+/.test(lines[i] ?? '') &&
      !(lines[i] ?? '').trim().startsWith('>')
    ) {
      paraLines.push(lines[i] ?? '');
      i += 1;
    }
    blocks.push(
      <p key={`p-${bKey++}`} className={styles.mdPara}>
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 ? <br /> : null}
            {renderInline(pl)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className={styles.markdown}>{blocks}</div>;
}
