/* eslint-disable require-jsdoc */

const limaMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
});

const soles = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function monthlyExpenseQuery(user, now) {
  const parts = limaMonth.formatToParts(now);
  const year = parts.find((part) => part.type === "year").value;
  const month = parts.find((part) => part.type === "month").value;
  const nextMonth = new Date(Date.UTC(Number(year), Number(month), 1));

  return user.collection("transactions")
      .where("date", ">=", `${year}-${month}-01`)
      .where("date", "<", nextMonth.toISOString().slice(0, 10))
      .select("type", "amount", "categoryId", "isRecurring");
}

function activeMonthlyBudgets(documents) {
  const latest = new Map();
  for (const document of documents) {
    const budget = document.data();
    if ((budget.period || "monthly") !== "monthly" ||
        typeof budget.name !== "string" ||
        typeof budget.categoryId !== "string" ||
        !Number.isFinite(budget.limitAmount)) continue;

    const timestamp = [budget.updatedAt, budget.createdAt].find((value) =>
      value && typeof value.toMillis === "function",
    );
    const modified = timestamp ? timestamp.toMillis() : -Infinity;
    const previous = latest.get(budget.categoryId);
    if (!previous || modified > previous.modified ||
        (modified === previous.modified && document.id > previous.id)) {
      latest.set(budget.categoryId, {budget, id: document.id, modified});
    }
  }

  return [...latest.values()].map(({budget}) => budget)
      .filter((budget) => budget.isActive !== false);
}

async function readMonthlyBudgetRemaining(user, now = new Date()) {
  return user.firestore.runTransaction(async (transaction) => {
    const savedBudgets = await transaction.get(user.collection("budgets"));
    const budgets = activeMonthlyBudgets(savedBudgets.docs);
    if (budgets.length === 0) return null;

    const categories = new Set(budgets.map((budget) => budget.categoryId));
    const limit = budgets.reduce((sum, budget) => sum + budget.limitAmount, 0);
    const transactions = await transaction.get(monthlyExpenseQuery(user, now));
    let spent = 0;
    for (const document of transactions.docs) {
      const {amount, type, isRecurring, categoryId} = document.data();
      const isExpense = type === "expense" ||
        type === "card_purchase" || type === "cardPurchase";
      if (isExpense && isRecurring !== true && Number.isFinite(amount) &&
          amount > 0 && categories.has(categoryId)) spent += amount;
    }

    const remaining = limit - spent;
    const roundedAmount = Math.round(Math.abs(remaining) * 100) / 100;
    return Math.sign(remaining) * roundedAmount;
  }, {readOnly: true});
}

function monthlyBudgetNotificationText(remaining) {
  if (remaining === null) return "Sin presupuesto mensual activo.";
  const amount = `S/. ${soles.format(Math.abs(remaining))}`;
  if (remaining < 0) return `Excediste el presupuesto total por ${amount}.`;
  return `Te quedan ${amount} del presupuesto total del mes.`;
}

module.exports = {monthlyBudgetNotificationText, readMonthlyBudgetRemaining};
