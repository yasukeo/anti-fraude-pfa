import { Fragment, type ReactNode } from "react";
import { AccountLink, AlertLink, TxLink } from "./ui";

/**
 * Rendu Markdown minimal et sûr (aucun HTML injecté) pour les réponses de l'assistant.
 * Les références (TX…, ALT-…, C…/M…) deviennent des liens vers la plateforme.
 */
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\b_[^_\n]+_\b|\*[^*\s][^*\n]*\*|\bTX[A-Z]*\d{4,}\b|\bALT-\d{6}\b|\b[CM]\d{6,}\b)/g;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const tok = m[0];
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const k = `${keyBase}-${i++}`;
    if (tok.startsWith("**")) out.push(<strong key={k}>{inline(tok.slice(2, -2), k)}</strong>);
    else if (tok.startsWith("`")) out.push(<code key={k} className="rounded bg-paper px-1 font-mono text-[12px]">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith("_") || tok.startsWith("*")) out.push(<em key={k}>{inline(tok.slice(1, -1), k)}</em>);
    else if (tok.startsWith("TX")) out.push(<TxLink key={k} id={tok} />);
    else if (tok.startsWith("ALT-")) out.push(<AlertLink key={k} id={tok} />);
    else out.push(<AccountLink key={k} id={tok} />);
    last = idx + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    const k = `b${key++}`;
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push(
        <p key={k} className="mt-3 font-display text-base text-ink first:mt-0">
          {inline(heading[2], k)}
        </p>,
      );
      i++;
      continue;
    }
    if (trimmed.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      blocks.push(
        <div key={k} className="scroll-thin my-2 overflow-x-auto rounded-2xl border border-rule-2">
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className={ri === 0 ? "bg-paper font-semibold" : "border-t border-rule-2"}>
                  {r.map((c, ci) => (
                    <td key={ci} className="px-3 py-2">{inline(c, `${k}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bullet = /^([-*•]|\d+[.)])\s+/;
    if (bullet.test(trimmed)) {
      const ordered = /^\d/.test(trimmed);
      const items: string[] = [];
      while (i < lines.length && bullet.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(bullet, ""));
        i++;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={k} className={`my-1.5 space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"} marker:text-muted`}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, `${k}-${j}`)}</li>
          ))}
        </List>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !bullet.test(lines[i].trim()) && !/^#{1,4}\s/.test(lines[i].trim()) && !lines[i].trim().startsWith("|")) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={k} className="my-1.5">
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${k}-${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="text-sm leading-relaxed text-ink">{blocks}</div>;
}
