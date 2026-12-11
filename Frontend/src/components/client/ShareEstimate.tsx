import { Users } from 'lucide-react'
import { mxn } from '../../lib/format'

/** Tu parte ≈ total × mis litros / litros del grupo. */
function estimateShare(total: number, myLiters: number, groupLiters: number): number | null {
  if (!(total > 0) || !(myLiters > 0) || !(groupLiters > 0)) return null
  return (total * myLiters) / groupLiters
}

export function ShareEstimate({
  total,
  myLiters,
  groupLiters,
}: {
  total: number
  myLiters: number
  groupLiters: number
}) {
  const share = estimateShare(total, myLiters, groupLiters)
  const pct = groupLiters > 0 ? Math.round((myLiters / groupLiters) * 100) : 0
  return (
    <div aria-live="polite" className="rounded-xl bg-turquesa-100 p-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-[11px] font-semibold text-turquesa-700">Tu parte (aprox.)</p>
          <p className="cifra-lg text-ink">{share !== null ? `≈ $${mxn(share)}` : 'Por cotizar'}</p>
          <p className="text-[11px] text-turquesa-700">
            {myLiters.toLocaleString('es-MX')} L · {pct} % del grupo
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold text-ink-subtle">Total del grupo</p>
          <p className="cifra-lg text-ink">{total > 0 ? `$${mxn(total)}` : '—'}</p>
          <p className="text-[11px] text-ink-subtle">{groupLiters.toLocaleString('es-MX')} L</p>
        </div>
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-[11px] text-ink-muted">
        <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-turquesa-700" aria-hidden />
        Entre más vecinos se juntan, el traslado y el cargo fijo se reparten entre todos y cada hogar paga
        menos. El monto final se confirma al guardar.
      </p>
    </div>
  )
}
