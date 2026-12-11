// Vanguard WhatsApp-бот.
// Сидит в группах WhatsApp, отвечает на команды команды (/расписание, /сегодня …)
// и записывает брони прямо в базу сайта — теми же функциями, что работают на сайте.
'use strict';
const path = require('path');
const fs = require('fs');
const pino = require('pino');
const QR = require('qrcode');
const { createClient } = require('@supabase/supabase-js');
const {
  default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');
const { load } = require('./sitelogic');

const ROOT = process.env.SITE_ROOT || path.join(__dirname, '..');
const AUTH_DIR = path.join(__dirname, 'auth');
const SITE = process.env.SITE_URL || 'https://yelzhas2003.github.io/Vanguard/';
const LOGIN = process.env.BOT_LOGIN || '';
const PASS = process.env.BOT_PASSWORD || '';
const log = pino({ level: process.env.LOG_LEVEL || 'info' });

// ---------- логика сайта ----------
const { ctx, ok } = load(path.join(ROOT, 'index.html'));
const S = ctx.S;
let lastToast = '';
Object.assign(ctx, {
  toast: (m) => { lastToast = String(m || ''); },
  closeModal() {}, drawClientForm() {}, render() {}, schedule() {},
  momentBron() {}, momentWin() {}, momentDecide() {}, celebrate() {}, cheerBron() {}, calmDecide() {},
});
log.info({ functions: ok }, 'логика сайта загружена');
const BASE = ctx.BASE;
const STATE = BASE + '/bot/state';

// ---------- база (Supabase) ----------
let sb;
async function connectDb(client, login, pass) {
  login = login || LOGIN; pass = pass || PASS;
  if (!login || !pass) throw new Error('Нет BOT_LOGIN / BOT_PASSWORD в настройках бота');
  sb = client || createClient(ctx.SUPABASE_URL, ctx.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: true } });
  const { data, error } = await sb.auth.signInWithPassword({ email: ctx.loginToEmail(login), password: pass });
  if (error) throw new Error('Вход бота в базу не удался: ' + error.message);
  const st = ctx.makeStore(sb);
  S.db = st.db; S.uid = data.user.id; S.botUid = data.user.id; S.canWrite = true; S.route = 'bot';
  const col = (name, key) => S.db.collection(BASE + '/' + name).onSnapshot((snap) => {
    const o = {}; snap.docs.forEach((d) => { o[d.id] = { id: d.id, ...d.data() }; });
    S[key] = o; S.got[key] = true;
  });
  col('employees', 'emps'); col('clients', 'clients'); col('expenses', 'expenses'); col('periods', 'periods');
  col('payments', 'payments'); col('schedule', 'sched'); col('leads', 'leads'); col('tasks', 'tasks'); col('viewers', 'viewers');
  S.db.doc(BASE + '/config/app').onSnapshot((d) => { S.config = d.exists ? d.data() : null; S.got.config = true; });
  S.db.doc(BASE + '/config/rules').onSnapshot((d) => { S.rules = d.exists ? d.data() : null; });
  col('ai', 'ai'); col('bonuses', 'bonuses');
  S.db.doc(STATE).onSnapshot((d) => { BOT = d.exists ? d.data() : {}; onStateChange(); });
  await st.loadAll();
  st.startRealtime();
  log.info('база подключена');
}
let BOT = {};
async function setState(patch) {
  try {
    const cur = await S.db.doc(STATE).get();
    if (cur.exists) await S.db.doc(STATE).update(patch); else await S.db.doc(STATE).set({ groups: {}, ...patch });
  } catch (e) { log.warn({ e: String(e && e.message || e) }, 'не удалось записать статус'); }
}

// ---------- помощники ----------
const digits = (s) => String(s || '').replace(/\D/g, '');
function normPhone(s) { let d = digits(s); if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1); if (d.length === 10) d = '7' + d; return d; }
function empByWa(idStr) {
  const raw = String(idStr || '').split('@')[0].split(':')[0];
  const ph = normPhone(raw);
  return ctx.liveEmps().find((e) => {
    if (!e.wa) return false;
    const w = normPhone(e.wa);
    return (w && ph && w.slice(-10) === ph.slice(-10)) || digits(e.wa) === digits(raw);
  }) || null;
}
const isOwnerEmp = (e) => e && ((e.roles || []).includes('owner') || e.access === 'captain');
function asUser(e, fn) { const keep = S.uid; S.uid = (e && e.userId) || S.botUid; try { return fn(); } finally { S.uid = keep; } }
async function asUserAsync(e, fn) { const keep = S.uid; S.uid = (e && e.userId) || S.botUid; try { return await fn(); } finally { S.uid = keep; } }
const CITY_WORDS = { 'астан': 'astana', 'алмат': 'almaty', 'шымк': 'shymkent', 'чимк': 'shymkent', 'бишк': 'bishkek', 'регион': 'regions', 'другие': 'regions', 'остальн': 'regions' };
function cityFromText(t) { t = String(t || '').toLowerCase(); for (const k in CITY_WORDS) if (t.includes(k)) return CITY_WORDS[k]; return ''; }
function defaultCity(e) {
  if (!e) return '';
  const cs = e.rolesByCity ? Object.keys(e.rolesByCity).filter((c) => (e.rolesByCity[c] || []).length) : (e.cities || []);
  return cs.length === 1 ? cs[0] : '';
}
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const wd = (d) => WD[(new Date(d + 'T00:00:00').getDay() + 6) % 7];
const dd = (d) => ctx.dshow(d).slice(0, 5);
const money = (v) => ctx.money(v);
function parseAmount(t) {
  const m = String(t).toLowerCase().match(/(\d[\d\s.,]*)\s*(к|k|тыс|тысяч)?/);
  if (!m) return 0; let n = Number(m[1].replace(/[\s.,]/g, '')); if (m[2]) n *= 1000; return n;
}
const EXAM_WORDS = [['csca', 'CSCA'], ['цска', 'CSCA'], ['gmat', 'GMAT/GRE'], ['гмат', 'GMAT/GRE'], ['gre', 'GMAT/GRE'], ['джиарии', 'GMAT/GRE'], ['toefl', 'TOEFL iBT'], ['тоефл', 'TOEFL iBT'], ['тофл', 'TOEFL iBT'], ['duolingo', 'Duolingo'], ['дуолинго', 'Duolingo'], ['ielts', 'IELTS'], ['айлтс', 'IELTS']];
const PLANS = ['40/30/30', '50/50', '60/40'];

// ---------- команды ----------
const HELP = [
  '*Команды Vanguard-бота*',
  '/расписание Астана — свободные связки на 2 недели (город можно не писать, если он у вас один)',
  'Ответьте номером варианта, затем: имя, экзамен, сумма, оплата — бот сам создаст бронь на сайте',
  '   например: _2 Айгерим TOEFL 210000 50/50_',
  '/сегодня, /завтра — записи и экзамены (можно добавить город)',
  '/клиенты — сколько клиентов на каждом этапе',
  '/задачи — мои задачи',
  '/задача Нурбек: позвонить клиенту — поставить задачу',
  '/выплаты — сколько мне к выплате (придёт в личку)',
  '/отмена — сбросить начатую бронь',
].join('\n');

const pending = new Map(); // ключ: чат|отправитель
const PKEY = (jid, who) => jid + '|' + who;

function freeOptions(city, e) {
  const td = ctx.today();
  let list = ctx.pairOptions(city, null, td, ctx.addDays(td, 14)).filter((o) => !o.risky);
  list.forEach((o) => { o.score = ctx.prioScore(o, city); });
  list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start) || b.score - a.score);
  const seen = new Set(); const perDay = {}; const out = [];
  for (const o of list) { const k = o.date + o.start; if (seen.has(k) || (perDay[o.date] || 0) >= 3) continue; seen.add(k); perDay[o.date] = (perDay[o.date] || 0) + 1; out.push(o); if (out.length >= 9) break; }
  return out;
}
function optLine(o, i) { return `*${i + 1})* ${wd(o.date)} ${dd(o.date)} · ${o.start} · ${ctx.empName(o.techId)} + ${ctx.empName(o.teacherId)}${o.score ? ' ⭐' : ''}`; }

function dayText(date, city) {
  const its = ctx.buildItems(date, date, { free: false, ev: (x) => !city || !x.city || x.city === city || x.city === 'all', cl: (c) => !city || c.city === city })
    .filter((x) => !x.free).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const head = `*${date === ctx.today() ? 'Сегодня' : 'Завтра'}, ${wd(date)} ${dd(date)}*${city ? ' · ' + ctx.CITY_NAME[city] : ''}`;
  if (!its.length) return head + '\nЗаписей нет ✌️';
  return head + '\n' + its.map((x) => `• ${x.start || '—'} ${x.type}${x.title ? ' — *' + x.title + '*' : ''}${x.who ? ' · ' + x.who : ''}${x.arrive ? ' · на месте ' + x.arrive : ''}${!city && x.city && ctx.CITY_NAME[x.city] ? ' · ' + ctx.CITY_NAME[x.city] : ''}`).join('\n');
}

function clientsText() {
  const L = ctx.liveClients().filter((c) => !c.archived && !ctx.isClosed(c));
  const st = ctx.cfg().statuses.filter((s) => s.id !== 'closed');
  const by = (city) => st.map((s) => `${s.name}: ${L.filter((c) => (!city || c.city === city) && ctx.statusById(c.status).id === s.id).length}`).join(' · ');
  return `*Клиенты в работе: ${L.length}*\n` + ctx.CITIES.map((c) => `${c.name} — ${by(c.id)}`).join('\n');
}

function tasksText(e) {
  return asUser(e, () => {
    const me = ctx.meId();
    const mine = ctx.liveTasks().filter((t) => t.assigneeId === me && t.status !== 'done');
    const byMe = ctx.liveTasks().filter((t) => t.createdBy === me && t.status === 'review');
    if (!mine.length && !byMe.length) return 'У вас нет открытых задач 👌';
    let s = '';
    if (mine.length) s += '*Мои задачи:*\n' + mine.map((t) => `• ${t.title} — _${t.declined ? 'отказано' : ctx.taskSt(t.status).name}_${t.due ? ' · до ' + dd(t.due) : ''}`).join('\n');
    if (byMe.length) s += (s ? '\n\n' : '') + '*Ждут моей проверки:*\n' + byMe.map((t) => `• ${t.title} — ${ctx.taskWho(t.assigneeId)}`).join('\n');
    return s + '\n\nОтметить можно на сайте: ' + SITE + '#tasks';
  });
}

async function createTask(e, arg) {
  const m = arg.match(/^([^:—-]+?)\s*[:—-]\s*(.+)$/s);
  if (!m) return 'Напишите так: /задача Нурбек: позвонить клиенту';
  const who = m[1].trim().toLowerCase(), title = m[2].trim();
  const me = who === 'я' || who === 'мне' || who === 'себе' ? e : ctx.liveEmps().find((x) => (x.name || '').toLowerCase().startsWith(who));
  if (!me) return `Не нашёл игрока «${m[1].trim()}». Напишите имя как на сайте.`;
  await asUserAsync(e, async () => {
    const id = ctx.newId('tasks'); const now = ctx.nowIso();
    await ctx.setDoc(BASE + '/tasks/' + id, { title, desc: 'Поставлено из WhatsApp', assigneeId: me.id, due: '', deleted: false, updatedAt: now, createdAt: now,
      createdBy: e.id, status: 'sent', statusAt: now, history: [{ at: now, by: e.id, act: 'передано → ' + ctx.taskWho(me.id) + ' (WhatsApp)', note: '' }] });
  });
  return `✅ Задача для *${me.name}*: ${title}`;
}

function payText(e) {
  const m = ctx.empMoney(e.id);
  return `*${e.name}, ваши деньги:*\nК выплате сейчас: *${money(m.due)}*\nЗаработано всего: ${money(m.earned)}\nУже выплачено: ${money(m.paid)}\nМожете ещё заработать: ${money(m.potential)} (${m.openN} в работе)`;
}

function parseDetails(t) {
  let s = ' ' + String(t || '').trim() + ' ';
  let exam = ''; for (const [w, full] of EXAM_WORDS) { const re = new RegExp('\\s' + w + '\\S*', 'i'); if (re.test(s)) { exam = full; s = s.replace(re, ' '); break; } }
  let plan = '100'; for (const p of PLANS) if (s.includes(p)) { plan = p; s = s.replace(p, ' '); }
  s = s.replace(/\s100\s?%?\s/, ' ');
  const amt = parseAmount(s); if (amt) s = s.replace(/(\d[\d\s.,]*)\s*(к|k|тыс|тысяч)?/i, ' ');
  const name = s.replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim();
  return { name, exam, amount: amt, plan };
}

async function book(e, o, city, det) {
  if (det.exam === 'IELTS') return 'IELTS оформляется на сайте (там свой организатор и куратор).';
  const a = ctx.toMin(o.start), b = a + ctx.num(o.dur);
  if (!(ctx.freeAt(o.techId, city, o.date, a, b, '_new', ctx.gapMin()) && ctx.freeAt(o.teacherId, city, o.date, a, b, '_new', ctx.gapMin())))
    return '😕 Это время уже заняли. Напишите /расписание ещё раз — покажу свежие варианты.';
  return asUserAsync(e, async () => {
    const F = ctx.blankClient(city);
    Object.assign(F, {
      name: det.name, exam: det.exam || 'TOEFL iBT', cost: det.amount, soldBy: e.id, status: 'bron', infoLater: true,
      payPlan: det.plan, payParts: (ctx.PAY_PLANS[det.plan] || [100]).map((_, i) => i === 0),
      dateMode: 'slot', sess: { date: o.date, start: o.start, dur: o.dur, techId: o.techId, teacherId: o.teacherId },
      examDate: o.date, examTime: o.start, techId: o.techId, teacherId: o.teacherId,
      comment: 'Бронь из WhatsApp (' + e.name + ')',
    });
    ctx.F = F;
    ctx.applyRates(['teacher', 'tech', 'sales']);
    lastToast = '';
    const before = new Set(Object.keys(S.clients));
    await ctx.saveClient();
    const created = Object.values(S.clients).find((c) => !before.has(c.id) && c.name === F.name);
    if (!created) return '⚠️ Не получилось: ' + (lastToast || 'проверьте данные');
    const n = ctx.liveClients().filter((c) => String(c.createdAt || '').slice(0, 7) === ctx.today().slice(0, 7)).length;
    return `✅ *Есть бронь!*${created.no ? ' #' + created.no : ''}\n${F.name} — ${F.exam}, ${money(F.cost)}${det.plan !== '100' ? ' (' + det.plan + ')' : ''}\n${wd(o.date)} ${dd(o.date)} · ${o.start} · ${ctx.empName(o.techId)} + ${ctx.empName(o.teacherId)}\n${ctx.CITY_NAME[city]}${n >= 5 ? `\n🔥 Это уже ${n}-я бронь за месяц` : ''}\n\nКарточка на сайте: ${SITE}#${city}`;
  });
}

const X = require('./extra')({ ctx, S, BASE, SITE, log, asUserAsync, book });

async function handleText(chat, who, e, text, isGroup, reply, dm) {
  const t = text.trim(); const key = PKEY(chat, who); const p = pending.get(key);
  if (p && Date.now() - p.at > 20 * 60 * 1000) pending.delete(key);
  const cur = pending.get(key);
  if (!t.startsWith('/')) {
    if (!cur) return;
    if (await X.onPlain({ t, cur, key, pending, reply })) return;
    if (cur.kind === 'pick') {
      const m = t.match(/^(\d{1,2})\b\s*(.*)$/s); if (!m) return;
      let o = cur.opts[Number(m[1]) - 1]; if (!o) return reply('Нет такого варианта. Напишите номер из списка.');
      let rest = m[2]; const tm = rest.match(/^\s*(\d{1,2}):(\d{2})\b/);
      if (tm) {
        const want = ctx.pad(Number(tm[1])) + ':' + tm[2]; rest = rest.slice(tm[0].length);
        if (o.last && (want < o.start || want > o.last)) return reply(`В этом окне можно начать с ${o.start} до ${o.last}.`);
        o = { ...o, start: want };
      }
      const det = parseDetails(rest); if (!det.exam && cur.exam) det.exam = cur.exam;
      if (det.name && det.amount) { pending.delete(key); return reply(await book(e, o, cur.city, det)); }
      pending.set(key, { kind: 'details', o, city: cur.city, exam: cur.exam, at: Date.now() });
      return reply(`Держу ${wd(o.date)} ${dd(o.date)} · ${o.start} · ${ctx.empName(o.techId)} + ${ctx.empName(o.teacherId)}.\nНапишите одной строкой: *имя, экзамен, сумма, оплата*\nНапример: _Айгерим TOEFL 210000 50/50_`);
    }
    if (cur.kind === 'details') {
      const det = parseDetails(t); if (!det.exam && cur.exam) det.exam = cur.exam;
      if (!det.name || !det.amount) return reply('Не хватает имени или суммы. Пример: _Айгерим 210000 50/50_');
      pending.delete(key); return reply(await book(e, cur.o, cur.city, det));
    }
    return;
  }
  const [cmd0, ...rest] = t.slice(1).split(/\s+/); const cmd = cmd0.toLowerCase(); const arg = rest.join(' ');
  if (['помощь', 'help', 'команды', 'start', 'старт', 'меню'].includes(cmd)) return reply(X.HELP);
  if (cmd !== 'отмена' && await X.handle({ cmd, arg, e, key, pending, reply })) return;
  if (cmd === 'отмена') { pending.delete(key); return reply('Ок, отменил.'); }
  if (['расписание', 'свободно', 'связки', 'бронь'].includes(cmd)) {
    const city = cityFromText(arg) || defaultCity(e);
    if (!city) return reply('Укажите город: /расписание Астана (или Алматы, Шымкент, Бишкек, Остальные регионы)');
    const opts = freeOptions(city, e);
    if (!opts.length) return reply(`На ближайшие 2 недели в ${ctx.CITY_NAME[city]} свободных связок нет 😕\nДобавьте слоты на сайте: ${SITE}#schedule`);
    pending.set(key, { kind: 'pick', opts, city, at: Date.now() });
    return reply(`Здравствуйте! *Свободные связки — ${ctx.CITY_NAME[city]}:*\n` + opts.map(optLine).join('\n') + '\n\nОтветьте номером, например: _1_ или сразу _1 Айгерим TOEFL 210000 50/50_\n⭐ — приоритетная связка');
  }
  if (cmd === 'сегодня') return reply(dayText(ctx.today(), cityFromText(arg)));
  if (cmd === 'завтра') return reply(dayText(ctx.addDays(ctx.today(), 1), cityFromText(arg)));
  if (cmd === 'клиенты') return reply(clientsText());
  if (cmd === 'задачи') return reply(tasksText(e));
  if (cmd === 'задача') return reply(await createTask(e, arg));
  if (cmd === 'выплаты' || cmd === 'деньги') { await dm(payText(e)); if (isGroup) return reply('Отправил вам в личку 📩'); return; }
  return reply('Не знаю такую команду. Напишите /помощь');
}

// ---------- WhatsApp ----------
let sock = null; let connecting = false; const warned = new Map();
function textOf(m) {
  const msg = m.message || {}; const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg;
  return inner.conversation || inner.extendedTextMessage?.text || inner.imageMessage?.caption || inner.videoMessage?.caption || '';
}
async function syncGroups() {
  try {
    const all = await sock.groupFetchAllParticipating(); const old = (BOT && BOT.groups) || {}; const g = {};
    Object.values(all).forEach((x) => { g[x.id.replace(/\./g, '_')] = { jid: x.id, name: x.subject || 'Группа', on: old[x.id.replace(/\./g, '_')] ? old[x.id.replace(/\./g, '_')].on !== false : true }; });
    await setState({ groups: g });
  } catch (e) { log.warn({ e: String(e) }, 'группы не получены'); }
}
function groupOn(jid) { const g = (BOT.groups || {})[jid.replace(/\./g, '_')]; return !g || g.on !== false; }

async function onMessage(m) {
  if (!m.message || m.key.fromMe) return;
  const chat = m.key.remoteJid || ''; if (chat === 'status@broadcast') return;
  const isGroup = chat.endsWith('@g.us');
  const text = textOf(m); if (!text) return;
  const ids = isGroup ? [m.key.participantPn, m.key.participantAlt, m.key.participant, m.participant] : [m.key.senderPn, m.key.remoteJidAlt, chat];
  const who = ids.find(Boolean) || ''; let e = null; for (const x of ids) { if (x && (e = empByWa(x))) break; }
  const reply = (t) => sock.sendMessage(chat, { text: t }, { quoted: m });
  const dmJid = (ids.find((x) => x && x.endsWith('@s.whatsapp.net'))) || (isGroup ? null : chat);
  const dm = (t) => sock.sendMessage(dmJid || chat, { text: t });
  // приглашение в группу ссылкой — только от тренера/капитана
  const inv = text.match(/chat\.whatsapp\.com\/([A-Za-z0-9]{10,})/);
  if (inv && !isGroup) {
    if (!isOwnerEmp(e)) return reply('Добавлять бота в группы может только тренер или капитан.');
    try { await sock.groupAcceptInvite(inv[1]); await reply('✅ Вступил в группу. Напишите там /помощь'); setTimeout(syncGroups, 3000); } catch (err) { await reply('Не получилось вступить по ссылке: ' + (err.message || err)); }
    return;
  }
  if (isGroup && !groupOn(chat)) return;
  const isCmd = text.trim().startsWith('/');
  if (!e) {
    if (!isCmd) return;
    const raw = String(who).split('@')[0].split(':')[0];
    if (Date.now() - (warned.get(raw) || 0) < 60 * 60 * 1000) return; warned.set(raw, Date.now());
    return reply(`Я не узнаю ваш номер 🙈\nПопросите тренера: сайт → «Игроки» → ваша карточка → поле «WhatsApp» → впишите *${raw}*`);
  }
  try { await handleText(chat, who, e, text, isGroup, reply, dm); } catch (err) { log.error({ err: String(err && err.stack || err) }, 'ошибка команды'); await reply('⚠️ Что-то пошло не так. Попробуйте ещё раз или сделайте на сайте.'); }
}

async function startWa() {
  if (connecting) return; connecting = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version; try { ({ version } = await fetchLatestBaileysVersion()); } catch (_) {}
    sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), browser: ['Vanguard', 'Chrome', '1.0'], markOnlineOnConnect: false, syncFullHistory: false });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u) => {
      if (u.qr) { const img = await QR.toDataURL(u.qr, { margin: 1, width: 360 }); await setState({ status: 'qr', qr: img, qrAt: ctx.nowIso() }); log.info('нужен QR — откройте сайт → Настройки → WhatsApp-бот'); }
      if (u.connection === 'open') { await setState({ status: 'online', qr: '', me: (sock.user && sock.user.id || '').split(':')[0].split('@')[0], beat: ctx.nowIso() }); log.info('WhatsApp подключён'); syncGroups(); }
      if (u.connection === 'close') {
        const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
        sock = null; connecting = false;
        if (code === DisconnectReason.loggedOut) { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); await setState({ status: 'offline', me: '', qr: '' }); log.warn('бот вышел из WhatsApp — нужен новый QR'); }
        setTimeout(startWa, code === DisconnectReason.loggedOut ? 1000 : 5000);
      }
    });
    sock.ev.on('messages.upsert', ({ messages, type }) => { if (type !== 'notify') return; messages.forEach((m) => onMessage(m).catch((e) => log.error(String(e)))); });
    sock.ev.on('groups.upsert', () => syncGroups());
    sock.ev.on('groups.update', () => syncGroups());
  } finally { connecting = false; }
}
async function onStateChange() {
  if (BOT && BOT.cmd === 'logout') {
    await setState({ cmd: '' });
    try { if (sock) await sock.logout(); } catch (_) {}
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    await setState({ status: 'offline', me: '', qr: '' });
    setTimeout(startWa, 1500);
  }
}

if (require.main !== module) { module.exports = { ctx, S, connectDb, handleText, parseDetails, freeOptions, X }; } else (async () => {
  await connectDb();
  await startWa();
  setInterval(() => { if (sock && sock.user) setState({ beat: ctx.nowIso(), status: 'online' }); }, 5 * 60 * 1000);
})().catch((e) => { log.error(String(e && e.message || e)); process.exit(1); });
