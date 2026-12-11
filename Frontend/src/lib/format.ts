export const mxn = (n: number) =>
  n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const mxn0 = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 0 })
