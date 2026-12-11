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
        return {"error": self.code, "message": self.message, **self.extra}
