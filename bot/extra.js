// Дополнительные команды Vanguard-бота: свободные записи по регламенту, клиенты из текста,
// смена статусов, продажи, статистика, аналитика и вопросы к ИИ.
// Всё пишет в базу теми же функциями сайта (saveClient и др.), поэтому на сайте всё сразу видно.
'use strict';

module.exports = function extra({ ctx, S, BASE, SITE, log, asUserAsync, book }) {
  const AI_KEY = process.env.ANTHROPIC_API_KEY || '';
  const AI_SMART = process.env.BOT_MODEL || 'claude-sonnet-5-5';
  const AI_FAST = process.env.BOT_FAST_MODEL || 'claude-haiku-5-5';
  const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const wd = (d) => WD[(new Date(d + 'T00:00:00').getDay() + 6) % 7];
  const dd = (d) => ctx.dshow(d).slice(0, 5);
  const money = (v) => ctx.nfmtT(v) + ' ₸';
  const low = (s) => String(s || '').toLowerCase().trim();

  // ---------- города, экзамены ----------
  const CITY_WORDS = { 'астан': 'astana', 'нур-султан': 'astana', 'алмат': 'almaty', 'шымк': 'shymkent', 'чимк': 'shymkent', 'бишк': 'bishkek', 'регион': 'regions', 'остальн': 'regions' };
  function cityOf(t) { t = low(t); for (const k in CITY_WORDS) if (t.includes(k)) return CITY_WORDS[k]; return ''; }
  const EXAMS = [['csca', 'CSCA'], ['цска', 'CSCA'], ['gmat', 'GMAT/GRE'], ['гмат', 'GMAT/GRE'], ['gre', 'GMAT/GRE'], ['джиар', 'GMAT/GRE'], ['гре', 'GMAT/GRE'],
    ['toefl', 'TOEFL iBT'], ['тоефл', 'TOEFL iBT'], ['тофл', 'TOEFL iBT'], ['тойфл', 'TOEFL iBT'], ['duolingo', 'Duolingo'], ['дуолинго', 'Duolingo'], ['дуо', 'Duolingo'], ['ielts', 'IELTS'], ['айлтс', 'IELTS']];
  function examOf(t) { t = ' ' + low(t); for (const [w, e] of EXAMS) if (new RegExp('[\\s,.;:]' + w, 'i').test(t)) return e; return ''; }
  function stripWords(t, words) { let s = ' ' + t + ' '; words.forEach((w) => { s = s.replace(new RegExp('\\s' + w + '\\S*', 'ig'), ' '); }); return s.replace(/\s+/g, ' ').trim(); }

  // ---------- регламент: кто ведёт экзамен в городе, по приоритету ----------
  function rulesCity(city) { const D = ctx.rulesData(); return (D.cities || []).find((c) => c.id === city) || null; }
  function secMatches(title, exam) {
    const t = low(title);
    if (exam === 'TOEFL iBT' || exam === 'Duolingo') return t.includes('toefl') || t.includes('duolingo');
    if (exam === 'GMAT/GRE') return t.includes('gmat') || t.includes('gre');
    if (exam === 'CSCA') return t.includes('csca');
    return false;
  }
  function rankList(city, exam) {
    const C = rulesCity(city); if (!C) return { teachers: [], techs: [] };
    const sec = (C.sections || []).find((s) => s.kind !== 'tech' && secMatches(s.title, exam));
    const tech = (C.sections || []).find((s) => s.kind === 'tech');
    const map = (s) => ((s && s.people) || []).map((p) => ({ ...p, emp: ctx.rulesEmp(p.name) })).filter((p) => p.name);
    return { teachers: map(sec), techs: map(tech), section: sec, techSection: tech, C };
  }

  // ---------- свободные записи ----------
  function freeSlots(city, exam, who) {
    const td = ctx.today();
    let list = ctx.pairOptions(city, null, td, ctx.addDays(td, 21)).filter((o) => !o.risky);
    const R = rankList(city, exam);
    const tIdx = (id) => { const i = R.teachers.findIndex((p) => p.emp && p.emp.id === id); return i < 0 ? 99 : i; };
    const hIdx = (id) => { const i = R.techs.findIndex((p) => p.emp && p.emp.id === id); return i < 0 ? 50 : i; };
    if (R.teachers.some((p) => p.emp)) list = list.filter((o) => tIdx(o.teacherId) < 99);
    if (who && who !== 'any') list = list.filter((o) => o.teacherId === who.id || o.techId === who.id);
    list.forEach((o) => { o.t = tIdx(o.teacherId); o.h = hIdx(o.techId); });
    // у каждого учителя — одно (самое раннее) окно в день, тех — по приоритету; в окне видно, до скольки свободно
    const seen = new Set(); const uniq = [];
    list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || a.t - b.t || a.h - b.h)
      .forEach((o) => { const k = o.date + '|' + o.teacherId; if (seen.has(k)) { const u = uniq.find((x) => x.date + '|' + x.teacherId === k && x.techId === o.techId); if (u) u.last = o.start; return; } seen.add(k); o.last = o.start; uniq.push(o); });
    if (who === 'any') return { groups: [{ title: 'Ближайшие свободные', items: uniq.slice(0, 9) }], R };
    // по приоритету учителей: у каждого — ближайшие 3
    const groups = []; let n = 0;
    const tids = [...new Set(uniq.map((o) => o.teacherId))].sort((a, b) => tIdx(a) - tIdx(b));
    for (const id of tids) {
      if (n >= 9) break;
      const items = uniq.filter((o) => o.teacherId === id).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || a.h - b.h).slice(0, Math.min(3, 9 - n));
      const p = R.teachers.find((x) => x.emp && x.emp.id === id);
      groups.push({ title: `${tIdx(id) < 99 ? (tIdx(id) + 1) + '. ' : ''}${ctx.empName(id)}${p && p.rank ? ' — ' + p.rank : ''}`, items }); n += items.length;
    }
    return { groups, R };
  }
  function slotLine(o, i) { const win = o.last && o.last !== o.start ? `начать с ${o.start} до ${o.last}` : `в ${o.start}`; return `*${i})* ${wd(o.date)} ${dd(o.date)} · ${win} · учитель ${ctx.empName(o.teacherId)}, тех ${ctx.empName(o.techId)}`; }

  // ---------- поиск клиента ----------
  function findClients(q) {
    q = String(q || '').trim(); if (!q) return [];
    const L = Object.values(S.clients || {}).filter((c) => !c.deleted);
    const no = q.match(/^#?(\d{3,6})$/); if (no) return L.filter((c) => String(c.no) === no[1]);
    const k = low(q).replace(/^#/, '');
    let hit = L.filter((c) => low(c.name) === k);
    if (!hit.length) hit = L.filter((c) => low(c.name).startsWith(k));
    if (!hit.length) hit = L.filter((c) => low(c.name).includes(k));
    return hit.sort((a, b) => (ctx.isClosed(a) - ctx.isClosed(b)) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 6);
  }
  const cName = (c) => `${c.no ? '#' + c.no + ' ' : ''}*${c.name}*`;
  function clientCard(c) {
    const r = ctx.calcClient(c); const st = ctx.statusById(c.status);
    return [`${cName(c)} — ${c.exam || ''}, ${ctx.CITY_NAME[c.city] || ''}`,
      `Статус: *${st.name}*${ctx.isClosed(c) ? ' (' + (ctx.closedOutcome(c) === 'bad' ? 'возврат' : 'доволен') + ')' : ''}`,
      `Экзамен: ${c.examDate ? wd(c.examDate) + ' ' + ctx.dshow(c.examDate) + (c.examTime ? ' ' + c.examTime : '') : 'дата не выбрана'}`,
      `Связка: учитель ${ctx.empName(c.teacherId)}, тех ${ctx.empName(c.techId)}`,
      `Продал: ${ctx.empName(c.soldBy)}`,
      `Сумма: ${money(r.cost)} · оплата ${ctx.planLabel(c)}${r.refund ? ' · возврат ' + money(r.refund) : ''}`,
      c.comment ? `Комментарий: ${c.comment}` : ''].filter(Boolean).join('\n');
  }

  // ---------- форма клиента без окна сайта (как openClient) ----------
  function loadF(id) {
    const src = S.clients[id]; const F = JSON.parse(JSON.stringify(src));
    if (!F.rates) F.rates = { teacher: 0, tech: 0, sales: 0, extras: [] }; if (!F.rates.extras) F.rates.extras = [];
    F.rtOn = !!F.retakeOf; if (!F.dateMode) F.dateMode = F.slotId ? 'slot' : (F.examDate ? 'manual' : 'tbd');
    const ss = F.sessionId && S.sched[F.sessionId] && !S.sched[F.sessionId].deleted ? S.sched[F.sessionId] : null;
    F.sess = ss ? { date: ss.date, start: ss.start, dur: ss.dur, techId: ss.techId, teacherId: ss.teacherId } : null;
    ctx.loadRtSess(F); if (!F.refundMode) F.refundMode = 'sum'; if (!Array.isArray(F.retakes)) F.retakes = [];
    F.payPlan = ctx.planOf(F); F.payParts = ctx.partsOf(F); if (F.payPlan !== 'custom') F.paidPct = ctx.pctFromParts(F.payPlan, F.payParts);
    F._orig = { teacherId: src.teacherId, techId: src.techId, soldBy: src.soldBy, city: src.city, status: src.status };
    ctx.rtTabsOn(F); return F;
  }
  let lastToast = '';
  const prevToast = ctx.toast;
  ctx.toast = (m) => { lastToast = String(m || ''); if (prevToast) prevToast(m); };
  async function saveF(e, F, okMsg) {
    return asUserAsync(e, async () => {
      ctx.F = F; lastToast = ''; const before = JSON.stringify(S.clients[F.id] || null);
      await ctx.saveClient();
      const after = S.clients[F.id] ? JSON.stringify(S.clients[F.id]) : null;
      if (F.id && after === before && lastToast && !/сохран|создан|обновл/i.test(lastToast)) return '⚠️ Не получилось: ' + lastToast;
      if (!F.id && lastToast && !/сохран|создан|бронь/i.test(lastToast)) return '⚠️ Не получилось: ' + lastToast;
      return okMsg;
    });
  }

  // ---------- даты из текста ----------
  function parseDate(t) {
    t = low(t); const td = ctx.today();
    if (/послезавтра/.test(t)) return ctx.addDays(td, 2);
    if (/завтра/.test(t)) return ctx.addDays(td, 1);
    if (/сегодня/.test(t)) return td;
    const m = t.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/); if (!m) return '';
    let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : Number(td.slice(0, 4));
    const d = ctx.isoDate(y, Number(m[2]), Number(m[1]));
    if (!m[3] && d < td) y++;
    return ctx.isoDate(y, Number(m[2]), Number(m[1]));
  }
  function parseTime(t) {
    t = String(t); let m = t.match(/(?:^|\s)(\d{1,2}):(\d{2})(?!\d)/);
    if (!m) m = t.match(/(?:^|\s)(\d{1,2})\.(\d{2})\s*$/); if (!m) m = t.match(/(?:в|at)\s*(\d{1,2})(?::(\d{2}))?\b/i);
    if (!m) return ''; return ctx.pad(Number(m[1])) + ':' + (m[2] || '00');
  }
  function empByName(n) { n = low(n); if (!n) return null; return ctx.liveEmps().find((x) => low(x.name) === n) || ctx.liveEmps().find((x) => low(x.name).startsWith(n)) || ctx.rulesEmp(n); }

  // ---------- ИИ ----------
  async function askAI(model, system, user, maxTokens) {
    if (!AI_KEY) throw new Error('на сервере не задан ключ ИИ (ANTHROPIC_API_KEY)');
    const send = (b) => fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': AI_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const body = { model, max_tokens: maxTokens || 4000, system, messages: [{ role: 'user', content: user }] };
    let r = await send({ ...body, output_config: { effort: 'low' } });
    if (r.status === 400) { const t = await r.clone().text(); if (/output_config|effort/i.test(t)) r = await send(body); }
    if ((r.status === 404 || r.status === 400) && model !== AI_FAST) { const t = await r.clone().text(); if (/model/i.test(t)) return askAI(AI_FAST, system, user, maxTokens); }
    if (!r.ok) throw new Error('ИИ не ответил: ' + r.status + ' ' + (await r.text()).slice(0, 160));
    const out = await r.json(); return (out.content || []).map((c) => c.text || '').join('').trim();
  }
  function parseJson(t) { t = String(t).replace(/```(?:json)?/gi, ''); const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0) return null; try { return JSON.parse(t.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch { return null; } }

  // разбор описания нового клиента
  async function parseClient(text) {
    const sys = 'Ты помощник CRM школы подготовки к экзаменам. Из сообщения извлеки данные клиента. Ответь ТОЛЬКО JSON: {"name":"","exam":"TOEFL iBT|Duolingo|IELTS|CSCA|GMAT/GRE|Другое","city":"astana|almaty|shymkent|bishkek|regions|","cost":число в тенге или 0,"plan":"100|50/50|60/40|40/30/30","level":"","target":"","deadline":"YYYY-MM-DD или пусто","seller":"имя продавшего или пусто","comment":"остальное важное"}. Сегодня ' + ctx.today() + '. Суммы вида 210к = 210000. Ничего не выдумывай.';
    try { const j = parseJson(await askAI(AI_FAST, sys, text, 800)); if (j && j.name) return j; } catch (err) { log.warn({ err: String(err) }, 'ИИ не разобрал клиента'); }
    const s = String(text); const amt = (s.match(/(\d[\d\s]{3,})|(\d+)\s*(к|k|тыс)/i) || []);
    const cost = amt[1] ? Number(amt[1].replace(/\s/g, '')) : amt[2] ? Number(amt[2]) * 1000 : 0;
    const plan = ['40/30/30', '60/40', '50/50'].find((p) => s.includes(p)) || '100';
    const name = stripWords(s.replace(/\d[\d\s.,/]*\s*(к|k|тыс)?/gi, ' '), EXAMS.map((x) => x[0]).concat(Object.keys(CITY_WORDS))).split(/[,;]/)[0].trim();
    const pick = (re) => (s.match(re) || [])[1] || '';
    const nm = name.replace(/\s*(продал|уровень|нужно|дедлайн)\b.*$/i, '').trim();
    return { name: nm, exam: examOf(s), city: cityOf(s), cost, plan, level: pick(/уровень\s*:?\s*([A-Za-zА-Яа-я0-9+.]+)/i), target: pick(/(?:нужно|цель|балл)\s*:?\s*(\d+(?:[.,]\d)?)/i), deadline: '', seller: pick(/продал[аи]?\s*:?\s*([А-Яа-яЁёA-Za-z]+)/i), comment: '' };
  }

  // контекст CRM для вопросов
  function crmContext() {
    const td = ctx.today(); const L = ctx.liveClients();
    const open = L.filter((c) => !c.archived && !ctx.isClosed(c)).map((c) => ({ no: c.no, name: c.name, city: ctx.CITY_NAME[c.city], exam: c.exam, status: ctx.statusById(c.status).name, examDate: c.examDate || '', examTime: c.examTime || '', teacher: ctx.empName(c.teacherId), tech: ctx.empName(c.techId), seller: ctx.empName(c.soldBy), cost: ctx.calcClient(c).cost }));
    const m0 = td.slice(0, 8) + '01'; const month = { start: m0, end: td };
    const f = ctx.fin('all', month);
    const team = ctx.liveEmps().filter((e) => e.active !== false).map((e) => ({ name: e.name, roles: e.roles, cities: e.cities }));
    const rep = S.ai && S.ai.report && S.ai.report.report;
    return JSON.stringify({ today: td, openClients: open.slice(0, 250), monthSoFar: { revenue: Math.round(f.revenue), closedDeals: f.closedN, closedSum: Math.round(f.closedSum), netVanguard: Math.round(f.net) }, team, rules: ctx.rulesData(), lastAiReport: rep ? { at: rep.at, summary: rep.summary, actions: rep.actions, forecast: rep.forecast } : null });
  }

  // ---------- статистика ----------
  function rngOf(t) {
    const td = ctx.today(); t = low(t);
    if (/недел/.test(t)) { const dow = (new Date(td + 'T00:00:00').getDay() + 6) % 7; return { start: ctx.addDays(td, -dow), end: td, name: 'эта неделя' }; }
    if (/сегодня/.test(t)) return { start: td, end: td, name: 'сегодня' };
    if (/прошл/.test(t)) { let [y, m] = td.split('-').map(Number); m--; if (m < 1) { m = 12; y--; } return { start: ctx.isoDate(y, m, 1), end: ctx.isoDate(y, m, new Date(y, m, 0).getDate()), name: ctx.MONTHS[m - 1].toLowerCase() }; }
    return { start: td.slice(0, 8) + '01', end: td, name: ctx.MONTHS[Number(td.slice(5, 7)) - 1].toLowerCase() };
  }
  const inR = (d, r) => d && d >= r.start && d <= r.end;
  const created = (c) => ctx.kzDay(c.createdAt || '');
  function statsText(arg) {
    const city = cityOf(arg); const r = rngOf(arg); const who = !city ? empByName(stripWords(arg, ['недел', 'месяц', 'прошл', 'сегодня'])) : null;
    if (who) {
      const L = ctx.liveClients().filter((c) => [c.teacherId, c.techId, c.soldBy].includes(who.id));
      const m = ctx.empMoney(who.id);
      const closed = L.filter((c) => ctx.isClosed(c) && inR(ctx.closedDate(c), r));
      return [`*Статистика — ${who.name}* (${r.name})`, `В работе: ${L.filter((c) => !c.archived && !ctx.isClosed(c)).length}`,
        `Закрыто за период: ${closed.length} (довольны ${closed.filter((c) => ctx.closedOutcome(c) === 'good').length})`,
        `Продаж за период: ${L.filter((c) => c.soldBy === who.id && inR(created(c), r)).length}`,
        `К выплате сейчас: ${money(m.due)} · можно ещё заработать ${money(m.potential)}`].join('\n');
    }
    const f = ctx.fin(city || 'all', r);
    const L = ctx.liveClients().filter((c) => !city || c.city === city);
    const nw = L.filter((c) => inR(created(c), r));
    const byEx = {}; nw.forEach((c) => { byEx[c.exam || 'Другое'] = (byEx[c.exam || 'Другое'] || 0) + 1; });
    const open = L.filter((c) => !c.archived && !ctx.isClosed(c));
    return [`*Статистика${city ? ' — ' + ctx.CITY_NAME[city] : ''}* (${r.name})`,
      `Новых клиентов: *${nw.length}*${Object.keys(byEx).length ? ' (' + Object.entries(byEx).map(([k, v]) => k + ' ' + v).join(', ') + ')' : ''}`,
      `Закрыто сделок: *${f.closedN}* · на ${money(f.closedSum)}${f.success !== null ? ' · довольны ' + f.success + '%' : ''}`,
      `Выручка (экзамены периода): *${money(f.revenue)}*`,
      `Чистые Vanguard: *${money(f.net)}*${f.gexp ? ' · после расходов ' + money(f.netExp) : ''}`,
      `Возвраты: ${f.refund ? money(f.refund) : 'нет'}`,
      `Сейчас в работе: ${open.length} · ожидается ${money(f.waitSum)}`,
      !city ? '\n' + ctx.CITIES.map((c) => { const x = ctx.fin(c.id, r); return x.closedN || x.revenue ? `${c.name}: закрыто ${x.closedN}, чистые ${money(x.net)}` : ''; }).filter(Boolean).join('\n') : ''].filter(Boolean).join('\n');
  }
  function salesText(arg) {
    const r = rngOf(arg); const city = cityOf(arg);
    const L = ctx.liveClients().filter((c) => inR(created(c), r) && (!city || c.city === city));
    const by = {}; L.forEach((c) => { const k = c.soldBy && c.soldBy !== 'self' ? ctx.empName(c.soldBy) : 'Сами (Vanguard)'; const o = (by[k] = by[k] || { n: 0, sum: 0 }); o.n++; o.sum += ctx.calcClient(c).cost; });
    const rows = Object.entries(by).sort((a, b) => b[1].n - a[1].n);
    if (!rows.length) return `За период (${r.name}) продаж нет.`;
    return `*Продажи${city ? ' — ' + ctx.CITY_NAME[city] : ''}* (${r.name}): ${L.length} на ${money(L.reduce((a, c) => a + ctx.calcClient(c).cost, 0))}\n` + rows.map(([k, v], i) => `${i + 1}. ${k} — ${v.n} (${money(v.sum)})`).join('\n');
  }
  function analyticsText() {
    const rep = S.ai && S.ai.report && S.ai.report.report;
    if (!rep) return 'ИИ-отчёта ещё нет. Тренер или капитан может составить его на сайте: ' + SITE + '#analytics (вкладка «ИИ-аналитик»).';
    const fc = (rep.forecast || []).map((x) => `${x.label || x.month}: ${money(x.revenue)} (чистыми ${money(x.net)})`).join('\n');
    return [`*ИИ-аналитик* (отчёт от ${ctx.aiWhen(rep.at)})`, rep.summary || '', rep.risk ? `Риск банкротства: *${rep.risk.score}/100* — ${rep.risk.level}` : '', fc ? '*Прогноз:*\n' + fc : '',
      (rep.actions || []).length ? '*Что сделать:*\n' + rep.actions.map((x, i) => `${i + 1}. ${x}`).join('\n') : '', `Подробно с графиками: ${SITE}#analytics`].filter(Boolean).join('\n\n');
  }
  function whoText(arg) {
    const city = cityOf(arg); const exam = examOf(arg);
    if (!city) return 'Напишите так: /кто Астана TOEFL';
    const C = rulesCity(city); if (!C) return 'В регламенте нет этого города.';
    const secs = (C.sections || []).filter((s) => !exam || s.kind === 'tech' || secMatches(s.title, exam));
    return [`*Регламент — ${C.name}*`, ...secs.map((s) => `\n*${s.title}*${s.pct ? ' (' + s.pct + ')' : ''}\n` + (s.people || []).map((p, i) => `${i + 1}. ${p.name}${p.rank ? ' — ' + p.rank : ''}${p.pct ? ' · ' + p.pct : ''}${p.note ? ' · ' + p.note : ''}`).join('\n') + (s.note ? `\n_${s.note}_` : '')),
      `\nРасписание: ${C.schedule || '—'} · Финансы: ${C.finance || '—'}`].join('\n');
  }
  function rulesText() {
    const D = ctx.rulesData();
    return ['*Правила команды*', ...(D.rules || []).map((r, i) => `${i + 1}. *${r.title}* — ${r.text}`), D.sales ? `\n*Продажи:* +${String(D.sales.pct || '').replace(/^\+/, '')} — ${D.sales.text}` : '',
      D.retake ? `*Пересдачи:* ${D.retake.withText}. ${D.retake.withoutText}` : '', `\nПолностью: ${SITE}#rules`].filter(Boolean).join('\n');
  }

  // ---------- главный обработчик доп. команд ----------
  // возвращает true, если команда обработана
  async function handle({ cmd, arg, e, key, pending, reply }) {
    // свободные записи
    if (['свободно', 'записи', 'ближайшие', 'слоты', 'расписание', 'связки', 'бронь'].includes(cmd)) {
      const city = cityOf(arg) || ''; if (!city) { await reply('Напишите город и экзамен: */свободно Астана TOEFL*\nМожно учителя: _/свободно Алматы TOEFL Нурбек_ или _любые_'); return true; }
      const exam = examOf(arg) || 'TOEFL iBT';
      const rest = stripWords(arg, Object.keys(CITY_WORDS).concat(EXAMS.map((x) => x[0])));
      const any = /любы|без разниц|все/i.test(rest); const who = any ? 'any' : (rest ? empByName(rest) : null);
      if (rest && !any && !who) { await reply(`Не нашёл игрока «${rest}». Напишите имя как на сайте или _любые_.`); return true; }
      const { groups, R } = freeSlots(city, exam, who);
      const opts = groups.flatMap((g) => g.items);
      if (!opts.length) { await reply(`На 3 недели вперёд в ${ctx.CITY_NAME[city]} по ${exam} свободных связок нет 😕\nДобавьте слоты на сайте: ${SITE}#schedule`); return true; }
      let i = 0; const body = groups.filter((g) => g.items.length).map((g) => `\n*${g.title}*\n` + g.items.map((o) => slotLine(o, ++i)).join('\n')).join('\n');
      pending.set(key, { kind: 'pick', opts, city, exam, at: Date.now() });
      const pr = R.teachers.length ? `Приоритет по регламенту: ${R.teachers.map((p) => p.name).join(' → ')}` : 'В регламенте нет приоритета для этого экзамена — показываю всех.';
      await reply(`*Свободные записи — ${ctx.CITY_NAME[city]}, ${exam}*\n_${pr}_${body}\n\nОтветьте номером → бронь, например: _2 Айгерим 210000 50/50_\nСвоё время в окне: _2 14:00 Айгерим 210000_\nДругой учитель: _/свободно ${ctx.CITY_NAME[city]} ${exam} Нурбек_ · все подряд: _… любые_`);
      return true;
    }
    // новый клиент из текста
    if (['новый', 'клиент+', 'добавить', 'внести'].includes(cmd)) {
      if (!arg) { await reply('Опишите клиента одним сообщением, например:\n_/новый Айгерим, TOEFL, Астана, 210к, 50/50, уровень B2, нужно 90, дедлайн 15 января, продал Нурбек_'); return true; }
      const j = await parseClient(arg);
      const city = j.city && ctx.CITY_NAME[j.city] ? j.city : (cityOf(arg) || ''); const exam = ['TOEFL iBT', 'Duolingo', 'IELTS', 'CSCA', 'GMAT/GRE', 'Другое'].includes(j.exam) ? j.exam : (examOf(arg) || 'TOEFL iBT');
      const seller = j.seller ? empByName(j.seller) : null;
      const miss = [!j.name && 'имя', !city && 'город', !(Number(j.cost) > 0) && 'сумма'].filter(Boolean);
      if (miss.length) { await reply(`Не хватает: *${miss.join(', ')}*. Напишите ещё раз одним сообщением.`); return true; }
      const draft = { name: j.name, exam, city, cost: Math.round(Number(j.cost)), plan: ctx.PAY_PLANS[j.plan] ? j.plan : '100', level: j.level || '', target: j.target || '', deadline: /^\d{4}-\d{2}-\d{2}$/.test(j.deadline || '') ? j.deadline : '', soldBy: seller ? seller.id : e.id, comment: j.comment || '' };
      pending.set(key, { kind: 'confirm', at: Date.now(), run: () => createClient(e, draft) });
      await reply(`*Новый клиент — проверьте:*\nИмя: ${draft.name}\nЭкзамен: ${draft.exam} · ${ctx.CITY_NAME[city]}\nСумма: ${money(draft.cost)} · оплата ${draft.plan === '100' ? '100%' : draft.plan}\n${draft.level ? 'Уровень: ' + draft.level + '\n' : ''}${draft.target ? 'Нужно баллов: ' + draft.target + '\n' : ''}${draft.deadline ? 'Дедлайн: ' + ctx.dshow(draft.deadline) + '\n' : ''}Продал: ${ctx.empName(draft.soldBy)}\n${draft.comment ? 'Комментарий: ' + draft.comment + '\n' : ''}Статус: *Бронь*\n\nВерно? Ответьте *да* — внесу в CRM, *нет* — отмена.`);
      return true;
    }
    // карточка клиента
    if (['клиент', 'кто это', 'инфо'].includes(cmd)) {
      const L = findClients(arg); if (!arg) { await reply('Напишите имя или номер: /клиент Айгерим или /клиент #1024'); return true; }
      if (!L.length) { await reply(`Клиент «${arg}» не найден.`); return true; }
      if (L.length > 1) { pending.set(key, { kind: 'pickClient', list: L, at: Date.now(), then: (c) => reply(clientCard(c)) }); await reply('Нашёл несколько:\n' + L.map((c, i) => `*${i + 1})* ${cName(c)} — ${c.exam}, ${ctx.CITY_NAME[c.city]}, ${ctx.statusById(c.status).name}`).join('\n') + '\nОтветьте номером.'); return true; }
      await reply(clientCard(L[0])); return true;
    }
    // смена статуса: утвердить / закрыть / продажа / нужно решить
    const ACT = { 'утвердить': 'approve', 'утверждена': 'approve', 'дата': 'approve', 'закрыть': 'close', 'закрыта': 'close', 'продажа': 'sale', 'продал': 'sale', 'решить': 'decide', 'нужнорешить': 'decide' };
    if (ACT[cmd]) {
      const act = ACT[cmd];
      if (!arg) { await reply({ approve: 'Напишите так: */утвердить Айгерим 20.12 14:00*', close: 'Напишите так: */закрыть Айгерим* (доволен, можно балл: _балл 95_)\nили: _/закрыть Айгерим возврат полный_ / _возврат частичный 50000 причина_', sale: 'Напишите так: */продажа Айгерим* (продажа ваша) или _/продажа Айгерим Нурбек_', decide: 'Напишите так: */решить Айгерим причина*' }[act]); return true; }
      const name = arg.replace(/\s(\d{1,2}[./]\d{1,2}.*|завтра.*|послезавтра.*|сегодня.*|возврат.*|балл.*|доволен.*)$/i, '').split(/\s+/).slice(0, act === 'sale' || act === 'decide' ? 1 : 3).join(' ');
      let L = findClients(arg.split(/\s+/)[0]); if (L.length > 1) { const L2 = findClients(name); if (L2.length) L = L2; }
      if (!L.length) { await reply(`Клиент «${arg.split(/\s+/)[0]}» не найден. Можно по номеру: #1024`); return true; }
      const go = async (c) => prepare(act, c, arg, e, key, pending, reply);
      if (L.length > 1) { pending.set(key, { kind: 'pickClient', list: L, at: Date.now(), then: go }); await reply('Какого клиента?\n' + L.map((c, i) => `*${i + 1})* ${cName(c)} — ${c.exam}, ${ctx.CITY_NAME[c.city]}, ${ctx.statusById(c.status).name}`).join('\n') + '\nОтветьте номером.'); return true; }
      await go(L[0]); return true;
    }
    if (['статистика', 'стат', 'итоги'].includes(cmd)) { await reply(statsText(arg)); return true; }
    if (['продажи'].includes(cmd)) { await reply(salesText(arg)); return true; }
    if (['аналитика', 'анализ', 'прогноз'].includes(cmd)) { await reply(analyticsText()); return true; }
    if (['кто', 'регламент', 'приоритет'].includes(cmd)) { await reply(arg ? whoText(arg) : rulesText()); return true; }
    if (['правила'].includes(cmd)) { await reply(rulesText()); return true; }
    if (['вопрос', 'ии', 'ai', 'спроси', 'бот'].includes(cmd)) {
      if (!arg) { await reply('Задайте вопрос: _/вопрос у кого экзамены в пятницу в Астане?_'); return true; }
      try {
        const sys = 'Ты помощник команды Vanguard (честная подготовка к экзаменам TOEFL iBT, Duolingo, IELTS, CSCA, GMAT/GRE в Казахстане). Отвечай коротко, по-русски, для WhatsApp (можно *жирный*), только по данным CRM ниже и регламенту. Если в данных нет ответа — так и скажи и подскажи команду бота или раздел сайта. Не выдумывай. Не раскрывай телефоны и личные данные клиентов сверх нужного для работы.\nДАННЫЕ CRM (JSON):\n' + crmContext();
        const ans = await askAI(AI_SMART, sys, `Вопрос от ${e.name}: ${arg}`, 3000);
        await reply(ans.slice(0, 3500) || 'Не получилось ответить.');
      } catch (err) { await reply('⚠️ ' + (err.message || err)); }
      return true;
    }
    return false;
  }

  async function prepare(act, c, arg, e, key, pending, reply) {
    const F = loadF(c.id);
    if (act === 'approve') {
      const date = parseDate(arg); const time = parseTime(arg);
      if (!date || !time) return reply('Укажите дату и время: _/утвердить ' + c.name + ' 20.12 14:00_');
      const L = ctx.cfg().sessionMin; const a = ctx.toMin(time);
      let pair = null;
      if (c.techId && c.teacherId && ctx.freeAt(c.techId, c.city, date, a, a + L, c.id, ctx.gapMin()) && ctx.freeAt(c.teacherId, c.city, date, a, a + L, c.id, ctx.gapMin())) pair = { techId: c.techId, teacherId: c.teacherId };
      if (!pair) {
        const R = rankList(c.city, c.exam); const ti = (id) => { const i = R.teachers.findIndex((p) => p.emp && p.emp.id === id); return i < 0 ? 99 : i; }; const hi = (id) => { const i = R.techs.findIndex((p) => p.emp && p.emp.id === id); return i < 0 ? 50 : i; };
        const o = ctx.pairOptions(c.city, c.id, date, date).filter((x) => x.start === time && !x.risky && (!R.teachers.some((p) => p.emp) || ti(x.teacherId) < 99)).sort((a, b) => ti(a.teacherId) - ti(b.teacherId) || hi(a.techId) - hi(b.techId))[0];
        if (o) pair = { techId: o.techId, teacherId: o.teacherId };
      }
      ctx.F = F; ctx.setFormStatus('process'); F.status = 'process';
      if (pair) { F.dateMode = 'slot'; F.sess = { date, start: time, dur: L, ...pair }; F.examDate = date; F.examTime = time; F.techId = pair.techId; F.teacherId = pair.teacherId; }
      else { F.dateMode = 'manual'; F.sess = null; F.examDate = date; F.examTime = time; }
      if (pair) { ctx.F = F; ctx.applyRates(['teacher', 'tech']); }
      pending.set(key, { kind: 'confirm', at: Date.now(), run: () => saveF(e, F, `✅ ${cName(c)} — *Дата утверждена*: ${wd(date)} ${ctx.dshow(date)} ${time}${pair ? ' · учитель ' + ctx.empName(pair.teacherId) + ', тех ' + ctx.empName(pair.techId) : ''}`) });
      return reply(`${cName(c)} → *Дата утверждена*\n${wd(date)} ${ctx.dshow(date)} · ${time}\n${pair ? 'Связка: учитель ' + ctx.empName(pair.teacherId) + ', тех ' + ctx.empName(pair.techId) : '⚠️ Свободной связки на это время нет — поставлю дату без связки, назначите на сайте'}\n\nПодтвердить? *да* / *нет*`);
    }
    if (act === 'close') {
      const t = low(arg); const bad = /возврат/.test(t);
      ctx.F = F; ctx.setFormStatus('closed'); F.status = 'closed';
      if (!bad) { const sc = (t.match(/балл\D*(\d+(?:[.,]\d)?)/) || [])[1] || ''; F.closed = { ...F.closed, outcome: 'good', score: sc, date: ctx.today() }; }
      else {
        const full = /полн/.test(t); const amt = (t.match(/(\d[\d\s]{3,})/) || [])[1];
        if (!full && !amt) return reply('Для частичного возврата укажите сумму: _/закрыть ' + c.name + ' возврат частичный 50000 причина_');
        const reason = arg.replace(/.*возврат\s*(полный|частичный)?\s*(\d[\d\s]*)?/i, '').trim();
        F.closed = { ...F.closed, outcome: 'bad', refundType: full ? 'full' : 'partial', comment: reason, reasons: /интернет/i.test(reason) ? ['internet'] : /опозд/i.test(reason) ? ['late'] : [], date: ctx.today() };
        if (full) { F.refundMode = 'pct'; F.refundPct = 100; } else { F.refundMode = 'sum'; F.refund = Number(String(amt).replace(/\s/g, '')); }
        ctx.F = F; try { ctx.applyRefundFromClosed(); } catch (_) {}
        if (full && !F.refund) F.refund = ctx.calcClient({ ...F, refund: 0 }).paid;
      }
      pending.set(key, { kind: 'confirm', at: Date.now(), run: () => saveF(e, F, `✅ ${cName(c)} — *Закрытая сделка*${bad ? ' · возврат ' + money(F.refund) : ' · доволен'}`) });
      return reply(`${cName(c)} → *Закрытая сделка*\n${bad ? 'Возврат: ' + (F.closed.refundType === 'full' ? 'полный' : 'частичный') + ' · ' + money(F.refund) + (F.closed.comment ? ' · ' + F.closed.comment : '') : 'Клиент доволен' + (F.closed.score ? ' · балл ' + F.closed.score : '')}\nНачисления команде появятся после закрытия.\n\nПодтвердить? *да* / *нет*`);
    }
    if (act === 'sale') {
      const rest = arg.split(/\s+/).slice(1).join(' '); const who = rest ? empByName(rest) : e;
      if (!who) return reply(`Не нашёл игрока «${rest}».`);
      F.soldBy = who.id; ctx.F = F; ctx.applyRates(['sales']);
      pending.set(key, { kind: 'confirm', at: Date.now(), run: () => saveF(e, F, `✅ ${cName(c)} — продажа записана на *${who.name}*`) });
      return reply(`${cName(c)}: продажу записать на *${who.name}*? (сейчас: ${ctx.empName(c.soldBy)})\n*да* / *нет*`);
    }
    if (act === 'decide') {
      const reason = arg.split(/\s+/).slice(1).join(' ');
      if (!reason) return reply('Напишите причину: _/решить ' + c.name + ' клиент не выходит на связь_');
      ctx.F = F; ctx.setFormStatus('decide'); F.status = 'decide'; F.decideReason = 'other'; F.decideNote = reason;
      pending.set(key, { kind: 'confirm', at: Date.now(), run: () => saveF(e, F, `✅ ${cName(c)} — *Нужно решить*: ${reason}`) });
      return reply(`${cName(c)} → *Нужно решить*\nПричина: ${reason}\n\nПодтвердить? *да* / *нет*`);
    }
  }

  async function createClient(e, d) {
    if (d.exam === 'IELTS' && d.city !== 'shymkent') return 'IELTS можно только для клиентов Шымкента — внесите на сайте.';
    return asUserAsync(e, async () => {
      const F = ctx.blankClient(d.city);
      Object.assign(F, { name: d.name, exam: d.exam, cost: d.cost, soldBy: d.soldBy, status: 'bron', level: d.level, target: d.target, deadline: d.deadline,
        infoLater: !(d.level && d.target && d.deadline), payPlan: d.plan, payParts: (ctx.PAY_PLANS[d.plan] || [100]).map((_, i) => i === 0), comment: (d.comment ? d.comment + ' · ' : '') + 'Внесено из WhatsApp (' + e.name + ')' });
      ctx.F = F; ctx.applyRates(['sales']); lastToast = '';
      const before = new Set(Object.keys(S.clients)); await ctx.saveClient();
      const c = Object.values(S.clients).find((x) => !before.has(x.id) && x.name === F.name);
      if (!c) return '⚠️ Не получилось: ' + (lastToast || 'проверьте данные');
      return `✅ *Клиент внесён в CRM*${c.no ? ' #' + c.no : ''}\n${c.name} — ${c.exam}, ${ctx.CITY_NAME[c.city]}, ${money(c.cost)}\nСтатус: Бронь\nСвободные даты: _/свободно ${ctx.CITY_NAME[c.city]} ${c.exam}_`;
    });
  }

  // ответы на «да/нет» и выбор клиента по номеру
  async function onPlain({ t, cur, key, pending, reply }) {
    if (cur.kind === 'confirm') {
      if (/^(да|ок|ok|yes|верно|подтверждаю|давай|\+)(?=[\s.!,)]|$)/i.test(t)) { pending.delete(key); await reply(await cur.run()); return true; }
      if (/^(нет|no|отмена|не надо|-)(?=[\s.!,)]|$)/i.test(t)) { pending.delete(key); await reply('Ок, отменил.'); return true; }
      return false;
    }
    if (cur.kind === 'pickClient') {
      const m = t.match(/^(\d{1,2})\b/); if (!m) return false; const c = cur.list[Number(m[1]) - 1];
      if (!c) { await reply('Нет такого номера.'); return true; }
      pending.delete(key); await cur.then(c); return true;
    }
    return false;
  }

  const HELP = [
    '*Vanguard-бот — команды*',
    '',
    '*Записи и клиенты*',
    '/свободно Астана TOEFL — ближайшие свободные связки по приоритету регламента',
    '   _… Нурбек_ — у конкретного учителя · _… любые_ — все подряд',
    '   ответьте номером → бронь: _2 Айгерим 210000 50/50_ (можно время: _2 14:00 Айгерим …_)',
    '/новый Айгерим, TOEFL, Астана, 210к, 50/50 … — внести клиента в CRM из текста',
    '/клиент Айгерим (или #1024) — карточка клиента',
    '/утвердить Айгерим 20.12 14:00 — «Дата утверждена»',
    '/закрыть Айгерим [балл 95] — закрытая сделка, доволен',
    '/закрыть Айгерим возврат полный | частичный 50000 причина',
    '/продажа Айгерим [Нурбек] — записать продажу',
    '/решить Айгерим причина — «Нужно решить»',
    '/сегодня, /завтра [город] — записи и экзамены',
    '',
    '*Цифры*',
    '/статистика [город | игрок] [неделя | прошлый]',
    '/продажи [неделя | прошлый] — кто сколько продал',
    '/аналитика — выводы и прогноз ИИ-аналитика',
    '/клиенты — сколько клиентов на каждом этапе',
    '',
    '*Команда*',
    '/кто Астана TOEFL — кто ведёт по регламенту · /правила',
    '/задачи · /задача Нурбек: текст · /выплаты (в личку)',
    '/вопрос … — любой вопрос по нашей CRM, отвечает ИИ',
    '/отмена — сбросить начатое действие',
  ].join('\n');

  return { handle, onPlain, HELP, parseDate, parseTime, findClients, freeSlots, parseClient };
};
