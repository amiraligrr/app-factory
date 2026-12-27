import { Fragment, type ReactNode } from 'react';

function safeHref(href: string): string | null {
  return /^https?:\/\//i.test(href) ? href : null;
}

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('**')) nodes.push(<strong key={`${keyPrefix}-b-${i++}`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) nodes.push(<code key={`${keyPrefix}-c-${i++}`}>{token.slice(1, -1)}</code>);
    else {
      const label = token.slice(1, token.indexOf(']'));
      const url = match[2];
      if (safeHref(url)) nodes.push(<a key={`${keyPrefix}-a-${i++}`} href={url} target="_blank" rel="noreferrer noopener">{label}</a>);
      else nodes.push(label);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Minimal, safe markdown renderer for local reports. No raw HTML is injected. */
export function Markdown({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { code.push(lines[i]); i++; }
      i++;
      blocks.push(<pre key={`pre-${key++}`}><code>{code.join('\n')}</code></pre>);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      const level = Math.min(4, (line.match(/^#+/) || ['#'])[0].length);
      const text = line.replace(/^#+\s*/, '');
      const Tag = (`h${level}`) as 'h1' | 'h2' | 'h3' | 'h4';
      blocks.push(<Tag key={`h-${key++}`}>{inline(text, `h-${key}`)}</Tag>);
      i++;
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const header = line.split('|').slice(1, -1).map(s => s.trim());
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rows.push(lines[i].split('|').slice(1, -1).map(s => s.trim()));
        i++;
      }
      blocks.push(
        <div className="md-table-wrap" key={`tbl-${key++}`}>
          <table>
            <thead><tr>{header.map((h, idx) => <th key={idx}>{inline(h, `th-${idx}`)}</th>)}</tr></thead>
            <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{inline(cell, `td-${r}-${c}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        items.push(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
        i++;
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(<ListTag key={`list-${key++}`}>{items.map((item, idx) => <li key={idx}>{inline(item, `li-${idx}`)}</li>)}</ListTag>);
      continue;
    }
    if (line.startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) { quote.push(lines[i].replace(/^>\s?/, '')); i++; }
      blocks.push(<blockquote key={`q-${key++}`}>{inline(quote.join(' '), `q-${key}`)}</blockquote>);
      continue;
    }
    const paragraph: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*[-*]\s|\s*\d+\.\s|```|>|\s*\|)/.test(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push(<p key={`p-${key++}`}>{inline(paragraph.join(' '), `p-${key}`)}</p>);
  }
  return <div className="markdown-body">{blocks.map((b, idx) => <Fragment key={idx}>{b}</Fragment>)}</div>;
}
