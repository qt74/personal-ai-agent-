"""Court-side connectors.

Four integration options are defined in the architecture (API, authorised RPA,
one-click sync, document import). Only the ones that can be honestly provided
today are implemented:

  * ``SyntheticCourtConnector`` — the development/PoC source: fabricated
    documents from ``fixtures/``. No real system is contacted.
  * ``UploadImportConnector`` — Option D: documents an employee already
    downloaded and uploaded to the firm. Needs no court credentials at all.
  * ``OfficialApiConnector`` — Option A skeleton. Deliberately raises until a
    real, authorised endpoint and credentials are supplied by the firm; it does
    not pretend an integration exists.
  * Option B (RPA) is intentionally NOT implemented here: it must not be built
    before the firm holds written authorisation from the judicial authority.
    ``AuthorisedRpaConnector`` documents the contract and refuses to run
    without an explicit, recorded authorisation reference.
"""
import time
from dataclasses import dataclass, field as dc_field
from pathlib import Path

from .security import content_hash


@dataclass
class CourtDocumentRef:
    source_ref: str
    title: str
    published_at: str | None = None
    case_hint: str | None = None          # court-side case label, if listed
    meta: dict = dc_field(default_factory=dict)


class CourtConnector:
    """Base class. Subclasses must respect the source's access limits."""

    name = "base"
    mode = "none"
    min_interval_seconds = 1.0            # politeness / rate-limit floor

    def __init__(self):
        self._last_call = 0.0

    def _throttle(self):
        wait = self.min_interval_seconds - (time.monotonic() - self._last_call)
        if wait > 0:
            time.sleep(wait)
        self._last_call = time.monotonic()

    def list_updates(self, since=None, case_filter=None):
        raise NotImplementedError

    def fetch(self, ref: CourtDocumentRef):
        """Return (raw_bytes, text, meta). Original bytes are never modified."""
        raise NotImplementedError


class SyntheticCourtConnector(CourtConnector):
    """Reads the synthetic fixture set. For development and testing only."""

    name = "synthetic"
    mode = "synthetic"
    min_interval_seconds = 0.0

    def __init__(self, directory=None):
        super().__init__()
        self.directory = Path(directory or Path(__file__).resolve().parent / "fixtures")

    def list_updates(self, since=None, case_filter=None):
        refs = []
        for path in sorted(self.directory.glob("*.txt")):
            ref = CourtDocumentRef(
                source_ref=f"synthetic://{path.name}",
                title=path.stem,
                published_at=None,
                meta={"path": str(path), "ocr": "ocr" in path.name},
            )
            if case_filter and case_filter not in path.name:
                continue
            refs.append(ref)
        return refs

    def fetch(self, ref: CourtDocumentRef):
        self._throttle()
        raw = Path(ref.meta["path"]).read_bytes()
        return raw, raw.decode("utf-8"), {"ocr_applied": bool(ref.meta.get("ocr"))}


class UploadImportConnector(CourtConnector):
    """Option D: bulk import of documents an employee uploaded to the firm.

    Needs no court credentials and no automation against the court website, so
    it is the one option that is always available.
    """

    name = "upload_import"
    mode = "import"
    min_interval_seconds = 0.0

    def __init__(self, uploads):
        """``uploads``: list of (filename, raw_bytes, ocr_applied)."""
        super().__init__()
        self.uploads = list(uploads)

    def list_updates(self, since=None, case_filter=None):
        return [CourtDocumentRef(source_ref=f"upload://{name}", title=name,
                                 meta={"index": i, "ocr": ocr})
                for i, (name, _raw, ocr) in enumerate(self.uploads)]

    def fetch(self, ref: CourtDocumentRef):
        _name, raw, ocr = self.uploads[ref.meta["index"]]
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            # A real deployment hands non-text bytes to the OCR/parse service.
            raise ValueError("Binary upload requires the document parsing service "
                             "(PDF/DOCX/OCR) — not available in this build")
        return raw, text, {"ocr_applied": bool(ocr)}


class OfficialApiConnector(CourtConnector):
    """Option A skeleton — not functional until the firm supplies real access.

    Kept as a typed contract so the pipeline above it is already API-shaped:
    when credentials and an endpoint exist, only this class changes.
    """

    name = "official_api"
    mode = "api"

    def __init__(self, base_url=None, credential_ref=None, verified=False):
        super().__init__()
        self.base_url = base_url
        self.credential_ref = credential_ref   # name of a secret, never the secret
        self.verified = verified

    def _require(self):
        raise NotImplementedError(
            "No verified official court API is configured. This connector stays "
            "inert until the firm provides (a) the endpoint, (b) written "
            "authorisation, and (c) a credential reference held in the secret "
            "store. Nothing is simulated in its place.")

    def list_updates(self, since=None, case_filter=None):
        self._require()

    def fetch(self, ref):
        self._require()


class AuthorisedRpaConnector(CourtConnector):
    """Option B contract. Refuses to operate without a recorded authorisation.

    Deliberately not implemented: browser automation against a judicial portal
    may breach its terms of use, and must never attempt to defeat CAPTCHA or
    multi-factor authentication. The firm obtains written permission first; the
    authorisation reference is then recorded here and in the audit log.
    """

    name = "authorised_rpa"
    mode = "rpa"
    min_interval_seconds = 5.0

    def __init__(self, authorisation_ref=None):
        super().__init__()
        self.authorisation_ref = authorisation_ref

    def _require(self):
        if not self.authorisation_ref:
            raise PermissionError(
                "RPA against the court portal requires a recorded written "
                "authorisation reference. None provided — refusing to run.")
        raise NotImplementedError(
            "RPA driver not built in this phase. It will not be built before "
            "authorisation is on file and the portal's terms of use are reviewed.")

    def list_updates(self, since=None, case_filter=None):
        self._require()

    def fetch(self, ref):
        self._require()


def document_hash(raw: bytes) -> str:
    return content_hash(raw)
