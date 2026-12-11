"""Impuestos y comisión (API_V2.md §0 y §9). Todo es orientativo, no asesoría fiscal.

- Agua doméstica en pipa: IVA 0 %. Traslado, cargo fijo y ajuste al mínimo: IVA 16 % incluido.
- ISR del pipero (RESICO persona física): tasa por tramo del ingreso mensual sin IVA.
- Comisión de la plataforma: 6 % + IVA sobre el total sin IVA, con 30 días de promo desde el
  alta de la pipa y tope mensual de $1,500 (sin IVA).
"""

from datetime import datetime, timedelta
from decimal import Decimal

from core.utils import money, num
from services import fleet_logic as fleet

IVA = Decimal("0.16")
COMMISSION_RATE = Decimal("0.06")
PROMO_DAYS = 30
MONTHLY_CAP = Decimal("1500")
NOTE = ("Agua para uso doméstico: IVA 0 % (Art. 2-A LIVA). "
        "Traslado y servicio: IVA 16 % incluido.")
EARNINGS_NOTE = "Cálculo orientativo. Confirma con tu contador."

# (tope del ingreso mensual sin IVA, tasa ISR)
ISR_BRACKETS = (
    (Decimal("25000"), Decimal("0.010")),
    (Decimal("50000"), Decimal("0.011")),
    (Decimal("83333.33"), Decimal("0.015")),
    (Decimal("208333.33"), Decimal("0.020")),
)
ISR_TOP = Decimal("0.025")


# ---------------------------------------------------------------- IVA
def taxes_breakdown(total, water) -> dict:
    """Desglose de un total con IVA incluido. `water` es la parte de agua (IVA 0 %)."""
    total = money(total)
    water = max(Decimal("0"), min(money(water), total))
    service = total - water
    iva = money(service * 16 / 116)
    return {"water": num(water), "service": num(service), "iva": num(iva),
            "subtotal": num(total - iva), "total": num(total), "note": NOTE}


def estimate_water(total, liters, price_per_1000):
    """Agua estimada de un pedido: min(total, litros/1000 * precio por mil)."""
    est = money(Decimal(str(liters or 0)) / 1000 * Decimal(str(price_per_1000 or 0)))
    return min(money(total), est)


# ---------------------------------------------------------------- ISR
def isr_rate(monthly_income) -> Decimal:
    inc = Decimal(str(monthly_income or 0))
    for top, rate in ISR_BRACKETS:
        if inc <= top:
            return rate
    return ISR_TOP


# ---------------------------------------------------------------- comisión
def promo_until(created_at) -> datetime:
    return created_at + timedelta(days=PROMO_DAYS)


def commission_for(subtotal, *, in_promo: bool, accrued_month=Decimal("0")):
    """Comisión (sin IVA) de un pedido: 6 % del subtotal, 0 en promo y sin pasar del tope mensual
    (`accrued_month` es lo ya cobrado ese mes). Devuelve (comisión, tocó_el_tope)."""
    if in_promo:
        return Decimal("0.00"), False
    raw = money(Decimal(str(subtotal)) * COMMISSION_RATE)
    room = max(Decimal("0"), MONTHLY_CAP - Decimal(str(accrued_month)))
    return min(raw, money(room)), raw > room


def order_economics(total, water, *, isr, commission_applies=True) -> dict:
    """Lo que le queda al pipero de un pedido (sin tope mensual): ejemplo y avisos."""
    tx = taxes_breakdown(total, water)
    sub = Decimal(str(tx["subtotal"]))
    comm = money(sub * COMMISSION_RATE) if commission_applies else Decimal("0.00")
    comm_iva = money(comm * IVA)
    isr_amt = money(sub * Decimal(str(isr)))
    net = sub - comm - comm_iva - isr_amt
    return {"iva": tx["iva"], "isr_estimate": num(isr_amt), "commission": num(comm),
            "commission_iva": num(comm_iva), "net": num(net)}


# ---------------------------------------------------------------- ganancias
def _period_bounds(period: str, now_ts: float):
    dt = datetime.fromtimestamp(now_ts, fleet.MX_TZ)
    midnight = dt.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "month":
        return midnight.replace(day=1), dt
    return midnight - timedelta(days=midnight.weekday()), dt


def earnings(conn, prov, period: str, now_ts: float, upper: float | None = None) -> dict:
    """`upper`: si se da, ignora pagos posteriores a ese instante (corte de una semana ya cerrada)."""
    start, end = _period_bounds(period, now_ts)
    # Se traen los pedidos desde el inicio del mes de `start` para aplicar el tope mensual
    # y el tramo de ISR con el ingreso acumulado del mes.
    month_start = start.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = conn.execute(
        """SELECT o.id, o.total_price, o.liters_total,
                  COALESCE((SELECT MAX(m.paid_at) FROM order_members m WHERE m.order_id = o.id),
                           o.updated_at) AS paid_at
             FROM orders o
            WHERE o.provider_id = %s AND o.status IN ('funded','delivered','settled')
              AND o.total_price IS NOT NULL
            ORDER BY 4, o.id""",
        (prov["id"],),
    ).fetchall()
    promo_end = promo_until(prov["created_at"])
    zero = Decimal("0")
    gross = iva_sum = sub_sum = comm_sum = zero
    n = 0
    capped = False
    accrued: dict = {}        # (año, mes) -> comisión ya cobrada
    month_income: dict = {}   # (año, mes) -> ingreso sin IVA
    for r in rows:
        paid = r["paid_at"].astimezone(fleet.MX_TZ)
        if paid < month_start:
            continue
        if upper is not None and paid.timestamp() > upper:
            break
        water = estimate_water(r["total_price"], r["liters_total"], prov["price_per_1000"])
        tx = taxes_breakdown(r["total_price"], water)
        sub = Decimal(str(tx["subtotal"]))
        key = (paid.year, paid.month)
        month_income[key] = month_income.get(key, zero) + sub
        comm, hit = commission_for(sub, in_promo=paid < promo_end, accrued_month=accrued.get(key, zero))
        accrued[key] = accrued.get(key, zero) + comm
        if paid >= start:
            n += 1
            gross += Decimal(str(tx["total"]))
            iva_sum += Decimal(str(tx["iva"]))
            sub_sum += sub
            comm_sum += comm
            capped = capped or hit
    comm_sum = money(comm_sum)
    comm_iva = money(comm_sum * IVA)
    rate = isr_rate(month_income.get((end.year, end.month), zero))
    isr_amt = money(sub_sum * rate)
    now_in_promo = end < promo_end
    from services import contract_service  # import perezoso: evita un ciclo con fleet_service
    penalties = contract_service.provider_penalties(conn, prov["id"], start, end)
    return {
        "period": period, "from": start.isoformat(), "to": end.isoformat(), "orders": n,
        "gross": num(money(gross)), "iva": num(money(iva_sum)), "subtotal": num(money(sub_sum)),
        "commission_rate": 0.06, "commission": num(comm_sum), "commission_iva": num(comm_iva),
        "commission_capped": capped, "promo_active": now_in_promo,
        "promo_until": promo_end.astimezone(fleet.MX_TZ).isoformat() if now_in_promo else None,
        "isr_rate": float(rate), "isr_estimate": num(isr_amt),
        "penalties": num(penalties),
        "net_estimate": num(money(sub_sum) - comm_sum - comm_iva - isr_amt - penalties),
        "note": EARNINGS_NOTE,
    }
