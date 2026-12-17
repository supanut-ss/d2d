import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  categoriesOf, categoryName, fixedOf, headsOf, maxCategories, maxHeads, newCategoryId, autoPot, contribOf, contribTotal, expenseWeights, potOf, receiptAmount, summarize, weightOf,
} from "./party-expenses-logic.mjs";
import "./styles/party-expenses.css";

const api = "/party-expenses/";
const id = location.hash.slice(1);
const moneyFormat = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB" });
const money = cents => moneyFormat.format(cents / 100);
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok" }).format(new Date());
const dmy = date => date.split("-").reverse().join("/");
const link = partyId => "/party-expenses/#" + partyId;
const paths = {
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  share: "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 15V3M7.5 7.5L12 3l4.5 4.5",
  camera: "M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  file: "M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3",
};
const Icon = ({ name }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;

const themeKey = "d2d.party-expenses.theme";
const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const currentTheme = () => document.documentElement.dataset.theme ?? (systemDark() ? "dark" : "light");
const themeColors = { light: "#6a4bff", dark: "#140c2e" };
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => { meta.content = themeColors[theme]; meta.removeAttribute("media"); });
}
try { const saved = localStorage.getItem(themeKey); if (saved === "light" || saved === "dark") applyTheme(saved); } catch { /* follow the system */ }

const creatorKey = "d2d.party-expenses.creator";
const savedCreator = () => { try { return localStorage.getItem(creatorKey) ?? ""; } catch { return ""; } };

const pinField = { name: "pin", label: "PIN 6 หลักของงานนี้", type: "password", inputMode: "numeric", pattern: "[0-9]{6}", maxLength: 6 };

async function request(path, method = "GET", body, pin) {
  const response = await fetch(api + path, {
    method, cache: "no-store",
    headers: { ...(body && { "Content-Type": "application/json" }), ...(pin && { "X-Party-Pin": pin }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const problem = new Error(response.status === 409
      ? "งานนี้ถูกอัปเดตจากอีกเครื่อง กรุณาโหลดหน้าใหม่ก่อนบันทึก"
      : response.status === 404 ? "ไม่พบงานนี้ กรุณาตรวจสอบลิงก์"
      : response.status === 403 ? "PIN ไม่ถูกต้อง"
      : response.status === 429 ? "ใส่ PIN ผิดหลายครั้งหรือเรียกบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่"
      : "ติดต่อระบบบันทึกไม่ได้ กรุณาลองอีกครั้ง");
    problem.code = response.status === 403 ? "pin" : response.status === 429 ? "locked" : "other";
    throw problem;
  }
  return response.status === 204 ? null : response.json();
}

/** The party after a name changes, in every place the name is used. */
function renamePerson(party, from, to) {
  const swap = name => name === from ? to : name;
  const rekey = table => table && Object.fromEntries(Object.entries(table).map(([name, value]) => [swap(name), value]));
  return {
    ...party, people: party.people.map(swap), heads: rekey(party.heads), fixed: rekey(party.fixed), pool: rekey(party.pool), contrib: rekey(party.contrib),
    expenses: party.expenses.map(item => ({ ...item, payer: swap(item.payer), members: item.members.map(swap) })),
  };
}

/** The party without that person, or the reason it cannot be done. */
function withoutPerson(party, name) {
  if (party.people.length < 2) return { problem: "ต้องมีผู้ร่วมงานอย่างน้อย 1 คน" };
  if (contribOf(party, name) > 0) return { problem: `${name} มีเงินกลางที่ออกไว้ ${money(contribOf(party, name))} กรุณาตั้งเป็น 0 ก่อนเอาออก` };
  const paid = party.expenses.filter(item => item.payer === name).length;
  if (paid) return { problem: `${name} เป็นคนออกเงินใน ${paid} รายการ กรุณาเปลี่ยนคนออกเงินในรายการเหล่านั้นก่อน` };
  const alone = party.expenses.filter(item => item.members.length === 1 && item.members[0] === name).length;
  if (alone) return { problem: `มี ${alone} รายการที่หารกับ ${name} คนเดียว กรุณาแก้หรือลบรายการเหล่านั้นก่อน` };
  const drop = table => { if (!table) return table; const { [name]: _, ...rest } = table; return rest; };
  return {
    affected: party.expenses.filter(item => item.members.includes(name)).length,
    party: { ...party, people: party.people.filter(person => person !== name), heads: drop(party.heads), fixed: drop(party.fixed), pool: drop(party.pool), contrib: drop(party.contrib),
      expenses: party.expenses.map(item => ({ ...item, members: item.members.filter(member => member !== name) })) },
  };
}

function App() {
  const [snapshot, setSnapshot] = useState(null);
  const [category, setCategory] = useState("food");
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [scanStatus, setScanStatus] = useState("");
  const [share, setShare] = useState(false);
  const [parties, setParties] = useState(null);
  const [asking, setAsking] = useState(null);
  const [theme, setTheme] = useState(currentTheme);
  const dialog = useRef(null);
  const askDialog = useRef(null);
  const poolDialog = useRef(null);
  const [poolForm, setPoolForm] = useState(null);
  const trigger = useRef(null);
  const party = snapshot?.party;
  const summary = party && summarize(party);
  const cats = party ? categoriesOf(party) : [];
  const current = cats.some(item => item.id === category) ? category : cats[0]?.id;

  useEffect(() => {
    const reload = () => location.reload();
    window.addEventListener("hashchange", reload);
    let active = true;
    (id ? request(id).then(data => { if (active) setSnapshot(data); }) : request("list").then(data => { if (active) setParties(data); }))
      .catch(problem => { if (active) setError(problem.message); });
    return () => {
      active = false;
      window.removeEventListener("hashchange", reload);
    };
  }, []);

  useEffect(() => {
    if (!asking) return;
    document.body.classList.add("modal-open");
    askDialog.current.showModal();
    askDialog.current.querySelector("input")?.focus();
  }, [asking]);

  useEffect(() => {
    if (!poolForm || poolDialog.current.open) return;
    document.body.classList.add("modal-open");
    poolDialog.current.showModal();
  }, [poolForm]);

  function openPool() {
    setError("");
    setPoolForm({
      pin: "", message: "", manual: Boolean(party.pot),
      contrib: Object.fromEntries(party.people.map(name => [name, contribOf(party, name) ? (contribOf(party, name) / 100).toFixed(2) : ""])),
      alloc: Object.fromEntries(cats.map(item => [item.id, potOf(party, item.id) ? (potOf(party, item.id) / 100).toFixed(2) : ""])),
    });
  }

  const toCents = text => Math.round(Number(text || 0) * 100);
  const poolGiven = form => party.people.reduce((sum, name) => sum + toCents(form.contrib[name]), 0);
  const poolSpread = form => cats.reduce((sum, item) => sum + toCents(form.alloc[item.id]), 0);
  /** What the category fields show: the typed amounts, or the automatic spread while the owner has not set them. */
  const poolShown = form => form.manual ? form.alloc : Object.fromEntries(Object.entries(autoPot(party, poolGiven(form))).map(([key, cents]) => [key, cents ? (cents / 100).toFixed(2) : ""]));

  async function submitPool(event) {
    event.preventDefault();
    const fail = message => setPoolForm(form => ({ ...form, message }));
    const contrib = {};
    for (const name of party.people) {
      const cents = toCents(poolForm.contrib[name]);
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100000000) return fail("ยอดเงินกลางต้องอยู่ระหว่าง 0 ถึง 1,000,000 บาท");
      if (cents > 0) contrib[name] = cents;
    }
    const shown = poolShown(poolForm);
    const pot = {};
    for (const item of cats) {
      const cents = toCents(shown[item.id]);
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100000000) return fail("ยอดที่แบ่งเข้าหมวดต้องอยู่ระหว่าง 0 ถึง 1,000,000 บาท");
      if (cents > 0) pot[item.id] = cents;
    }
    if (poolForm.manual && Object.values(pot).reduce((sum, value) => sum + value, 0) !== Object.values(contrib).reduce((sum, value) => sum + value, 0)) {
      return fail("ยอดที่แบ่งเข้าหมวดรวมกันต้องเท่ากับเงินกลางที่ทุกคนออก");
    }
    setBusy(true);
    try {
      await commit({ ...party, contrib, pot: poolForm.manual ? pot : undefined, pool: undefined }, poolForm.pin);
      poolDialog.current.close();
    } catch (problem) { fail(problem.message); }
    finally { setBusy(false); }
  }

  /** A small dialog that resolves with the typed values, or null when it is dismissed. */
  const ask = config => new Promise(resolve => setAsking({ ...config, resolve }));

  function finishAsk(values) {
    asking.resolve(values);
    askDialog.current.close();
  }

  /** Runs `run(values)` behind a dialog; a wrong PIN reopens it with the message instead of failing. */
  async function withDialog(config, run) {
    let message = "";
    for (;;) {
      const values = await ask({ ...config, message });
      if (!values) return false;
      setBusy(true);
      try { return await run(values); }
      catch (problem) {
        if (problem.code !== "pin") { setError(problem.message); return false; }
        message = problem.message;
      } finally { setBusy(false); }
    }
  }

  function open(event, item) {
    trigger.current = event.currentTarget;
    setError("");
    setReceipt(null);
    setDraft(item ?? {
      id: crypto.randomUUID(), title: "", category: current, amount: "", payer: party.people[0], members: [...party.people],
    });
    document.body.classList.add("modal-open");
    dialog.current.showModal();
  }

  async function commit(updated, pin) {
    const data = await request(id, "PUT", { revision: snapshot.revision, party: updated }, pin);
    setSnapshot(data);
    setStatus("บันทึกแล้ว");
  }

  async function save(updated) {
    setBusy(true);
    setError("");
    try { await commit(updated); return true; }
    catch (problem) { setError(problem.message); return false; }
    finally { setBusy(false); }
  }

  async function create(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get("name").trim();
    const people = [...new Set(fields.get("people").split(/[\n,]+/).map(value => value.trim()).filter(Boolean))];
    const creator = fields.get("creator").trim();
    const pin = fields.get("pin");
    if (!name || !creator || !people.length || people.length > 50 || people.some(person => person.length > 60)) {
      setError("ระบุชื่องาน ชื่อผู้สร้าง และรายชื่อ 1–50 คน ชื่อละไม่เกิน 60 ตัวอักษร");
      return;
    }
    if (!/^\d{6}$/.test(pin) || pin !== fields.get("pin2")) {
      setError("PIN ต้องเป็นตัวเลข 6 หลัก และกรอกสองช่องให้ตรงกัน");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await request("", "POST", { name, creator, date: fields.get("date"), people, expenses: [] }, pin);
      try { localStorage.setItem(creatorKey, creator); } catch { /* the name is only a convenience */ }
      location.hash = data.id;
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }

  async function scan(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setReceipt(null);
    setError("");
    setScanStatus("กำลังเปิดบิล…");
    try {
      const { readReceipt } = await import("./party-receipt");
      const text = await readReceipt(file, setScanStatus);
      const amount = receiptAmount(text);
      setReceipt(text.trim() || "อ่านตัวหนังสือจากบิลไม่ได้");
      setDraft(item => ({ ...item, ...(amount && { amount }) }));
      if (!amount) setError("หายอดรวมจากบิลไม่พบ กรุณากรอกยอดเอง");
    } catch (problem) {
      setError(problem.message === "Failed to fetch" ? "โหลดตัวอ่านบิลไม่ได้ ลองใหม่หรือกรอกเอง" : "อ่านบิลไม่ได้ · " + problem.message);
    } finally { setScanStatus(""); }
  }

  async function submit(event) {
    event.preventDefault();
    const { amount, ...fields } = draft;
    const title = fields.title.trim();
    const cents = Math.round(Number(amount) * 100);
    if (!title || !fields.members.length || !Number.isSafeInteger(cents) || cents < 1 || cents > 100000000) {
      setError("กรอกชื่อรายการ ยอดเงิน และเลือกคนที่ร่วมจ่ายอย่างน้อยหนึ่งคน");
      return;
    }
    const expense = { ...fields, title, cents };
    const exists = party.expenses.some(item => item.id === expense.id);
    if (!exists && party.expenses.length >= 250) { setError("งานนี้มีครบ 250 รายการแล้ว"); return; }
    const expenses = exists ? party.expenses.map(item => item.id === expense.id ? expense : item) : [expense, ...party.expenses];
    if (await save({ ...party, expenses })) {
      setCategory(expense.category);
      dialog.current.close();
    }
  }

  const update = (key, value) => setDraft(item => ({ ...item, [key]: value }));

  function removeParty(partyId, name) {
    return withDialog({
      title: `ลบงาน ${name}`, text: "ลบแล้วกู้คืนไม่ได้ รายการทั้งหมดของงานนี้จะหายไป ใส่ PIN เพื่อยืนยัน", fields: [pinField],
      submitLabel: "ลบงานถาวร", danger: true,
    }, async ({ pin }) => {
      await request(partyId, "DELETE", undefined, pin);
      if (id) location.href = "/party-expenses/";
      else setParties(list => list.filter(item => item.id !== partyId));
      return true;
    });
  }

  function editInfo() {
    return withDialog({
      title: "แก้ข้อมูลงาน", text: "เปลี่ยนชื่องาน ผู้สร้าง หรือวันที่ ต้องใช้ PIN ของงาน", submitLabel: "บันทึก",
      fields: [
        { name: "name", label: "ชื่องาน", value: party.name, maxLength: 80 },
        { name: "creator", label: "ผู้สร้างงาน", value: party.creator ?? "", maxLength: 40 },
        { name: "date", label: "วันที่", value: party.date, type: "date" },
        pinField,
      ],
    }, async ({ name, creator, date, pin }) => {
      if (!name.trim() || !creator.trim() || !date) throw Object.assign(new Error("กรอกชื่องาน ผู้สร้าง และวันที่ให้ครบ"), { code: "pin" });
      await commit({ ...party, name: name.trim(), creator: creator.trim(), date }, pin);
      return true;
    });
  }

  async function rename(name) {
    const values = await ask({
      title: `เปลี่ยนชื่อ ${name}`, submitLabel: "บันทึกชื่อ",
      fields: [{ name: "name", label: "ชื่อใหม่", value: name, maxLength: 60 }],
    });
    const next = values?.name.trim();
    if (!next || next === name) return;
    if (party.people.includes(next)) { setError(`มีชื่อ ${next} อยู่แล้ว`); return; }
    setError("");
    await save(renamePerson(party, name, next));
  }

  async function removePerson(name) {
    const result = withoutPerson(party, name);
    if (result.problem) { setError(result.problem); return; }
    if (!confirm(`เอา ${name} ออกจากงานนี้หรือไม่${result.affected ? `\nจะถูกเอาออกจากการหารใน ${result.affected} รายการ` : ""}`)) return;
    await save(result.party);
  }

  async function addCategory() {
    if (cats.length >= maxCategories) { setError(`เพิ่มหมวดได้สูงสุด ${maxCategories} หมวด`); return; }
    const values = await ask({ title: "เพิ่มหมวด", submitLabel: "เพิ่มหมวด", fields: [{ name: "name", label: "ชื่อหมวด", maxLength: 30 }] });
    const name = values?.name.trim();
    if (!name) return;
    if (cats.some(item => item.name.toLowerCase() === name.toLowerCase())) { setError(`มีหมวด ${name} อยู่แล้ว`); return; }
    const added = { id: newCategoryId(), name };
    setError("");
    if (await save({ ...party, categories: [...cats, added] })) setCategory(added.id);
  }

  async function renameCategory(item) {
    const values = await ask({ title: `เปลี่ยนชื่อหมวด ${item.name}`, submitLabel: "บันทึกชื่อ", fields: [{ name: "name", label: "ชื่อหมวด", value: item.name, maxLength: 30 }] });
    const name = values?.name.trim();
    if (!name || name === item.name) return;
    if (cats.some(other => other.id !== item.id && other.name.toLowerCase() === name.toLowerCase())) { setError(`มีหมวด ${name} อยู่แล้ว`); return; }
    setError("");
    await save({ ...party, categories: cats.map(other => other.id === item.id ? { ...other, name } : other) });
  }

  async function removeCategory(item) {
    const used = party.expenses.filter(expense => expense.category === item.id).length;
    if (cats.length < 2) { setError("ต้องมีอย่างน้อย 1 หมวด"); return; }
    if (used) { setError(`หมวด ${item.name} มี ${used} รายการ กรุณาย้ายหรือลบรายการเหล่านั้นก่อน`); return; }
    if (!confirm(`ลบหมวด ${item.name} หรือไม่`)) return;
    const strip = table => table && Object.fromEntries(Object.entries(table).map(([name, byCategory]) => [name, Object.fromEntries(Object.entries(byCategory).filter(([key]) => key !== item.id))]));
    setError("");
    await save({ ...party, categories: cats.filter(other => other.id !== item.id), heads: strip(party.heads), fixed: strip(party.fixed), pot: party.pot && Object.fromEntries(Object.entries(party.pot).filter(([key]) => key !== item.id)), pool: undefined });
  }

  return <main className={"party-wrap" + (party ? " fit" : "")}>
    <header className="party-header">
      <a href="/party-expenses/">หารปาร์ตี้</a>
      <div className="header-tools">
      <button className="quiet icon-btn" aria-label={theme === "dark" ? "สลับเป็นโหมดสว่าง" : "สลับเป็นโหมดมืด"} title={theme === "dark" ? "โหมดสว่าง" : "โหมดมืด"} onClick={() => {
        const next = theme === "dark" ? "light" : "dark";
        applyTheme(next);
        setTheme(next);
        try { localStorage.setItem(themeKey, next); } catch { /* the choice just will not be remembered */ }
      }}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
      {party && <button className="quiet icon-btn" aria-label="แชร์งาน" title="แชร์งาน" onClick={async () => {
        setShare(true);
        try { await navigator.clipboard.writeText(location.origin + link(id)); setStatus("คัดลอกลิงก์แล้ว"); }
        catch { setStatus("เลือกลิงก์เพื่อคัดลอก"); }
      }}><Icon name="share" /></button>}
      </div>
    </header>
    <div className="cover">
      <div className="cover-top">
        <p>{party ? dmy(party.date) : "สมุดค่าใช้จ่ายของแต่ละงาน"}</p>
        {party && <button className="icon-btn" disabled={busy} aria-label="แก้ข้อมูลงาน" title="แก้ชื่อ ผู้สร้าง วันที่" onClick={editInfo}><Icon name="edit" /></button>}
      </div>
      <h1>{party?.name ?? "หารปาร์ตี้"}</h1>
      {party?.creator && <p>สร้างโดย {party.creator}</p>}
      {party && <div className="grand"><strong>{money(party.expenses.reduce((total, expense) => total + expense.cents, 0))}</strong><span>ค่าใช้จ่ายรวม</span></div>}
    </div>
    <p className="status" role="status">{status}</p>
    {!draft && !asking && <p className="error" role="alert">{error}</p>}
    {share && <label className="panel">ลิงก์งาน · ผู้มีลิงก์สามารถแก้ไขได้<input readOnly value={location.origin + link(id)} onFocus={event => event.target.select()} /></label>}
    {!id && <>
      <form className="panel form" onSubmit={create}>
        <h2>สร้างงาน</h2>
        <label>ชื่องาน<input name="name" maxLength={80} required placeholder="ปาร์ตี้คืนวันศุกร์" /></label>
        <label>ผู้สร้างงาน<input name="creator" maxLength={40} required defaultValue={savedCreator()} placeholder="ชื่อของคุณ" /></label>
        <label>วันที่<input name="date" type="date" defaultValue={today()} required /></label>
        <label>รายชื่อผู้ร่วมงาน<textarea name="people" rows={3} required maxLength={3100} placeholder="คนละบรรทัด หรือคั่นด้วยจุลภาค" /></label>
        <div className="two">
          <label>PIN 6 หลัก<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="new-password" required /></label>
          <label>ยืนยัน PIN<input name="pin2" type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="new-password" required /></label>
        </div>
        <p className="dim">PIN ใช้ลบงานและแก้ชื่อ ผู้สร้าง วันที่ ลืมแล้วกู้คืนไม่ได้ จดไว้ก่อนเริ่ม</p>
        <button className="primary" disabled={busy}><Icon name="check" />เริ่มปาร์ตี้</button>
      </form>
      {parties?.length > 0 && <section className="panel"><h2>งานทั้งหมด</h2><ul className="lines">
        {parties.map(item => <li key={item.id}>
          <div><a href={link(item.id)}><strong>{item.name}</strong></a><small>{dmy(item.date)}{item.creator && ` · สร้างโดย ${item.creator}`} · {money(item.cents)}</small></div>
          <button className="quiet danger icon-btn" disabled={busy} aria-label={`ลบงาน ${item.name}`} title="ลบงาน" onClick={() => removeParty(item.id, item.name)}><Icon name="trash" /></button>
        </li>)}
      </ul></section>}
      {parties?.length === 0 && <p className="dim">ยังไม่มีงาน สร้างงานแรกได้ด้านบน</p>}
    </>}
    {id && !party && !error && <p role="status">กำลังเปิดงาน…</p>}
    {party && <>
      <nav className="category-switch" aria-label="หมวดค่าใช้จ่าย">
        {cats.map(item => <button key={item.id} aria-pressed={current === item.id} onClick={() => setCategory(item.id)}>
          {item.name}<strong>{money(summary.totals[item.id] ?? 0)}</strong>
        </button>)}
        {cats.length < maxCategories && <button className="icon-btn add-category" disabled={busy} aria-label="เพิ่มหมวด" title="เพิ่มหมวด" onClick={addCategory}><Icon name="plus" /></button>}
      </nav>
      <div className="work-grid">
        <section className="panel">
          <div className="section-head"><h2>รายการ{categoryName(party, current)}</h2><button className="primary icon-btn" disabled={busy} aria-label="เพิ่มรายการ" title="เพิ่มรายการ" onClick={event => open(event)}><Icon name="plus" /></button></div>
          <ul className="lines">
            {party.expenses.filter(item => item.category === current).map(item => <li key={item.id}>
              <div><strong>{item.title}</strong><small>{item.payer} ออกให้ · หาร {expenseWeights(party, item).reduce((sum, weight) => sum + weight, 0)} คน</small></div>
              <div className="expense-actions"><b>{money(item.cents)}</b><button className="quiet icon-btn" disabled={busy} aria-label={`แก้ไข ${item.title}`} title="แก้ไข" onClick={event => open(event, { ...item, amount: (item.cents / 100).toFixed(2) })}><Icon name="edit" /></button></div>
            </li>)}
          </ul>
          {!party.expenses.some(item => item.category === current) && <p className="dim">ยังไม่มีรายการในหมวดนี้</p>}
        </section>
        <section className="panel collection">
          <h2>สรุปรายคน</h2>
          {summary.issues.map(issue => <p className="warn" role="alert" key={issue.category + issue.kind}>
            {issue.kind === "alloc" ? (issue.cents > 0 ? `ยังไม่ได้แบ่งเงินกลางเข้าหมวดอีก ${money(issue.cents)}` : `แบ่งเงินกลางเข้าหมวดเกินยอดที่ออกมา ${money(-issue.cents)}`) + " กรุณาปรับในเงินกลาง" : issue.kind === "pot" ? `เงินกลางในหมวด${categoryName(party, issue.category)}เกินยอดหมวดอยู่ ${money(issue.cents)} กรุณาปรับยอดเงินกลาง` : issue.kind === "over" ? `ยอดที่กำหนดเองในหมวด${categoryName(party, issue.category)}เกินยอดหมวดอยู่ ${money(issue.cents)}` : `หมวด${categoryName(party, issue.category)}ยังเหลือ ${money(issue.cents)} ที่ไม่มีใครรับ เพราะทุกคนที่ร่วมหารถูกกำหนดยอดเองหมดแล้ว`}
          </p>)}
          {party.expenses.length ? <ul className="lines">
            {summary.rows.map(row => <li key={row.name}>
              <div>
                <strong>{row.name}</strong>
                <span className="detail">
                {row.contrib > 0 && <small>ออกเงินกลาง {money(row.contrib)}</small>}
                <small>ออกไป {money(row.paid)}{row.reimbursed > 0 && ` (เงินกลางคืนให้ ${money(row.reimbursed)})`}</small>
                {cats.map(item => (row.shares[item.id] > 0 || row.fixed[item.id]) && <small key={item.id}>{item.name} {money(row.shares[item.id])}{row.fixed[item.id] ? " (กำหนดเอง)" : headsOf(party, row.name, item.id) > 1 && ` (หาร ${weightOf(party, row.name, item.id)} คน)`}</small>)}
                {row.owe === 0 && <small>{row.contrib > 0 ? "จ่ายผ่านเงินกลางแล้ว" : "ไม่ได้ร่วมหารรายการไหน"}</small>}
                </span>
              </div>
              <div className="owe">
                <b>{money(row.owe)}</b><small>ต้องจ่าย</small>
                {row.balance > 0 ? <span className="balance refund">ได้รับคืน {money(row.balance)}</span>
                  : row.balance < 0 ? <span className="balance extra">ยังขาดอีก {money(-row.balance)}</span>
                  : row.owe > 0 && <span className="balance even">จ่ายครบแล้ว</span>}
              </div>
            </li>)}
          </ul> : <p className="dim">เพิ่มค่าใช้จ่ายเพื่อดูว่าแต่ละคนต้องจ่ายเท่าไหร่</p>}
        </section>
      </div>
      <details className="panel people-panel">
        <summary><h2>ตั้งค่า · ผู้ร่วมงาน {party.people.length} คน · {cats.length} หมวด</h2></summary>
        <h3>หมวดค่าใช้จ่าย</h3>
        <ul className="lines">
          {cats.map(item => <li key={item.id}>
            <strong>{item.name}</strong>
            <div className="row-tools">
              <button className="icon-btn" disabled={busy} aria-label={`เปลี่ยนชื่อหมวด ${item.name}`} title="เปลี่ยนชื่อ" onClick={() => renameCategory(item)}><Icon name="edit" /></button>
              <button className="icon-btn danger" disabled={busy} aria-label={`ลบหมวด ${item.name}`} title="ลบหมวด" onClick={() => removeCategory(item)}><Icon name="trash" /></button>
            </div>
          </li>)}
        </ul>
        <h3>เงินกลาง</h3>
        <div className="pot-line">
          <span>เงินกลางรวม <b>{money(contribTotal(party))}</b>
            <small>{party.people.filter(name => contribOf(party, name) > 0).length} คนออก{party.pot ? " · แบ่งเข้าหมวดเอง" : " · แบ่งเข้าหมวดอัตโนมัติ"}</small></span>
          <button className="quiet link-btn" disabled={busy} onClick={openPool}>ปรับเงินกลาง</button>
        </div>
        <h3>ผู้ร่วมงาน</h3>
        <p className="dim">มากับแฟนให้ตั้งจำนวนคนที่หารแทนชื่อนั้น มาไม่พร้อมหรือกลับก่อนให้กำหนดยอดเองของหมวดนั้น คนที่เหลือจะหารยอดที่เหลือต่อ</p>
        <ul className="lines people">
          {party.people.map(name => <li key={name}>
            <div className="person-head">
              <strong>{name}</strong>
              <div className="row-tools">
                <button className="icon-btn" disabled={busy} aria-label={`เปลี่ยนชื่อ ${name}`} title="เปลี่ยนชื่อ" onClick={() => rename(name)}><Icon name="edit" /></button>
                <button className="icon-btn danger" disabled={busy} aria-label={`เอา ${name} ออก`} title="เอาออกจากงาน" onClick={() => removePerson(name)}><Icon name="trash" /></button>
              </div>
            </div>
            <div className="steppers">
              {cats.map(({ id: key, name: label }) => {
                const heads = headsOf(party, name, key);
                const fixed = fixedOf(party, name, key);
                const setHeads = value => save({ ...party, heads: { ...party.heads, [name]: { ...party.heads?.[name], [key]: value } } });
                const setFixed = text => {
                  const rest = { ...party.fixed?.[name] };
                  delete rest[key];
                  const cents = Math.round(Number(text) * 100);
                  if (text.trim() !== "" && (!Number.isSafeInteger(cents) || cents < 0 || cents > 100000000)) { setError("ยอดที่กำหนดเองต้องอยู่ระหว่าง 0 ถึง 1,000,000 บาท"); return; }
                  if (text.trim() !== "") rest[key] = cents;
                  if (cents === fixed || (text.trim() === "" && fixed === undefined)) return;
                  save({ ...party, fixed: { ...party.fixed, [name]: rest } });
                };
                return <div className="cat-block" key={key}>
                  <small>{label}</small>
                  <div className="stepper" role="group" aria-label={`${name} หาร${label}`} data-off={fixed !== undefined || undefined}>
                    <button className="icon-btn" disabled={busy || heads <= 1} aria-label={`ลดจำนวนคนที่ ${name} หาร${label}`} onClick={() => setHeads(heads - 1)}><Icon name="minus" /></button>
                    <output aria-live="polite">{heads}</output>
                    <button className="icon-btn" disabled={busy || heads >= maxHeads} aria-label={`เพิ่มจำนวนคนที่ ${name} หาร${label}`} onClick={() => setHeads(heads + 1)}><Icon name="plus" /></button>
                  </div>
                  <label className="fixed-field">กำหนดยอดเอง (บาท)
                    <input key={fixed ?? "auto"} type="number" inputMode="decimal" min="0" max="1000000" step="0.01" placeholder="คำนวณอัตโนมัติ" disabled={busy}
                      defaultValue={fixed === undefined ? "" : (fixed / 100).toFixed(2)}
                      onBlur={event => setFixed(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
                  </label>
                </div>;
              })}
            </div>
          </li>)}
        </ul>
        <form className="inline" onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = new FormData(form).get("person").trim();
          if (!name || party.people.includes(name) || party.people.length >= 50) { setError("เพิ่มชื่อไม่ได้ กรุณาตรวจสอบชื่อซ้ำหรือจำนวนคน"); return; }
          if (await save({ ...party, people: [...party.people, name] })) form.reset();
        }}><label>เพิ่มผู้ร่วมงาน<input name="person" maxLength={60} required /></label><button className="icon-btn" disabled={busy} aria-label="เพิ่มผู้ร่วมงาน" title="เพิ่มผู้ร่วมงาน"><Icon name="plus" /></button></form>
      </details>
      <button className="quiet danger delete-party" disabled={busy} onClick={() => removeParty(id, party.name)}><Icon name="trash" />ลบงานนี้</button>
    </>}
    <dialog ref={dialog} aria-labelledby="expense-heading" onCancel={event => { if (busy || scanStatus) event.preventDefault(); }}
      onClose={() => { document.body.classList.remove("modal-open"); setDraft(null); setError(""); trigger.current?.focus(); }}>
      {draft && <form className="form" onSubmit={submit}>
        <div className="section-head"><h2 id="expense-heading">ค่าใช้จ่าย</h2><button type="button" className="quiet icon-btn" aria-label="ปิด" title="ปิด" disabled={busy || !!scanStatus} onClick={() => dialog.current.close()}><Icon name="close" /></button></div>
        <fieldset disabled={busy || !!scanStatus}>
          <legend>เพิ่มจากบิล</legend>
          <div className="upload">
            <label title="เลือกไฟล์บิล"><Icon name="file" /><span className="sr-only">เลือกไฟล์บิล</span><input type="file" accept="image/*,application/pdf" onChange={scan} /></label>
            <label title="ถ่ายรูปบิล"><Icon name="camera" /><span className="sr-only">ถ่ายรูปบิล</span><input type="file" accept="image/*" capture="environment" onChange={scan} /></label>
          </div>
        </fieldset>
        <p className="status" role="status">{scanStatus}</p>
        {receipt && <details open><summary>ข้อความจากบิล · ตรวจยอดก่อนบันทึก</summary><pre>{receipt}</pre></details>}
        <label>รายการ<input value={draft.title} onChange={event => update("title", event.target.value)} placeholder="เช่น ค่าอาหารโต๊ะ 5" maxLength={120} required /></label>
        <div className="two">
          <label>ยอดเงิน (บาท)<input type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" value={draft.amount} onChange={event => update("amount", event.target.value)} required /></label>
          <label>หมวด<select value={draft.category} onChange={event => update("category", event.target.value)}>
            {cats.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </div>
        <label>คนออกเงิน<select value={draft.payer} onChange={event => update("payer", event.target.value)}>{party.people.map(name => <option key={name}>{name}</option>)}</select></label>
        <fieldset><legend className="legend-row">หารกับใครบ้าง<span className="legend-meta">{draft.members.length}/{party.people.length} คน
            <button type="button" className="quiet link-btn" onClick={() => update("members", draft.members.length === party.people.length ? [] : [...party.people])}>{draft.members.length === party.people.length ? "ล้างทั้งหมด" : "เลือกทั้งหมด"}</button></span></legend><div className="chips">
          {party.people.map(name => <label key={name} className={draft.members.includes(name) ? "on" : undefined}><input type="checkbox" checked={draft.members.includes(name)}
            onChange={event => update("members", event.target.checked ? [...draft.members, name] : draft.members.filter(member => member !== name))} />{name}{headsOf(party, name, draft.category) > 1 && <small>×{headsOf(party, name, draft.category)}</small>}</label>)}
        </div></fieldset>
        <p className="error" role="alert">{error}</p>
        <div className="actions">
          <button className="primary" disabled={busy || !!scanStatus}><Icon name="check" />บันทึกรายการ</button>
          {party.expenses.some(item => item.id === draft.id) && <button type="button" className="danger icon-btn" aria-label="ลบรายการนี้" title="ลบรายการนี้" disabled={busy || !!scanStatus} onClick={async () => {
            if (confirm("ลบรายการนี้หรือไม่") && await save({ ...party, expenses: party.expenses.filter(item => item.id !== draft.id) })) dialog.current.close();
          }}><Icon name="trash" /></button>}
        </div>
      </form>}
    </dialog>
    <dialog ref={poolDialog} aria-labelledby="pool-heading" onClose={() => { document.body.classList.remove("modal-open"); setPoolForm(null); }}>
      {poolForm && <form className="form" onSubmit={submitPool}>
        <div className="section-head"><h2 id="pool-heading">เงินกลาง</h2><button type="button" className="quiet icon-btn" aria-label="ปิด" title="ปิด" onClick={() => poolDialog.current.close()}><Icon name="close" /></button></div>
        <p className="dim">เงินกลางจะจ่ายบิลก่อน ส่วนที่เหลือค่อยหารกัน คนที่ออกเงินกลางจะไม่ถูกหารส่วนของตัวเองอีก (แฟนที่มาด้วยยังถูกหาร)</p>
        <fieldset>
          <legend className="legend-row">ใครออกเท่าไหร่ (บาท)<span className="legend-meta">รวม <b>{money(poolGiven(poolForm))}</b></span></legend>
          <div className="pool-grid">
            {party.people.map(name => <label key={name}><span>{name}</span>
              <input type="number" inputMode="decimal" min="0" max="1000000" step="0.01" placeholder="0" value={poolForm.contrib[name]}
                onChange={event => setPoolForm(form => ({ ...form, message: "", contrib: { ...form.contrib, [name]: event.target.value } }))} /></label>)}
          </div>
        </fieldset>
        <fieldset>
          <legend className="legend-row">แบ่งเข้าหมวด (บาท)<span className="legend-meta">{poolForm.manual
            ? <button type="button" className="quiet link-btn" onClick={() => setPoolForm(form => ({ ...form, manual: false, message: "" }))}>แบ่งอัตโนมัติ</button> : "อัตโนมัติตามยอดแต่ละหมวด"}</span></legend>
          <div className="pool-grid">
            {cats.map(item => <label key={item.id}><span>{item.name}</span>
              <input type="number" inputMode="decimal" min="0" max="1000000" step="0.01" placeholder="0" value={poolShown(poolForm)[item.id]}
                onChange={event => setPoolForm(form => ({ ...form, manual: true, message: "", alloc: { ...poolShown(form), [item.id]: event.target.value } }))} /></label>)}
          </div>
          {poolForm.manual && poolSpread(poolForm) !== poolGiven(poolForm) && <p className="warn" role="status">{poolSpread(poolForm) < poolGiven(poolForm) ? `ยังไม่ได้แบ่ง ${money(poolGiven(poolForm) - poolSpread(poolForm))}` : `แบ่งเกิน ${money(poolSpread(poolForm) - poolGiven(poolForm))}`}</p>}
        </fieldset>
        <label>{pinField.label}<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" required value={poolForm.pin} onChange={event => setPoolForm(form => ({ ...form, pin: event.target.value, message: "" }))} /></label>
        <p className="error" role="alert">{poolForm.message}</p>
        <button className="primary" disabled={busy}><Icon name="check" />บันทึกเงินกลาง</button>
      </form>}
    </dialog>
    <dialog ref={askDialog} aria-labelledby="ask-heading" onClose={() => { document.body.classList.remove("modal-open"); asking?.resolve(null); setAsking(null); }}>
      {asking && <form className="form" onSubmit={event => {
        event.preventDefault();
        finishAsk(Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <div className="section-head"><h2 id="ask-heading">{asking.title}</h2><button type="button" className="quiet icon-btn" aria-label="ปิด" title="ปิด" onClick={() => askDialog.current.close()}><Icon name="close" /></button></div>
        {asking.text && <p className="dim">{asking.text}</p>}
        {asking.fields.map(field => <label key={field.name}>{field.label}
          <input name={field.name} type={field.type ?? "text"} defaultValue={field.value ?? ""} maxLength={field.maxLength} inputMode={field.inputMode}
            pattern={field.pattern} title={field.pattern ? "ตัวเลข 6 หลัก" : undefined} autoComplete="off" required={!field.optional}
            min={field.min} max={field.max} step={field.step} placeholder={field.placeholder} />
        </label>)}
        <p className="error" role="alert">{asking.message}</p>
        <button className={"primary" + (asking.danger ? " danger-fill" : "")} disabled={busy}><Icon name={asking.danger ? "trash" : "check"} />{asking.submitLabel}</button>
      </form>}
    </dialog>
  </main>;

}

createRoot(document.getElementById("root")).render(<App />);
