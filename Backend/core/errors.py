"""Errores de la API."""


class ApiError(Exception):
    """Error que se convierte en JSON {"error": code, "message": msg} con status."""

    def __init__(self, status: int, code: str, message: str = "", extra: dict | None = None):
        super().__init__(message or code)
        self.status = status
        self.code = code
        self.message = message or code
        self.extra = extra or {}

    def to_dict(self):
        extra = dict(self.extra)
        details = extra.pop("details", None)
        if details is not None:
            # Con `details` la forma es {error:{code,message,details}} (API_V2.md); `message`
            # también va arriba para los clientes que leen la forma plana.
            return {"error": {"code": self.code, "message": self.message, "details": details},
                    "message": self.message, **extra}
        return {"error": self.code, "message": self.message, **extra}
