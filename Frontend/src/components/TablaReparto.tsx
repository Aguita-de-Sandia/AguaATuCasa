import { CheckCircle2, Clock } from 'lucide-react'
import type { Member } from '../types'
import { StatusBadge } from './StatusBadge'

interface TablaRepartoProps {
  members: Member[]
  currentUserId?: string
  currentUserRole?: string
  totalMxn: number
  totalLiters: number
}

export function TablaReparto({
  members,
  currentUserId,
  currentUserRole,
  totalMxn,
  totalLiters,
}: TablaRepartoProps) {
  return (
    <div className="rounded-2xl border border-line bg-surface-raised p-4 shadow-2xs">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-ink">Tabla de reparto</h2>
        <span className="text-xs text-ink-subtle">
          {members.length} hogar(es) · {totalLiters.toLocaleString('es-MX')} L
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-ink-subtle">
              <th className="pb-2 font-semibold">Hogar</th>
              <th className="pb-2 font-semibold">Litros</th>
              <th className="pb-2 font-semibold">Aporte</th>
              <th className="pb-2 font-semibold">Aceptó</th>
              <th className="pb-2 text-right font-semibold">Pagó</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {members.map((m) => {
              const isMine =
                m.user_id === currentUserId ||
                (currentUserRole !== 'proveedor' && m.role === currentUserRole)
              return (
                <tr
                  key={m.id}
                  className={isMine ? 'bg-turquesa-100/70 font-medium' : 'bg-surface-raised'}
                >
                  <td className="py-2.5 pr-2">
                    <p className="font-semibold text-ink">
                      {m.name}{' '}
                      {isMine && (
                        <span className="rounded bg-turquesa-100 px-1.5 py-0.5 text-[10px] font-bold text-turquesa-700">
                          Tú
                        </span>
                      )}
                    </p>
                    <p className="max-w-[16rem] break-words text-[11px] text-ink-subtle">{m.address}</p>
                  </td>
                  <td className="py-2.5 text-ink-muted">
                    {m.liters.toLocaleString('es-MX')} L
                  </td>
                  <td className="py-2.5 font-bold text-ink">
                    {m.amount_mxn > 0 ? `$${m.amount_mxn.toLocaleString('es-MX')}` : '—'}
                  </td>
                  <td className="py-2.5">
                    {m.accepted ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-aceptado">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Sí
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-ink-subtle">
                        <Clock className="h-3.5 w-3.5" /> Pendiente
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <StatusBadge
                      tone={
                        m.payment_status === 'confirmed'
                          ? 'emerald'
                          : m.payment_status === 'requested'
                            ? 'amber'
                            : 'slate'
                      }
                    >
                      {m.payment_status === 'confirmed'
                        ? 'Confirmado'
                        : m.payment_status === 'requested'
                          ? 'Solicitado'
                          : 'Pendiente'}
                    </StatusBadge>
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line font-bold text-ink">
              <td className="pt-2.5">Total</td>
              <td className="pt-2.5">{totalLiters.toLocaleString('es-MX')} L</td>
              <td className="pt-2.5">
                {totalMxn > 0 ? `$${totalMxn.toLocaleString('es-MX')} MXN` : 'Sin cotizar'}
              </td>
              <td colSpan={2} className="pt-2.5 text-right text-xs font-normal text-ink-subtle">
                Suma exacta de partidas
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
