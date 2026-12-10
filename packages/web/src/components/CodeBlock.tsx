import React, { useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  language?: string;
  title?: string;
  filename?: string;
  downloadable?: boolean;
  className?: string;
  maxHeight?: string;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({
  code,
  language = 'bash',
  title,
  filename,
  downloadable = false,
  className = '',
  maxHeight = 'max-h-[420px]',
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || `pulsegrid-config.${language === 'yaml' ? 'yaml' : language === 'json' ? 'json' : 'txt'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const headerLabel = title || filename || language;

  return (
    <div
      className={`group overflow-hidden rounded-lg border border-pg-border-strong bg-pg-bg shadow-sm ${className}`}
    >
      <div className="flex items-center justify-between border-b border-pg-border bg-pg-surface px-3.5 py-2">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <Terminal className="h-3.5 w-3.5 text-emerald-400/80" />
          <span className="font-mono font-medium text-zinc-300">{headerLabel}</span>
          {title && language && (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
              {language}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {downloadable && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-white/20 hover:bg-white/[0.07] hover:text-white"
              title="Download file"
            >
              <Download className="h-3 w-3" />
              <span>Download</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span className="text-emerald-300">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <div className={`overflow-auto p-3.5 ${maxHeight}`}>
        <pre className="font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
};
