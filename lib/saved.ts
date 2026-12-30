// 입찰 판단에 넣은 값을 이 기기(localStorage)에만 둔다. 서버로 보내지 않는다. 저장이 막힌 브라우저에서는 그냥 기억하지 않는다
import type { Form } from "./advice";

const KEY = "advice", MAX = 20;
type All = Record<string, Partial<Form>>;
export function savedForms(): All {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as All) : {};
  } catch { return {}; }
}
export function saveForm(item: string, form: Form | null) {
  const { [item]: _, ...rest } = savedForms();
  const next = form ? { ...rest, [item]: form } : rest; // 방금 고친 차가 맨 뒤. 오래 안 본 것부터 버린다
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-MAX)))); } catch { /* 저장 못 하면 화면에서만 쓴다 */ }
}
