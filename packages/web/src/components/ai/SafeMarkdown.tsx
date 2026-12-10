import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';

interface SafeMarkdownProps {
  content: string;
  className?: string;
}

function isSafeConsolePath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/console/')) return false;
  if (trimmed.startsWith('//')) return false;
  if (/[\s<>'"\\]/.test(trimmed)) return false;
  return true;
}

const FencedCodeBlock: React.FC<{ lang?: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-pg-border-strong bg-pg-bg">
      <div className="flex items-center justify-between border-b border-pg-border bg-pg-surface px-3 py-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
          {lang || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-relaxed text-pg-text whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `code` | **bold** | [label](url) | *italic* | bare /console/... path
  const tokenRegex =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s\n]+\)|\*[^*\n]+\*|\/console\/[a-zA-Z0-9/_?=&%.-]+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[11px] text-cyan-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-pg-text">
          {renderInlineNodes(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('[') && token.includes('](') && token.endsWith(')')) {
      const splitAt = token.indexOf('](');
      const label = token.slice(1, splitAt);
      const href = token.slice(splitAt + 2, -1);
      if (isSafeConsolePath(href)) {
        nodes.push(
          <Link
            key={key}
            to={href}
            className="inline-flex items-center rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-cyan-300 underline-offset-2 hover:bg-cyan-500/20 hover:underline"
          >
            {label}
          </Link>
        );
      } else {
        // Non-/console/ links and javascript: URIs are rendered strictly as non-clickable text
        nodes.push(
          <span key={key} className="font-mono text-[11px] text-pg-muted">
            {label}
          </span>
        );
      }
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={key} className="italic text-pg-text">
          {token.slice(1, -1)}
        </em>
      );
    } else if (isSafeConsolePath(token)) {
      const cleanPath = token.replace(/[.,;:!?)]+$/, '');
      const trailing = token.slice(cleanPath.length);
      nodes.push(
        <React.Fragment key={key}>
          <Link
            to={cleanPath}
            className="inline-flex items-center rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20 hover:underline"
          >
            {cleanPath}
          </Link>
          {trailing}
        </React.Fragment>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

type Block =
  | { type: 'code'; lang?: string; content: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'paragraph'; lines: string[] };

function parseMarkdownBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^```\s*$/.test(lines[i])) {
        i += 1;
      }
      blocks.push({ type: 'code', lang, content: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2] });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', lines: qLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: pLines });
  }

  return blocks;
}

export const SafeMarkdown: React.FC<SafeMarkdownProps> = ({ content, className = '' }) => {
  const blocks = parseMarkdownBlocks(content || '');

  return (
    <div className={`space-y-2 text-xs leading-relaxed text-pg-text ${className}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <FencedCodeBlock key={`code-${idx}`} lang={block.lang} code={block.content} />;
        }
        if (block.type === 'heading') {
          const sizeCls =
            block.level === 1
              ? 'text-sm font-bold text-pg-text pt-1'
              : block.level === 2
                ? 'text-xs font-bold text-pg-text pt-1'
                : 'text-xs font-semibold text-emerald-300 pt-0.5';
          return (
            <div key={`h-${idx}`} className={sizeCls}>
              {renderInlineNodes(block.text, `h-${idx}`)}
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={`q-${idx}`}
              className="border-l-2 border-cyan-500/50 bg-pg-bg/60 pl-3 py-1 text-pg-muted"
            >
              {block.lines.map((l, li) => (
                <div key={li}>{renderInlineNodes(l, `q-${idx}-${li}`)}</div>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={`ul-${idx}`} className="list-disc space-y-1 pl-5 text-pg-text">
              {block.items.map((item, li) => (
                <li key={li}>{renderInlineNodes(item, `ul-${idx}-${li}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={`ol-${idx}`} className="list-decimal space-y-1 pl-5 text-pg-text">
              {block.items.map((item, li) => (
                <li key={li}>{renderInlineNodes(item, `ol-${idx}-${li}`)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={`p-${idx}`} className="whitespace-pre-wrap break-words">
            {block.lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && '\n'}
                {renderInlineNodes(l, `p-${idx}-${li}`)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
};
