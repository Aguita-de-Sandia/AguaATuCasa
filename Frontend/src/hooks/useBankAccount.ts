import { useCallback, useEffect, useState } from 'react'
import { ApiError, getBankAccount, saveBankAccount, useApi } from '../api'
import type { BankAccount, BankAccountInput } from '../types'

const POLL_MS = 20000

/** Cuenta CLABE del proveedor para cobrar con CoDi. Se consulta mientras no esté ACTIVE. */
export function useBankAccount() {
  const { request } = useApi()
  const [bank, setBank] = useState<BankAccount | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await getBankAccount(request)
      setBank(r.bank_account)
    } catch {
      // sin cuenta registrada o backend sin la ruta: se muestra el formulario
    } finally {
      setLoading(false)
    }
  }, [request])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [load])

  const status = bank?.codi_status
  const waiting = status === 'PENDING' || status === 'PROCESSING'
  useEffect(() => {
    if (!waiting) return
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, POLL_MS)
    return () => window.clearInterval(t)
  }, [waiting, load])

  const save = useCallback(
    async (input: BankAccountInput): Promise<boolean> => {
      setSaving(true)
      setError(null)
      try {
        const r = await saveBankAccount(request, input)
        setBank(r.bank_account)
        return true
      } catch (err) {
        setError(
          err instanceof ApiError && err.status === 503
            ? 'CoDi no está disponible por un momento. Intenta de nuevo.'
            : err instanceof Error
              ? err.message
              : 'No se pudo registrar la cuenta.',
        )
        return false
      } finally {
        setSaving(false)
      }
    },
    [request],
  )

  return { bank, loading, saving, error, save }
}
