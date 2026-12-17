export const defaultCategories = [{ id: "food", name: "อาหารและอื่นๆ" }, { id: "drink", name: "เครื่องดื่ม" }];
export const maxCategories = 10;

/** A party made before custom categories existed has none stored and uses the two defaults. */
export const categoriesOf = party => party.categories ?? defaultCategories;
export const categoryName = (party, id) => categoriesOf(party).find(category => category.id === id)?.name ?? id;
export const newCategoryId = () => "c" + Math.random().toString(36).slice(2, 8).padEnd(6, "0");

export const maxHeads = 20;

/** How many people one name stands for in a category (a guest who brought a partner counts 2). */
export const headsOf = (party, name, category) => party.heads?.[name]?.[category] ?? 1;

/** Splits cents by weight (BigInt: cents x weight can pass 2^53); leftover cents go to the largest fractions so the parts add up. */
function split(cents, weights) {
  const big = weights.map(BigInt);
  const total = big.reduce((sum, weight) => sum + weight, 0n);
  const amount = BigInt(cents);
  const parts = big.map(weight => amount * weight / total);
  let left = Number(amount - parts.reduce((sum, part) => sum + part, 0n));
  big.map((weight, index) => ({ index, fraction: amount * weight % total }))
    .sort((a, b) => (a.fraction === b.fraction ? a.index - b.index : a.fraction > b.fraction ? -1 : 1))
    .forEach(({ index }) => { if (left > 0) { parts[index]++; left--; } });
  return parts.map(Number);
}

/** What one person put into the shared pot (cents). Parties saved with the older per-category pool count as its sum. */
export const contribOf = (party, name) => party.contrib?.[name]
  ?? Object.values(party.pool?.[name] ?? {}).reduce((sum, value) => sum + value, 0);
export const contribTotal = party => party.people.reduce((sum, name) => sum + contribOf(party, name), 0);

/** Expense totals per category (cents). */
export function categoryTotals(party) {
  const totals = Object.fromEntries(categoriesOf(party).map(category => [category.id, 0]));
  for (const expense of party.expenses) totals[expense.category] = (totals[expense.category] ?? 0) + expense.cents;
  return totals;
}

/** The default way to spread an amount of pot over the categories: in proportion to what each category cost. */
export function autoPot(party, cents) {
  const totals = categoryTotals(party);
  const keys = Object.keys(totals);
  const weights = keys.map(key => totals[key]);
  if (!cents || !weights.some(weight => weight > 0)) return Object.fromEntries(keys.map(key => [key, 0]));
  const parts = split(cents, weights);
  return Object.fromEntries(keys.map((key, index) => [key, parts[index]]));
}

/**
 * The pot's share of one category (cents). The owner can set `pot` by hand (one amount per category); until then the
 * contributions are spread over the categories automatically. Older per-category pools read as their sums.
 */
export function potOf(party, category) {
  if (party.pot) return party.pot[category] ?? 0;
  if (party.pool && !party.contrib) return party.people.reduce((sum, name) => sum + (party.pool[name]?.[category] ?? 0), 0);
  return autoPot(party, contribTotal(party))[category] ?? 0;
}

/**
 * How many shares a name carries in a category. Someone who put money in the pot has already paid for themselves,
 * so their own head drops out; a partner they brought (heads above 1) still counts.
 */
export const weightOf = (party, name, category) => Math.max(0, headsOf(party, name, category) - (contribOf(party, name) > 0 ? 1 : 0));

/** Weights for one expense's members; if the pot covers everyone in it, fall back to full heads so the cost still lands somewhere. */
export function expenseWeights(party, expense) {
  const weights = expense.members.map(name => weightOf(party, name, expense.category));
  return weights.some(weight => weight > 0) ? weights : expense.members.map(name => headsOf(party, name, expense.category));
}

/** A fixed amount (cents) set by hand for someone in a category, or undefined when it is calculated. */
export const fixedOf = (party, name, category) => party.fixed?.[name]?.[category];

/**
 * Per person: what they paid out, what each category charges them, and what they owe in total. No transfers between people.
 * A fixed amount replaces someone's calculated share in that category (arrived late, left early); everyone else splits
 * what is left of the category in proportion to their calculated shares. `issues` reports a category that does not add up.
 * The shared pot (what people put in, spread over the categories) pays bills first: its total in a category is taken off that
 * category before it is split, and the people who fronted the bills are repaid from it in proportion to what they paid.
 * `balance` is what a person fronted (net of that repayment) minus what they owe: positive means a refund is due to that person, negative means they still have to pay in.
 */
export function summarize(party) {
  const keys = categoriesOf(party).map(category => category.id);
  const empty = () => Object.fromEntries(keys.map(key => [key, 0]));
  const rows = new Map(party.people.map(name => [name, { name, paid: 0, reimbursed: 0, contrib: contribOf(party, name), shares: empty(), fixed: {}, owe: 0 }]));
  const paidBy = new Map(party.people.map(name => [name, empty()]));
  const calculated = new Map(party.people.map(name => [name, empty()]));
  const totals = empty();
  for (const expense of party.expenses) {
    rows.get(expense.payer).paid += expense.cents;
    paidBy.get(expense.payer)[expense.category] = (paidBy.get(expense.payer)[expense.category] ?? 0) + expense.cents;
    totals[expense.category] = (totals[expense.category] ?? 0) + expense.cents;
    const parts = split(expense.cents, expenseWeights(party, expense));
    expense.members.forEach((name, index) => { calculated.get(name)[expense.category] = (calculated.get(name)[expense.category] ?? 0) + parts[index]; });
  }
  const issues = [];
  const given = contribTotal(party);
  if (party.pot && given > 0) {
    const spread = Object.values(party.pot).reduce((sum, value) => sum + value, 0);
    if (spread !== given) issues.push({ category: "", kind: "alloc", cents: given - spread });
  }
  for (const key of keys) {
    const pinned = party.people.filter(name => fixedOf(party, name, key) !== undefined);
    const pot = potOf(party, key);
    const used = Math.min(pot, totals[key]);
    if (pot > totals[key]) issues.push({ category: key, kind: "pot", cents: pot - totals[key] });
    if (used > 0) {
      const payers = party.people.filter(name => paidBy.get(name)[key] > 0);
      const back = split(used, payers.map(name => paidBy.get(name)[key]));
      payers.forEach((name, index) => { rows.get(name).reimbursed += back[index]; });
    }
    for (const name of party.people) rows.get(name).shares[key] = calculated.get(name)[key];
    if (!pinned.length && !used) continue;
    const rest = party.people.filter(name => !pinned.includes(name));
    const pool = totals[key] - used - pinned.reduce((sum, name) => sum + fixedOf(party, name, key), 0);
    for (const name of pinned) { rows.get(name).shares[key] = fixedOf(party, name, key); rows.get(name).fixed[key] = true; }
    const weights = rest.map(name => calculated.get(name)[key]);
    const weighted = weights.reduce((sum, weight) => sum + weight, 0);
    const parts = pool > 0 && weighted > 0 ? split(pool, weights) : weights.map(() => 0);
    rest.forEach((name, index) => { rows.get(name).shares[key] = parts[index]; });
    if (pool < 0) issues.push({ category: key, kind: "over", cents: -pool });
    else if (pool > 0 && !weighted) issues.push({ category: key, kind: "unassigned", cents: pool });
  }
  for (const row of rows.values()) {
    row.owe = keys.reduce((sum, key) => sum + row.shares[key], 0);
    row.balance = row.paid - row.reimbursed - row.owe; // above zero: fronted more than their share and gets it back
  }
  return { total: Object.values(totals).reduce((sum, value) => sum + value, 0), totals, rows: [...rows.values()], issues };
}

export function receiptAmount(text) {
  const normalized = text.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50));
  const lines = normalized.split(/\r?\n/);
  const total = /ยอด(?:สุทธิ|รวม|ที่ต้องชำระ)|รวม(?:ทั้งสิ้น|สุทธิ|เงิน)?|grand\s*total|amount\s*due|net\s*total|\btotal\b/i;
  const excluded = /subtotal|sub\s+total|ก่อน|ภาษี|vat|discount|ส่วนลด|cash|เงินสด|change|เงินทอน/i;
  const candidates = lines.flatMap((line, index) => {
    if (!total.test(line) || excluded.test(line)) return [];
    const values = line.match(/\d[\d,]*(?:\.\d{2})?(?![\d.])/g)
      ?? lines[index + 1]?.match(/^\s*\d[\d,]*(?:\.\d{2})?\s*$/g);
    const amount = Number(values?.at(-1)?.replaceAll(",", ""));
    return amount > 0 && amount <= 1000000 ? [amount.toFixed(2)] : [];
  });
  return candidates.at(-1) ?? "";
}
