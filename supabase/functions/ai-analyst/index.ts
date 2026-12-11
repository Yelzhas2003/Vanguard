// Vanguard CRM — ИИ-аналитик.
// Получает с сайта итоги по месяцам (без имён и телефонов), спрашивает ИИ и возвращает отчёт.
// Ключ ИИ хранится только в секретах Supabase: ANTHROPIC_API_KEY. В коде и на сайте его нет.
// Пускает только вошедшего тренера или капитана.

const MODEL = Deno.env.get("AI_MODEL") || "claude-haiku-5-5"; // самая дешёвая модель
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SYSTEM = `Ты финансовый аналитик компании Vanguard (Казахстан): подготовка клиентов к экзаменам TOEFL iBT, Duolingo, IELTS, CSCA, GMAT/GRE. Города: Астана, Алматы, Шымкент, Бишкек, остальные регионы.
Тебе дают итоги по 12 месяцам в тенге: новые клиенты и лиды по экзаменам и городам, выручка, закрытые сделки, доля команды, возвраты, бонусы, расходы, чистые Vanguard, а также сделки в работе и долг команде на сегодня. Текущий месяц неполный. Остатка денег на счёте нет.
Задача: изучи спрос и его динамику по экзаменам, дай прогноз на 3 следующих месяца, оцени риск банкротства (уйти в минус), дай выводы и конкретные действия.
Пиши по-русски, коротко и простыми словами, без жаргона и эмодзи. Суммы — целые тенге, в тексте так: 210 000 ₸. Опирайся только на данные; если данных мало — так и скажи и снизь уверенность.
Ответь ТОЛЬКО одним JSON без пояснений вокруг, строго по схеме:
{"summary":"2–3 предложения главного",
"risk":{"score":0-100,"level":"низкий|средний|высокий","text":"1–2 предложения почему"},
"forecast":[{"month":"YYYY-MM","label":"Янв 27","revenue":число,"net":число,"clients":число}] — ровно 3 следующих месяца, net = чистые после расходов,
"demand":[{"exam":"название как в данных","trend":"рост|спад|ровно","text":"одно предложение"}],
"insights":["до 5 наблюдений"],
"actions":["до 4 конкретных действий"]}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "только POST" }, 405);

  const KEY = Deno.env.get("ANTHROPIC_API_KEY");
  if (!KEY) return json({ error: "Не задан ключ ИИ (ANTHROPIC_API_KEY) в секретах Supabase" }, 500);
  const URL_ = Deno.env.get("SUPABASE_URL")!;
  const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "нужно войти" }, 401);
  const h = { apikey: ANON, Authorization: auth };

  // кто вошёл
  const u = await fetch(`${URL_}/auth/v1/user`, { headers: h });
  if (!u.ok) return json({ error: "нужно войти" }, 401);
  const user = await u.json();

  // только тренер или капитан
  const r = await fetch(`${URL_}/rest/v1/docs?col=eq.vg/main/employees&select=data`, { headers: h });
  if (!r.ok) return json({ error: "нет доступа к базе" }, 403);
  const emps = (await r.json()) as { data: Record<string, unknown> }[];
  const me = emps.map((x) => x.data).find((e) => e && e.userId === user.id && !e.deleted);
  const ok = me && (((me.roles as string[]) || []).includes("owner") || me.access === "captain");
  if (!ok) return json({ error: "ИИ-аналитик доступен только тренеру и капитану" }, 403);

  let body: { data?: unknown };
  try { body = await req.json(); } catch { return json({ error: "плохой запрос" }, 400); }
  const data = JSON.stringify(body.data ?? {});
  if (data.length > 60000) return json({ error: "слишком много данных" }, 413);

  const ai = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1800,
      system: SYSTEM,
      messages: [{ role: "user", content: "Данные CRM (JSON):\n" + data }],
    }),
  });
  if (!ai.ok) {
    const t = await ai.text();
    return json({ error: "ИИ не ответил: " + ai.status + " " + t.slice(0, 200) }, 502);
  }
  const out = await ai.json();
  const text: string = (out.content || []).map((c: { text?: string }) => c.text || "").join("");
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  let report;
  try { report = JSON.parse(text.slice(a, b + 1)); } catch { return json({ error: "ИИ ответил не по формату, попробуйте ещё раз" }, 502); }
  return json({ report, model: MODEL, usage: out.usage });
});
