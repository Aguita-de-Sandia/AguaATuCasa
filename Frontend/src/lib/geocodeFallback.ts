/**
 * Respaldo de geocodificación desde el navegador: si el backend no responde (p. ej. el servidor
 * está bloqueado por Photon/Nominatim) se llama directo a los servicios públicos. Los navegadores
 * mandan Referer; no se necesitan encabezados propios. Es un espejo de
 * Backend/services/geocode_search_service.py y geocode_service.py.
 */
import type { AddressResult, ReverseAddress } from '../types'

const PHOTON_URL = 'https://photon.komoot.io/api/'
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/reverse'
const MEXICO_BBOX = '-118.6,14.3,-86.5,32.8'
const TIMEOUT_MS = 6000

const GENERIC = new Set([
  'calle', 'av', 'avenida', 'privada', 'cerrada', 'calzada', 'eje', 'andador', 'callejon', 'callejón', 'camino',
  'carretera', 'boulevard', 'blvd', 'circuito', 'prolongacion', 'prolongación', 'retorno', 'paseo', 'periferico',
  'periférico', 'viaducto', 'diagonal',
])
const NUM = String.raw`(?:(?:#|no\.?|n[úu]m\.?|n[úu]mero|n[°º])\s*)?(\d{1,5}(?:-?[A-Za-z])?)`
const TRAILING = new RegExp(String.raw`^(.*?\S)\s+${NUM}\s*((?:,.*)?)$`, 'i')
const LEADING = new RegExp(String.raw`^${NUM}\s+([^\d,].*)$`, 'i')
const STREET_START =
  /^(calle|av\.?|avenida|privada|cerrada|calzada|eje|andador|callej[oó]n|camino|carretera|bulevar|boulevard|blvd\.?|circuito|prolongaci[oó]n|retorno|paseo|perif[eé]rico|viaducto|diagonal)(?![\p{L}\d])/iu

/** ('calle y colonia sin número', 'número'); número '' si no hay. "Coruña 391, Viaducto Piedad", "#391", "391-A"… */
export function splitNumber(raw: string): [string, string] {
  const q = raw.trim().replace(/\s+/g, ' ')
  let text: string
  let num: string
  let rest = ''
  const t = TRAILING.exec(q)
  if (t) {
    text = t[1].trim()
    num = t[2]
    rest = t[3]
  } else {
    const l = LEADING.exec(q)
    if (!l) return [q, '']
    num = l[1]
    text = l[2].trim()
  }
  const letters = text.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '')
  if (letters.length < 3 || GENERIC.has(text.toLowerCase().replace(/\.$/, ''))) return [q, '']
  return [(text + rest).trim(), num.toUpperCase()]
}

/** Consultas a Photon en orden: la dada, con "calle " delante y solo la calle (sin colonia). */
export function queryVariants(text: string): string[] {
  const first = text.split(',')[0].trim()
  const out = [text]
  if (!STREET_START.test(text)) out.push(`calle ${text}`)
  if (text.includes(',')) out.push(STREET_START.test(first) ? first : `calle ${first}`)
  return out.filter((v, i) => out.findIndex((w) => w.toLowerCase() === v.toLowerCase()) === i)
}

function col(n: string): string {
  if (!n) return ''
  return /^(col\.?|colonia|barrio|fracc\.?|fraccionamiento|unidad|pueblo|ampliaci[oó]n)(?![\p{L}\d])/iu.test(n) ? n : `Col. ${n}`
}

function pick(props: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = props[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

function join(parts: string[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    if (p && !seen.has(p.toLowerCase())) {
      seen.add(p.toLowerCase())
      out.push(p)
    }
  }
  return out.join(', ').slice(0, 200)
}

interface PhotonFeature {
  geometry?: { coordinates?: number[] }
  properties?: Record<string, unknown>
}

function formatFeature(feat: PhotonFeature, typed: string): AddressResult | null {
  const props = feat?.properties ?? {}
  const c = feat?.geometry?.coordinates ?? []
  if (String(props.countrycode ?? '').toUpperCase() !== 'MX' || c.length < 2) return null
  const lng = Number(c[0])
  const lat = Number(c[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  let street = pick(props, 'street')
  let number = pick(props, 'housenumber')
  if (!street && (props.osm_key === 'highway' || props.type === 'street')) street = pick(props, 'name')
  const locality = pick(props, 'locality')
  const neighborhood = locality || (pick(props, 'county', 'city') ? pick(props, 'district') : '')
  const borough = locality ? pick(props, 'district', 'county', 'city') : pick(props, 'county', 'city')
  const state = pick(props, 'state')
  const name = pick(props, 'name')
  if (street && typed) number = typed
  const first = street ? `${street} ${number}`.trim() : name
  if (!first && !neighborhood) return null
  return {
    label: join([first, col(neighborhood), borough, state]),
    street: street || name,
    number,
    neighborhood,
    borough,
    state,
    postcode: pick(props, 'postcode'),
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
  }
}

/** Dirección corta estilo México de una respuesta de Nominatim (jsonv2). null si no hay calle ni colonia. */
export function formatReverse(raw: unknown): ReverseAddress | null {
  const a = ((raw as { address?: Record<string, unknown> } | null)?.address ?? {}) as Record<string, unknown>
  const street = pick(a, 'road', 'pedestrian', 'footway', 'residential', 'path')
  const number = pick(a, 'house_number')
  const neighborhood = pick(a, 'neighbourhood', 'suburb', 'quarter', 'residential_area')
  const borough = pick(a, 'city_district', 'borough', 'municipality', 'county', 'city', 'town')
  if (!street && !neighborhood) return null
  const first = street ? `${street} ${number}`.trim() : ''
  return {
    address: join([first, col(neighborhood), borough]),
    street,
    number,
    neighborhood,
    borough,
    postcode: pick(a, 'postcode'),
  }
}

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController()
  const t = window.setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    window.clearTimeout(t)
  }
}

// Nominatim: máx. 1 petición por segundo (cola simple en el cliente).
let nominatimChain: Promise<unknown> = Promise.resolve()
let lastNominatim = 0

function nominatimSlot<T>(task: () => Promise<T>): Promise<T> {
  const run = nominatimChain.then(async () => {
    const wait = 1000 - (Date.now() - lastNominatim)
    if (wait > 0) await new Promise((r) => window.setTimeout(r, wait))
    lastNominatim = Date.now()
    return task()
  })
  nominatimChain = run.catch(() => undefined)
  return run
}

/** Geocodificación inversa directa a Nominatim (solo por acciones explícitas: ubicarme o soltar el pin). */
export async function clientReverse(lat: number, lng: number): Promise<ReverseAddress | null> {
  const url =
    `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&accept-language=es&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`
  const raw = await nominatimSlot(() => getJson(url))
  return formatReverse(raw)
}

/** Búsqueda directa a Photon (calle + colonia sin el número; el número se vuelve a poner). */
export async function clientSearch(q: string, bias?: { lat: number; lng: number }): Promise<AddressResult[]> {
  const [text, number] = splitNumber(q)
  const results: AddressResult[] = []
  const seen = new Set<string>()
  let answered = false
  let lastError: unknown = null
  for (const variant of queryVariants(text)) {
    const params = new URLSearchParams({ q: variant, limit: '6', bbox: MEXICO_BBOX })
    if (bias) {
      params.set('lat', bias.lat.toFixed(4))
      params.set('lon', bias.lng.toFixed(4))
    }
    try {
      const data = (await getJson(`${PHOTON_URL}?${params.toString()}`)) as { features?: PhotonFeature[] }
      answered = true
      for (const f of data.features ?? []) {
        const item = formatFeature(f, number)
        if (item && !seen.has(item.label.toLowerCase())) {
          seen.add(item.label.toLowerCase())
          results.push(item)
        }
      }
      if (results.length > 0) break
    } catch (err) {
      lastError = err
    }
  }
  if (!answered) throw lastError ?? new Error('Photon no respondió')
  return results.slice(0, 6)
}
