import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PRIVACY_CONTACT_EMAIL, PRIVACY_CONTACT_IS_PLACEHOLDER, PRIVACY_UPDATED } from '../lib/legal'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="titulo-md text-ink">{title}</h2>
      {children}
    </section>
  )
}

const ul = 'list-disc space-y-1 pl-5'

/** Aviso de privacidad integral (simplificado, estilo LFPDPPP). Página pública. */
export function PrivacyPage() {
  const navigate = useNavigate()
  const contact = PRIVACY_CONTACT_IS_PLACEHOLDER ? (
    <mark className="rounded bg-ambar-50 px-1 font-bold text-ink ring-1 ring-ambar-500/60">{PRIVACY_CONTACT_EMAIL}</mark>
  ) : (
    <a className="font-bold text-turquesa-700 underline" href={`mailto:${PRIVACY_CONTACT_EMAIL}`}>
      {PRIVACY_CONTACT_EMAIL}
    </a>
  )

  return (
    <div className="h-dvh overflow-y-auto bg-surface text-ink">
      <div className="mx-auto max-w-2xl space-y-6 px-4 py-6 text-sm leading-relaxed text-ink-muted md:py-10">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-xs font-bold text-turquesa-700 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Volver
        </button>

        <header className="space-y-2">
          <h1 className="titulo-xl text-ink">Aviso de privacidad</h1>
          <p className="text-xs text-ink-subtle">Última actualización: {PRIVACY_UPDATED}</p>
          <p className="rounded-2xl border border-ambar-500/50 bg-ambar-50 p-3 text-xs text-ink">
            Agua en tu Casa es una demostración creada para un hackatón. Aun así tratamos tus datos con cuidado, como se
            explica a continuación.
          </p>
        </header>

        <Section title="1. Responsable">
          <p>
            El equipo &quot;Agua en tu Casa&quot; (proyecto de Hackatón México 2026: José Manuel Cisneros y Ernesto Bautista
            Romero) es responsable del tratamiento de tus datos personales.
          </p>
        </Section>

        <Section title="2. Datos que recabamos">
          <ul className={ul}>
            <li>Cuenta: correo y nombre.</li>
            <li>Ubicación y dirección de entrega.</li>
            <li>Litros, pedidos y pagos.</li>
            <li>
              Teléfono, solo si eliges cobro por notificación CoDi (guardamos únicamente los últimos 4 dígitos).
            </li>
            <li>
              Si eres pipero: nombre, teléfono, modalidad o empresa, datos de la pipa (placas, capacidad, zonas y
              horario), calificaciones y reportes.
            </li>
            <li>
              Si eres pipero: tu CLABE. Se registra con el proveedor de pagos; en la app solo se muestran los últimos 4
              dígitos.
            </li>
          </ul>
          <p>No recabamos datos personales sensibles.</p>
        </Section>

        <Section title="3. Para qué usamos tus datos">
          <p className="font-bold text-ink">Finalidades primarias (necesarias para el servicio):</p>
          <ul className={ul}>
            <li>Crear y operar tu cuenta.</li>
            <li>Cotizar y coordinar entregas.</li>
            <li>Organizar compras en conjunto con vecinos.</li>
            <li>Cobros CoDi y liquidaciones.</li>
            <li>Seguridad y prevención de fraude.</li>
          </ul>
          <p className="font-bold text-ink">Finalidad secundaria:</p>
          <ul className={ul}>
            <li>Mejorar el servicio con estadísticas agregadas. Puedes oponerte escribiéndonos (ver sección 6).</li>
          </ul>
        </Section>

        <Section title="4. Con quién compartimos tus datos">
          <p>Usamos proveedores que tratan datos por nuestra cuenta (encargados) y servicios de terceros:</p>
          <ul className={ul}>
            <li>Clerk: autenticación e inicio de sesión.</li>
            <li>
              pey: cobros CoDi. En producción, cada pipa tiene su propia cuenta de pey y el pago de cada hogar llega
              directo a ella; la plataforma no recibe ni guarda ese dinero. Por ahora, solo con fines demostrativos,
              los cobros llegan a una única cuenta demo de pey (titular: Ramón).
            </li>
            <li>Neon: base de datos.</li>
            <li>Render y AWS Amplify: hospedaje.</li>
            <li>
              OpenStreetMap: mosaicos del mapa. Nominatim y Photon (OpenStreetMap y komoot): conversión de un punto del
              mapa a dirección y búsqueda de direcciones mientras escribes. Reciben el texto que escribes o las
              coordenadas del punto, junto con la dirección IP desde la que se consulta, sin tu nombre ni otros datos
              personales.
            </li>
            <li>
              Open-Meteo: pronóstico del clima. Recibe las coordenadas aproximadas del punto de entrega para obtener el
              clima; no recibe datos personales.
            </li>
            <li>
              Google Gemini: asistente y agente. Recibe el contexto del pedido o de la tarifa, no tu contraseña ni tu
              CLABE completa.
            </li>
          </ul>
          <p>
            Dentro de la app: los vecinos del mismo pedido ven tu nombre, tus litros y el estado de tu pago. El pipero
            ve la dirección, los litros y el contacto necesarios para entregar.
          </p>
          <p>No vendemos tus datos.</p>
        </Section>

        <Section title="5. Cookies y almacenamiento local">
          <p>Guardamos en tu navegador lo mínimo para que la app funcione:</p>
          <ul className={ul}>
            <li>La sesión de Clerk.</li>
            <li>Preferencias, como no volver a mostrar el aviso de demostración.</li>
            <li>El modo cliente o pipero que usas en cada pestaña.</li>
          </ul>
        </Section>

        <Section title="6. Derechos ARCO y revocación del consentimiento">
          <p>
            Puedes acceder, rectificar o cancelar tus datos, oponerte a su tratamiento o revocar tu consentimiento
            escribiendo a {contact}. Indica tu nombre, el correo de tu cuenta y qué derecho quieres ejercer. Te
            responderemos en un máximo de 20 días hábiles.
          </p>
        </Section>

        <Section title="7. Conservación">
          <p>
            Conservamos tus datos mientras tu cuenta esté activa y el tiempo necesario para cumplir con cobros,
            liquidaciones y obligaciones aplicables. Al ser una demostración, los datos pueden borrarse al terminar el
            hackatón.
          </p>
        </Section>

        <Section title="8. Cambios a este aviso">
          <p>
            Si cambiamos este aviso, publicaremos la nueva versión en esta misma página con su fecha de actualización.
          </p>
        </Section>

        <footer className="border-t border-line pt-4 text-xs text-ink-subtle">
          Última actualización: {PRIVACY_UPDATED}.{' '}
          <Link to="/login" className="font-bold text-turquesa-700 hover:underline">
            Ir a la app
          </Link>
        </footer>
      </div>
    </div>
  )
}
