import type {
  BankAccount,
  BankAccountInput,
  CodiChargeResponse,
} from '../types'
import type { useApi } from './client'

type Request = ReturnType<typeof useApi>['request']

/** Cobro CoDi (QR) de mi parte del pedido. POST crea o reutiliza el QR. */
export function createCodiCharge(request: Request, orderId: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/charge`, { method: 'POST' })
}

/** Estado del cobro CoDi (el backend también concilia con pey). */
export function getCodiCharge(request: Request, orderId: string) {
  return request<CodiChargeResponse>(`/api/orders/${orderId}/codi/charge`)
}

export function getBankAccount(request: Request) {
  return request<{ bank_account: BankAccount | null }>('/api/provider/bank-account')
}

export function saveBankAccount(request: Request, input: BankAccountInput) {
  return request<{ bank_account: BankAccount }>('/api/provider/bank-account', {
    method: 'POST',
    body: input,
  })
}
