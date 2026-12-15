import { createContext, useContext } from 'react'

const KEY = 'agua_demo_notice_hidden'

export function isDemoNoticeHidden(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setDemoNoticeHidden(hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // sin almacenamiento local: el aviso simplemente vuelve a salir
  }
}

export interface DemoNoticeApi {
  /** Vuelve a abrir el aviso de demostración. */
  openDemoNotice: () => void
}

export const DemoNoticeContext = createContext<DemoNoticeApi>({ openDemoNotice: () => {} })

export function useDemoNotice(): DemoNoticeApi {
  return useContext(DemoNoticeContext)
}
