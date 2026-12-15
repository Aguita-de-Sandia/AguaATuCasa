"""El total solo cambia con un aviso visible (total_adjustment) y los nombres nunca son un correo."""

from services.order_view import public_name
from test_v3 import LUPITA, _direct, clock  # noqa: F401


def test_cambio_de_litros_deja_aviso_con_antes_y_despues(client, clock):  # noqa: F811
    o = _direct(client, clock, liters=4000)
    assert o["total_adjustment"] is None
    r = client.patch(f"/api/orders/{o['id']}/members/me", json={"liters": 1000}, headers=LUPITA)
    assert r.status_code == 200, r.get_json()
    adj = r.get_json()["total_adjustment"]
    assert adj["from_liters"] == 4000 and adj["to_liters"] == 1000
    assert adj["from_total"] > adj["to_total"] > 0


def test_public_name_nunca_expone_correo():
    assert public_name("ana@mail.com", True) == "Vecino organizador"
    assert public_name("", False) == "Vecino"
    assert public_name("Ana López", True) == "Ana López"
