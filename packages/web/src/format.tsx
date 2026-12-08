import React from 'react';
import { DEFAULT_USD_TO_QAR } from '@ai-os/shared';
import type { Locale } from '@ai-os/shared';

/** Reporting currency is QAR; USD is kept alongside because models are priced in it. */
export function qar(usd: number, rate = DEFAULT_USD_TO_QAR, locale: Locale = 'en'): string {
  const value = usd * rate;
  const digits = value !== 0 && Math.abs(value) < 1 ? 3 : 2;
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-QA', {
    style: 'currency',
    currency: 'QAR',
    maximumFractionDigits: digits,
    minimumFractionDigits: 2,
  }).format(value);
}

export function num(n: number, locale: Locale = 'en'): string {
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-US').format(n);
}

/** Clock time in the CEO's timezone, never the browser's guess. */
export function clock(iso: string, timezone: string, locale: Locale = 'en'): string {
  return new Date(iso).toLocaleTimeString(locale === 'ar' ? 'ar-QA' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });
}

export function dateTime(iso: string, timezone: string, locale: Locale = 'en'): string {
  return new Date(iso).toLocaleString(locale === 'ar' ? 'ar-QA' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });
}

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

/**
 * Minimal, safe Markdown rendering for deliverables. No HTML from the model is
 * ever inserted — every tag here is produced by this function from plain text.
 */
export function renderMarkdown(src: string): JSX.Element[] {
  const esc = (x: string) =>
    x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (x: string) =>
    esc(x)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>');

  const out: JSX.Element[] = [];
  const lines = src.split('\n');
  let list: string[] = [];
  let quote: string[] = [];
  let key = 0;

  const flush = () => {
    if (list.length > 0) {
      out.push(
        <ul key={`l${key++}`}>
          {list.map((item, i) => (
            <li key={i} dangerouslySetInnerHTML={{ __html: inline(item) }} />
          ))}
        </ul>,
      );
      list = [];
    }
    // A quote wrapped across source lines is one quote, not several.
    if (quote.length > 0) {
      out.push(
        <blockquote key={`q${key++}`} dangerouslySetInnerHTML={{ __html: inline(quote.join(' ')) }} />,
      );
      quote = [];
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*[-*]\s+/.test(line)) {
      if (quote.length > 0) flush();
      list.push(line.replace(/^\s*[-*]\s+/, ''));
      continue;
    }
    if (line.startsWith('>')) {
      if (list.length > 0) flush();
      quote.push(line.replace(/^>\s?/, ''));
      continue;
    }
    flush();
    if (line.trim() === '') continue;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push(<h3 key={`h${key++}`} dangerouslySetInnerHTML={{ __html: inline(h[2] ?? '') }} />);
      continue;
    }
    out.push(<p key={`p${key++}`} dangerouslySetInnerHTML={{ __html: inline(line) }} />);
  }
  flush();
  return out;
}
