import type { CancelPolicy } from '../types'

const mxn = (n: number) => `$${n.toLocaleString('es-MX', { maximumFractionDigits: 2 })}`

type Cell = { main: string; detail: string }

function build(policy: CancelPolicy, side: 'client' | 'provider') {
  const c = policy.client
  const p = policy.provider
  const clientFirm = `${mxn(c.firmado.penalty)} (${c.firmado.pct} % del total, mín. ${mxn(c.firmado.min)})`
  const clientRoad = `Cargo de traslado, mín. ${mxn(c.en_camino.min_penalty)} (${c.en_camino.min_pct} % del total)`
  const provFirm = `${mxn(p.firmado.penalty)} (${p.firmado.pct} % del total, mín. ${mxn(p.firmado.min)})`
  const provRoad = `${mxn(p.en_camino.penalty)} (${p.en_camino.pct} % del total, mín. ${mxn(p.en_camino.min)})`

  const clientCancels: Cell[] = [
    {
      main: 'Sin costo y sin sanción para nadie',
      detail: 'El viaje aún no está confirmado. No cuenta para el bloqueo. Quien ya pagó recibe el 100 %.',
    },
    {
      main: clientFirm,
      detail:
        'Se descuenta del reembolso y la pipa se la queda por su tiempo. Cuenta para el bloqueo: con 2 en 30 días, 7 días sin poder pedir.',
    },
    {
      main: clientRoad,
      detail:
        'Se descuenta del reembolso y la pipa se la queda por el traslado. Cuenta para el bloqueo: con 2 en 30 días, 7 días sin poder pedir.',
    },
  ]
  const providerCancels: Cell[] = [
    {
      main: 'Sin costo y sin sanción para nadie',
      detail: 'Sin strike ni amonestación. Reembolsa el 100 % de lo ya pagado, si hubiera algo.',
    },
    {
      main: provFirm,
      detail: 'Reembolsa el 100 %, suma un strike y paga la amonestación en su liquidación semanal con la plataforma.',
    },
    {
      main: provRoad,
      detail: 'Reembolsa el 100 %, suma un strike y paga la amonestación en su liquidación semanal con la plataforma.',
    },
  ]
  return side === 'client'
    ? { mine: clientCancels, other: providerCancels }
    : { mine: providerCancels, other: clientCancels }
}

const ROWS = ['Antes de pagar', 'Ya pagado, antes de salir', 'En camino']

/** Tabla "Si se cancela": qué pasa, quién lo recibe y cómo se cobra según la fase y quién cancela. */
export function CancelPolicyTable({ policy, side }: { policy: CancelPolicy; side: 'client' | 'provider' }) {
  const { mine, other } = build(policy, side)
  const otherName = side === 'client' ? 'la pipa' : 'el cliente'
  return (
    <section aria-label="Si se cancela" className="space-y-1.5">
      <h3 className="etiqueta text-ink-muted">Si se cancela</h3>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
          <thead className="bg-surface text-ink-muted">
            <tr>
              <th scope="col" className="px-2.5 py-2 font-bold">
                Momento
              </th>
              <th scope="col" className="px-2.5 py-2 font-bold">
                Cancelas tú
              </th>
              <th scope="col" className="px-2.5 py-2 font-bold">
                Cancela {otherName}
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((label, i) => (
              <tr key={label} className="border-t border-line align-top">
                <th scope="row" className="px-2.5 py-2 font-bold text-ink">
                  {label}
                </th>
                {[mine[i], other[i]].map((cell, j) => (
                  <td key={j} className="px-2.5 py-2 text-ink">
                    <strong>{cell.main}</strong>
                    <span className="mt-0.5 block text-ink-muted">{cell.detail}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ink-subtle">
        &quot;Antes de pagar&quot; es mientras falte algún pago: el viaje se confirma, y la pipa sale, solo con el
        pedido pagado completo; por eso nadie sufre sanción si se cancela antes. Si la pipa se retrasa más de 60 minutos, el cliente cancela gratis y la amonestación es para la pipa.
      </p>
    </section>
  )
}
