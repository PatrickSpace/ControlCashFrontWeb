const amountFormatter = new Intl.NumberFormat('en-US', {
  useGrouping: true,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatMoneyAmount(value) {
  return amountFormatter.format(Number(value || 0))
}

export function formatMoney(value, currency = 'PEN') {
  const symbol = currency === 'PEN' ? 'S/.' : currency === 'USD' ? 'US$' : currency
  return `${symbol} ${formatMoneyAmount(value)}`
}
