"""El agente califica la tarifa por el signo de la diferencia contra la mediana."""

from services import provider_agent_service as pa
from services.tariff_service import verdict_phrase


def test_encima_de_la_mediana_nunca_es_competitiva():
    for v in ("competitivo", "alto", "muy_alto"):
        frase = verdict_phrase(4.8, v)
        assert "más cara que la mediana" in frase
        assert "competitiv" not in frase


def test_debajo_de_la_mediana_y_igual():
    assert "más barata" in verdict_phrase(-4.8, "competitivo")
    assert verdict_phrase(0, "competitivo") == "igual a la mediana"


def test_respuesta_por_reglas_usa_el_signo():
    ctx = {
        "tarifa": {"price_per_1000": 100, "price_per_km": 5, "fixed_fee": 50, "min_total": 200,
                   "mediana_mercado_por_mil": 95, "diferencia_vs_mediana_pct": 4.8, "veredicto": "competitivo",
                   "ejemplo": {"liters": 10000, "distance_km": 5, "total": 1200}},
        "clima": {}, "reputacion": {}, "ganancias_semana": {}, "solicitudes_cercanas": {},
        "pedidos_activos": {}, "amonestaciones": {},
    }
    txt = pa.rule_reply("precio", ctx)
    assert "por encima" in txt and "más cara que la mediana" in txt and "competitiv" not in txt
