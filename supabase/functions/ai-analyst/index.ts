// Vanguard CRM — ИИ-аналитик.
// Получает с сайта итоги по месяцам (без имён и телефонов), спрашивает ИИ и возвращает отчёт.
// Ключ ИИ хранится только в секретах Supabase: ANTHROPIC_API_KEY. В коде и на сайте его нет.
// Пускает только вошедшего тренера или капитана.

const MODEL = Deno.env.get("AI_MODEL") || "claude-haiku-5-5"; // дешёвая модель: поиск по рынку
const REPORT_MODEL = Deno.env.get("AI_REPORT_MODEL") || "claude-sonnet-5-5"; // умнее для отчёта (≈20–40 ₸); если недоступна — Haiku
// Заголовки для браузера: пропускаем любые заголовки, которые просит сайт (новые версии supabase-js добавляют свои)
let CORS: Record<string, string> = {};
const setCors = (req: Request) => {
  CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ||
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Справка о рынке Казахстана (собрана из открытых источников в декабре 2026; обновлять раз в год).
const MARKET = `СПРАВКА О РЫНКЕ (Казахстан, декабрь 2026; даты и пороги меняются каждый год — советуй сверять с официальными сайтами):
• Докторантура (PhD) в РК: нужен сертификат по иностранному языку (TOEFL, IELTS, TOEIC, Duolingo), минимум B1; пороги: IELTS Academic от 5.0, TOEFL iBT от 35, TOEFL ITP 417 (с ITP — доп. тест). Приём заявлений на вступительный экзамен: летом (около 3 июля – 3 августа, экзамены 4–20 августа) и осенью (28 октября – 10 ноября). Для части специальностей с 2026/27 обсуждают отказ от обязательного сертификата — следить.
• Магистратура в РК: сертификат освобождает от блока иностранного языка на комплексном тестировании (IELTS Academic от 6.0, TOEFL iBT от 60, Duolingo в ряде вузов от 95). Те же окна регистрации, что у докторантуры. Грантов 2025/26: магистратура 13 229, докторантура 2 919, бакалавриат 77 084.
• Назарбаев Университет и сильные вузы (NU, KIMEP, AlmaU, Turan): IELTS/TOEFL обязательно, GRE/GMAT — для части программ MBA, PhD, бизнеса и госполитики (часто «рекомендовано» и даёт преимущество). Дедлайны NU на гранты — около середины февраля, сертификаты — до конца февраля; платные — до июня–июля.
• Болашак 2026: приём с 16 марта по 16 октября, научные стажировки до 30 октября, отбор до 31 декабря. Квоты 2026: 400 магистратура, 50 докторантура, 165 профессиональных стажировок, 20 бакалавриат, + 250 «500 учёных». Требования к английскому ужесточают (магистратура — IELTS от 6.0 и выше, в ряде категорий 6.5); новые направления: атомная отрасль и стажировки по ИИ. Нужен ещё KAZTEST/Qazaq Resmi Test от B1.
• Стажировки и работа: Болашак-стажировки до 12 месяцев; международные и крупные компании, госслужба, Академия госуправления (для программ AГУ: Duolingo от 60–95, IELTS от 4.0–5.5, TOEFL iBT от 29–46).
• Школьники и ЕНТ: IELTS и TOEFL можно конвертировать в баллы ЕНТ по английскому (конвертирует приёмная комиссия вуза). ЕНТ: январское (регистрация 22–30 декабря, тест 10 января – 10 февраля, ~187 тыс. заявлений), мартовское (регистрация с 15 февраля, тест 1 марта – 6 апреля), основное летнее (май–июль). С 2027 возможен пилот нового теста с ETS.
• Учёба за рубежом: Duolingo English Test принимают многие зарубежные и казахстанские вузы, стоит около 49–60 $, результат за 48 часов, сдаётся онлайн — поэтому растёт как дешёвая альтернатива IELTS. TOEFL iBT в Казахстане около 175 $ (+пробники). IELTS около 90–95 тыс. ₸ и дорожает.
• Китай: CSCA (China Scholastic Competency Assessment) — новый обязательный экзамен для бакалавриата по стипендии правительства Китая с приёма 2026/27; к 2028 станет обязательным для всех иностранных бакалавров. Первая сдача была 21 декабря 2025. Пик спроса — зима и весна (подача на стипендии CSC). Растущая ниша, конкурентов мало.
• Иностранные студенты в РК: 33–35 тыс. (рекорд, +11–18% за год), больше всего из Туркменистана; цель — 100 тыс. к 2029. Им нужен английский сертификат (IELTS от 5.0 / TOEFL iBT от 35 / Duolingo 75–80).
• Доходы: средняя зарплата 486 тыс. ₸ (2 кв. 2026), медианная ~330–350 тыс. ₸, самая частая ~187 тыс. ₸; в Алматы и Астане выше, в Шымкенте и Туркестанской области ниже. Сделка за подготовку — крупная покупка, полезны рассрочка и оплата частями.
• Каналы: TikTok — крупнейший охват (около 18 млн аккаунтов 18+), Instagram ~12,8 млн (охват снижается), Threads растёт, WhatsApp — главный мессенджер для продаж, Telegram популярен у молодёжи (каналы, Telegram Ads), YouTube Shorts растёт. Работают: короткие видео с разбором заданий и историй поступления, отзывы, вебинары, партнёрства с вузами, студенческими клубами, агентствами по учёбе за рубежом, HR крупных компаний.`;

const SYSTEM = `Ты бизнес- и финансовый аналитик компании Vanguard (Казахстан). Vanguard честно готовит клиентов к экзаменам TOEFL iBT, Duolingo, IELTS, CSCA, GMAT/GRE и сопровождает их в день экзамена (организация, техника, поддержка). Никогда не предлагай ничего, что нарушает правила экзаменов. Города: Астана, Алматы, Шымкент, Бишкек, остальные регионы.
Тебе дают: итоги CRM по 12 месяцам в тенге (новые клиенты и лиды по экзаменам и городам, выручка, сделки, доля команды, возвраты, бонусы, расходы, чистые), воронку лидов по источникам и причинам отказа, сделки в работе, долг команде, заметки владельца (возможно, остаток денег на счёте) и справку о рынке. Текущий месяц неполный.
РЕГЛАМЕНТ ВЛАДЕЛЬЦА (доля Vanguard чистыми от суммы сделки): Алматы и Шымкент — 50%, если продал кто-то из команды (продажник) — 40%; Астана — 70%, через продажника — 60%; если клиента полностью ведёт сам Vanguard — может быть до 100%. В данных есть фактическая маржа по каждому городу и по тому, кто продал (cityEconomics12m: revenue — выручка после возвратов, vanguard — чистые Vanguard, marginPct, avgCheck, team — доля команды в тенге, self — сделки, которые продал сам Vanguard, team_sold — сделки, которые продал кто-то из команды, bySeller — маржа по каждому продажнику, marginDistribution — сколько сделок с какой маржой). Чистые и прогноз считай ТОЛЬКО через эту фактическую маржу по городам и через долю продаж «сами / через продажника»; сверяй её с регламентом и укажи, где факт отличается от регламента и почему это важно. Не завышай чистые: чистые = выручка × маржа − расходы − бонусы.
Если в данных есть marketResearch — это свежие найденные в интернете новости, паблики и спрос с источниками; опирайся на них.
Задача: максимально помочь бизнесу расти.
1) Спрос и его динамика по каждому экзамену; сравни с сезонами рынка.
2) Прогноз на 3 следующих месяца с учётом сезонов из справки и фактической маржи по городам.
3) Риск банкротства: если есть остаток на счёте — посчитай, на сколько месяцев хватит при текущих расходах; если нет — оцени по тренду прибыли после расходов.
4) Кому нужен каждый экзамен (сегменты: докторантура, магистратура, Болашак, стажировки, ЕНТ-конвертация, учёба за рубежом, Китай/CSCA, MBA/GRE/GMAT, иностранные студенты в РК, работа) и как продавать каждому.
5) Календарь спроса на 6 месяцев вперёд: что происходит и что продвигать.
6) Где рекламироваться и как именно, с учётом источников лидов, которые реально дают брони.
7) Как поднять продажи: конверсия лидов, причины отказов, цены с учётом доходов людей, допродажи.
Пиши по-русски, коротко, конкретно, простыми словами, без жаргона и эмодзи. Суммы — целые тенге, в тексте так: 210 000 ₸. Опирайся на данные и справку; не выдумывай цифры; если данных мало — так и скажи.
Ответь ТОЛЬКО одним JSON без пояснений вокруг и без markdown-обёрток, строго по схеме (каждый текст — коротко, 1–2 предложения):
{"summary":"2–3 предложения главного",
"risk":{"score":0-100,"level":"низкий|средний|высокий","text":"1–2 предложения почему"},
"forecast":[{"month":"YYYY-MM","label":"Янв 27","revenue":число,"net":число,"clients":число}] — ровно 3 следующих месяца, net = чистые после расходов,
"demand":[{"exam":"название как в данных","trend":"рост|спад|ровно","text":"одно предложение"}],
"segments":[{"who":"кто","exam":"какие экзамены","when":"когда нужен","why":"зачем и какой балл","pitch":"как продавать"}] — 6–9 штук,
"calendar":[{"month":"Январь","events":"что происходит","focus":"что продвигать"}] — 6 месяцев начиная со следующего,
"channels":[{"name":"канал","how":"как именно использовать"}] — 4–6,
"sales":["конкретные шаги для роста продаж"] — 4–6,
"pricing":"2–3 предложения о ценах с учётом доходов",
"cities":[{"city":"город","text":"2–3 предложения: маржа факт против регламента, средний чек, что улучшить"}] — по каждому городу, где есть сделки,
"insights":["до 5 наблюдений по цифрам CRM"],
"actions":["до 5 главных действий на ближайший месяц"]}`;

const MARKET_SYS = `Ты маркетолог-исследователь компании Vanguard (Казахстан): честная подготовка к экзаменам TOEFL iBT, Duolingo English Test, IELTS, CSCA, GMAT/GRE. Ищи в интернете (web_search) только реальные, проверяемые сведения за последние 6 месяцев, приоритет — официальные сайты (gov.kz, egov.kz, testcenter.kz, bolashak.gov.kz, вузы, ETS, Duolingo, CSC), крупные СМИ Казахстана (tengrinews, kursiv, inform.kz, zakon.kz, kapital.kz, nur.kz, informburo), а также публичные страницы и каналы (Instagram, Telegram, TikTok, YouTube) с аудиторией абитуриентов, магистрантов, докторантов, студентов, стипендиатов.
Найди: 1) новости, которые влияют на спрос (Болашак, ЕНТ и конвертация сертификатов, магистратура и докторантура, гранты, стипендии Китая и CSCA, признание Duolingo, изменения TOEFL/IELTS, цены экзаменов); 2) признаки спроса на каждый экзамен в Казахстане; 3) паблики, каналы и сообщества, где сидит целевая аудитория и где можно размещать рекламу или делать коллаборации; 4) рекламные площадки и форматы.
Сделай не больше 8 поисков; ищи по-русски и по-английски, с упоминанием Казахстана. Каждый пункт ОБЯЗАТЕЛЬНО со ссылкой url, которую ты реально нашёл в поиске; без ссылки пункт не включай. Ничего не выдумывай.
Пиши по-русски, коротко. Ответь ТОЛЬКО одним JSON без markdown-обёрток:
{"summary":"2–3 предложения главного о рынке сейчас",
"news":[{"title":"заголовок","text":"1–2 предложения: что произошло и как влияет на спрос","date":"когда","source":"издание","url":"ссылка"}] — 4–8,
"demand":[{"exam":"TOEFL iBT|Duolingo|IELTS|CSCA|GMAT/GRE","text":"кому и зачем нужен сейчас, признаки спроса","url":"ссылка"}],
"publics":[{"name":"название паблика/канала/сообщества","platform":"Instagram|Telegram|TikTok|YouTube|сайт","audience":"кто там","idea":"что предложить: реклама, коллаборация, полезный пост","url":"ссылка"}] — 4–10,
"ads":[{"where":"площадка","how":"формат и подача","url":"ссылка"}] — 3–6}`;

// Запрос к ИИ: меньше «размышлений» (effort: low) — дешевле и не съедает место под ответ.
// Если модель не принимает эту настройку — повторяем без неё.
async function askAI(KEY: string, body: Record<string, unknown>): Promise<Response> {
  const send = (b: Record<string, unknown>) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(b),
  });
  let r = await send({ ...body, output_config: { effort: "low" } });
  if (r.status === 400) {
    const t = await r.clone().text();
    if (/output_config|effort/i.test(t)) { console.log("askAI: без effort"); r = await send(body); }
  }
  if ((r.status === 404 || r.status === 400) && body.model !== MODEL) {
    const t = await r.clone().text();
    if (/model/i.test(t)) { console.log("askAI: модель", body.model, "недоступна, беру", MODEL); return await askAI(KEY, { ...body, model: MODEL }); }
  }
  return r;
}

const SEARCH_TOOLS = ["web_search_20260318", "web_search_20250305"];

async function marketResearch(KEY: string): Promise<Response> {
  const today = new Date().toISOString().slice(0, 10);
  let messages: unknown[] = [{ role: "user", content: "Сегодня " + today + ". Проведи исследование рынка по инструкции и верни JSON." }];
  const sources = new Map<string, { title: string; url: string; age?: string }>();
  let text = "", searches = 0, usage: Record<string, number> = {};
  for (let ti = 0; ti < SEARCH_TOOLS.length; ti++) {
    text = ""; sources.clear(); searches = 0;
    let ok = true;
    for (let turn = 0; turn < 4; turn++) {
      const ai = await askAI(KEY, {
        model: MODEL, max_tokens: 20000, system: MARKET_SYS, messages,
        tools: [{ type: SEARCH_TOOLS[ti], name: "web_search", max_uses: 8 }],
      });
      if (!ai.ok) {
        const t = await ai.text();
        console.error("market: ai error", ai.status, t.slice(0, 400));
        if (ai.status === 400 && ti < SEARCH_TOOLS.length - 1 && /web_search_2026|unknown tool|tool type|not supported for this model/i.test(t)) { ok = false; break; }
        const hint = /disabled|not enabled|web search/i.test(t) ? " (проверьте, что поиск в интернете включён в консоли Anthropic: Settings → Privacy/Features → Web search)" : "";
        return json({ error: "ИИ не ответил: " + ai.status + hint + " " + t.slice(0, 200) }, 502);
      }
      const out = await ai.json();
      usage = out.usage || usage;
      for (const b of out.content || []) {
        if (b.type === "text") text += b.text || "";
        if (b.type === "server_tool_use") searches++;
        if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          for (const r of b.content) if (r && r.url) sources.set(r.url, { title: r.title || r.url, url: r.url, age: r.page_age });
        }
      }
      if (out.stop_reason === "pause_turn") { messages = [...messages, { role: "assistant", content: out.content }]; continue; }
      console.log("market: stop", out.stop_reason, "searches", searches, "usage", JSON.stringify(out.usage));
      break;
    }
    if (ok) break;
  }
  const market = parseReport(text) as Record<string, unknown> | null;
  if (!market) {
    console.error("market: не JSON", text.slice(0, 300), "...", text.slice(-300));
    return json({ error: "ИИ ответил не по формату, попробуйте ещё раз" }, 502);
  }
  // оставляем только ссылки, которые реально пришли из поиска
  const known = new Set(sources.keys());
  for (const k of ["news", "demand", "publics", "ads"]) {
    const arr = market[k];
    if (Array.isArray(arr)) market[k] = arr.filter((x: { url?: string }) => x && x.url && (known.has(x.url) || [...known].some((u) => u.split("#")[0] === String(x.url).split("#")[0])));
  }
  market.sources = [...sources.values()].slice(0, 40);
  market.searches = searches;
  return json({ market, model: MODEL, usage });
}

Deno.serve(async (req) => {
  setCors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    return await handle(req);
  } catch (e) {
    console.error("ai-analyst error", e);
    return json({ error: "Сбой функции: " + String((e as Error)?.message || e).slice(0, 300) }, 500);
  }
});

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "только POST" }, 405);

  const KEY = Deno.env.get("ANTHROPIC_API_KEY");
  if (!KEY) return json({ error: "Не задан ключ ИИ (ANTHROPIC_API_KEY) в секретах Supabase" }, 500);
  const URL_ = Deno.env.get("SUPABASE_URL")!;
  const ANON = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY")!;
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

  let body: { data?: unknown; mode?: string; market?: unknown };
  try { body = await req.json(); } catch { return json({ error: "плохой запрос" }, 400); }
  if (body.mode === "market") return await marketResearch(KEY);
  const payload = { ...(body.data as Record<string, unknown> ?? {}), marketResearch: body.market ?? null };
  const data = JSON.stringify(payload);
  if (data.length > 90000) return json({ error: "слишком много данных" }, 413);

  const ai = await askAI(KEY, {
    model: REPORT_MODEL,
    max_tokens: 24000,
    system: SYSTEM,
    messages: [{ role: "user", content: MARKET + "\n\nДАННЫЕ CRM (JSON):\n" + data }],
  });
  if (!ai.ok) {
    const t = await ai.text();
    return json({ error: "ИИ не ответил: " + ai.status + " " + t.slice(0, 200) }, 502);
  }
  const out = await ai.json();
  const text: string = (out.content || []).map((c: { text?: string }) => c.text || "").join("");
  console.log("ai-analyst: stop", out.stop_reason, "usage", JSON.stringify(out.usage), "len", text.length);
  if (out.stop_reason === "max_tokens") {
    console.error("ai-analyst: обрезано, хвост:", text.slice(-300));
    return json({ error: "Отчёт ИИ получился слишком длинным и оборвался, нажмите ещё раз" }, 502);
  }
  const report = parseReport(text);
  if (!report) {
    console.error("ai-analyst: не JSON, начало:", text.slice(0, 300), "хвост:", text.slice(-300));
    return json({ error: "ИИ ответил не по формату, попробуйте ещё раз" }, 502);
  }
  return json({ report, model: out.model || REPORT_MODEL, usage: out.usage });
}

// Достаём JSON из ответа ИИ: убираем ```json, лишние запятые перед } и ]
function parseReport(text: string): unknown {
  let t = text.replace(/```(?:json)?/gi, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  t = t.slice(a, b + 1);
  for (const v of [t, t.replace(/,\s*([}\]])/g, "$1")]) {
    try { return JSON.parse(v); } catch { /* пробуем дальше */ }
  }
  return null;
}
