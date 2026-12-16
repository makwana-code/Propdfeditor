from http.server import BaseHTTPRequestHandler
from email.parser import BytesParser
from email.policy import default
import json
import fitz

MAX_BYTES = 4_000_000

class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        doc = None
        try:
            n = int(self.headers.get("Content-Length", "0"))
            content_type = self.headers.get("Content-Type", "")
            if n <= 0 or n > MAX_BYTES + 20000 or not content_type.startswith("multipart/form-data"):
                self.error_json(413, "PDF protection supports up to 4 MB.")
                return
            raw = self.rfile.read(n)
            msg = BytesParser(policy=default).parsebytes(("Content-Type: " + content_type + "\r\nMIME-Version: 1.0\r\n\r\n").encode() + raw)
            fields = {}
            for part in msg.iter_parts():
                name = part.get_param("name", header="content-disposition")
                if name in ("file", "userPassword", "ownerPassword", "print", "copy", "edit"):
                    fields[name] = part.get_payload(decode=True)
            data = fields.get("file", b"")
            user = fields.get("userPassword", b"").decode("utf-8")
            owner = fields.get("ownerPassword", b"").decode("utf-8")
            if not data.startswith(b"%PDF-") or len(data) > MAX_BYTES or not user or not owner or user == owner or len(user.encode()) > 127 or len(owner.encode()) > 127:
                self.error_json(400, "Invalid PDF or passwords. Use separate nonempty passwords.")
                return
            doc = fitz.open(stream=data, filetype="pdf")
            if doc.needs_pass:
                self.error_json(422, "Open an unencrypted PDF first.")
                return
            permissions = 0
            if fields.get("print") == b"true":
                permissions |= fitz.PDF_PERM_PRINT | fitz.PDF_PERM_PRINT_HQ
            if fields.get("copy") == b"true":
                permissions |= fitz.PDF_PERM_COPY | fitz.PDF_PERM_ACCESSIBILITY
            if fields.get("edit") == b"true":
                permissions |= fitz.PDF_PERM_MODIFY | fitz.PDF_PERM_ANNOTATE | fitz.PDF_PERM_FORM | fitz.PDF_PERM_ASSEMBLE
            output = doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw=owner, user_pw=user, permissions=permissions, garbage=3, deflate=True)
            with fitz.open(stream=output, filetype="pdf") as check:
                if not check.needs_pass or not check.authenticate(user) or check.page_count != doc.page_count:
                    raise ValueError("Encryption verification failed")
            if len(output) > 4_200_000:
                self.error_json(413, "Encrypted PDF exceeds the service response limit.")
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(output)))
            self.end_headers()
            self.wfile.write(output)
        except Exception:
            self.error_json(422, "Could not encrypt PDF.")
        finally:
            if doc is not None:
                doc.close()

    def error_json(self, status, message):
        data = json.dumps({"error": message}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
