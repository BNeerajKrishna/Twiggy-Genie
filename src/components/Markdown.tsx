"use client";
/**
 * Plain English: shows Genie's replies with simple formatting (bold text and
 * bullet lists). It builds the text piece by piece instead of inserting raw
 * HTML, so nothing in a reply can run code in the browser.
 */
import React from "react";

function inline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={`${keyBase}-b${i++}`}>{m[1]}</strong>);
    else out.push(<code key={`${keyBase}-c${i++}`}>{m[2]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let list: React.ReactNode[] = [];
  const flush = (k: number) => {
    if (list.length) {
      blocks.push(<ul key={`ul-${k}`}>{list}</ul>);
      list = [];
    }
  };
  lines.forEach((raw, idx) => {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bullet) {
      list.push(<li key={`li-${idx}`}>{inline(bullet[1], `li-${idx}`)}</li>);
      return;
    }
    flush(idx);
    if (!line.trim()) return;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(
      heading ? (
        <p key={`p-${idx}`} className="md-h">
          {inline(heading[1], `h-${idx}`)}
        </p>
      ) : (
        <p key={`p-${idx}`}>{inline(line, `p-${idx}`)}</p>
      ),
    );
  });
  flush(lines.length);
  return <div className="md">{blocks}</div>;
}
