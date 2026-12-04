/* eslint-disable require-jsdoc */
const assert = require("node:assert/strict");
const test = require("node:test");
const {monthlyBudgetNotificationText, readMonthlyBudgetRemaining} =
  require("./monthlyBudgetBalance");

function userWithBudgets(budgets, expenses) {
  const query = {filters: []};
  query.where = (field, operator, value) => {
    assert.equal(field, "date");
    query.filters.push({operator, value});
    return query;
  };
  query.select = () => query;
  const user = {
    collection: (name) => name === "transactions" ? query : "budgets",
    firestore: {
      runTransaction: async (read, options) => {
        assert.deepEqual(options, {readOnly: true});
        return read({get: async (target) => {
          if (target === "budgets") {
            const docs = budgets.map(({id, ...budget}) => ({
              id, data: () => budget,
            }));
            return {docs};
          }
          assert.equal(target, query);
          assert.equal(query.filters.length, 2);
          const [start, end] = query.filters;
          assert.equal(start.operator, ">=");
          assert.equal(end.operator, "<");
          return {docs: expenses.filter(({date}) =>
            date >= start.value && date < end.value,
          ).map((data) => ({data: () => data}))};
        }});
      },
    },
  };
  return {user, query};
}

test("uses the iOS budget rules at the Lima month boundary", async () => {
  const food = {name: "Alimentación", categoryId: "food"};
  const transport = {name: "Transporte", categoryId: "transport"};
  const old = {toMillis: () => 1};
  const recent = {toMillis: () => 2};
  const budgets = [
    {...food, id: "old-food", limitAmount: 200, createdAt: old},
    {...food, id: "new-food", limitAmount: 500, updatedAt: recent},
    {...transport, id: "old-transport", limitAmount: 100, createdAt: old},
    {...transport, id: "new-transport", limitAmount: 50, updatedAt: recent,
      isActive: false},
    {id: "shopping", name: "Compras", categoryId: "shopping", limitAmount: 200},
  ];
  const expense = {
    type: "expense", amount: 40, date: "2026-12-31", categoryId: "food",
  };
  const expenses = [
    {...expense, amount: 20, date: "2026-12-01"},
    {...expense, amount: 82.45, type: "card_purchase"},
    {...expense, amount: 13.15, type: "cardPurchase"},
    {...expense, date: "2026-11-30"},
    {...expense, date: "2027-01-01"},
    {...expense, type: "card_payment"},
    {...expense, type: "transfer"},
    {...expense, type: "income"},
    {...expense, isRecurring: true},
    {...expense, categoryId: "transport"},
    {...expense, categoryId: "shopping"},
    {...expense, categoryId: "unbudgeted"},
    {...expense, amount: -5},
  ];

  const december = userWithBudgets(budgets, expenses);
  const january = userWithBudgets(budgets, expenses);
  assert.equal(await readMonthlyBudgetRemaining(december.user,
      new Date("2027-01-01T04:59:59Z")), 544.40);
  assert.equal(await readMonthlyBudgetRemaining(january.user,
      new Date("2027-01-01T05:00:00Z")), 660);
});

test("skips transactions when no monthly budget is active", async () => {
  const {user, query} = userWithBudgets([
    {id: "off", name: "Alimentación", categoryId: "food", limitAmount: 100,
      isActive: false},
    {id: "annual", name: "Otros", categoryId: "other", limitAmount: 300,
      period: "annual"},
  ], []);

  assert.equal(await readMonthlyBudgetRemaining(user), null);
  assert.deepEqual(query.filters, []);
});

test("push text covers remaining budget, exact limit and excess", () => {
  assert.equal(monthlyBudgetNotificationText(1234.5),
      "Te quedan S/. 1,234.50 del presupuesto total del mes.");
  assert.equal(monthlyBudgetNotificationText(0),
      "Te quedan S/. 0.00 del presupuesto total del mes.");
  assert.equal(monthlyBudgetNotificationText(-12.35),
      "Excediste el presupuesto total por S/. 12.35.");
  assert.equal(monthlyBudgetNotificationText(null),
      "Sin presupuesto mensual activo.");
});
