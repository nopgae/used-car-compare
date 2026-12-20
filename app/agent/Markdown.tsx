import { boldParts, parseMarkdown } from "../../lib/markdown";

const Inline = ({ s }: { s: string }) => <>{boldParts(s).map((p, i) => (i % 2 ? <strong key={i}>{p}</strong> : p))}</>;

// 에이전트 답 보여 주기(제목·표·목록·문단, lib/markdown.ts)
export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {parseMarkdown(text).map((b, i) => {
        if (b.t === "h") return <h3 key={i}><Inline s={b.text} /></h3>;
        if (b.t === "p") return <p key={i}><Inline s={b.text} /></p>;
        if (b.t === "table") return (
          <div key={i} className="table-wrap">
            <table>
              <thead><tr>{b.head.map((c, j) => <th key={j}><Inline s={c} /></th>)}</tr></thead>
              <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}><Inline s={c} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        );
        const List = b.ordered ? "ol" : "ul";
        return (
          <List key={i}>
            {b.items.map((it, j) => (
              <li key={j}><Inline s={it.text} />{it.sub.length > 0 && <ul>{it.sub.map((s, k) => <li key={k}><Inline s={s} /></li>)}</ul>}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
