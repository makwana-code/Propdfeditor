# ProPDF Studio

## Offline Windows desktop build

The repository also contains an Electron + native PDFium Windows x64 desktop application. The latest verified Windows CI build is [workflow run #279](https://github.com/makwana-code/Propdfeditor/actions/runs/49278472759) (commit `5e65dcf30a2725f64365eb9e0f4598191e71da6b`). All 21 workflow steps passed, including frontend checks, native PDFium compilation and smoke rendering, Electron editing/recovery integration tests, Windows installer/portable packaging, and artifact upload.

To obtain the Windows packages, open the workflow run above, scroll to **Artifacts**, and download `propdf-studio-offline-windows`. The artifact expires on 2026-12-28. It is a CI build artifact, not a signed public release.

The offline desktop app currently supports local PDF opening, bounded page rendering, text extraction, adding text, image insertion, drawing, visual whiteout, rasterized-page redaction, page rotation/reordering/deletion, merge/split, Save a Copy, and session recovery. Support varies by PDF feature and is not a claim of complete Acrobat/Nitro parity.

**Known release gaps:** editing existing PDF text objects in place is not implemented in the native offline engine; native-app OCR, layout-preserving Word/Excel conversion, full-document search/indexing, and a complete redaction security audit remain pending. Physical mouse interaction and clean Windows 10/11 install/upgrade/uninstall/offline acceptance tests are also pending. Synthetic 150,000-page and sparse 30 GiB smoke tests do not establish dense 30 GiB production support. See [the offline desktop acceptance checklist](docs/OFFLINE_DESKTOP_ACCEPTANCE_CHECKLIST.md) before making release-readiness claims.


ProPDF Studio is an existing React + TypeScript + Vite frontend and Express + TypeScript API starter for a browser-based PDF workspace.

## Implemented in this project

- Select and validate a PDF in the browser, then preview it with the browser's built-in PDF viewer.
- Navigate between pages with bounded page controls.
- Add new text to a selected page and export a new PDF locally using `pdf-lib`.
- Upload a PDF to the API, validate its structure, and download it by generated document ID.
- Merge 2–10 PDFs through the API and download the merged result.
- API rate limiting, security headers, CORS allow-list, upload size/count limits, UUID storage names, and temporary merge-file cleanup.
- PostgreSQL Prisma starter schema, Docker build, Railway configuration, Vercel frontend configuration, and GitHub Actions CI workflow.

## Important scope and production limitations

This is a repaired functional MVP, not a complete Nitro/Acrobat replacement and not yet a production document service. It does not edit existing PDF text objects, OCR scanned pages, convert Office documents, apply permanent secure redactions, validate digital signatures, or provide a complete annotation/form/signature suite. Authentication and authorization are not implemented, the Prisma schema is not wired into the API, and uploads currently use local disk rather than durable private object storage. Do not expose confidential documents to a public deployment until authentication, ownership checks, durable storage, retention/deletion controls, and security testing are implemented.

## Requirements and local development

- Node.js 20.11 or newer
- npm 10 or newer

```bash
npm install
cp backend/.env.example backend/.env
npm run dev
```

Frontend: http://localhost:5173  
API health: http://localhost:4000/api/health

Set `VITE_API_URL` in `frontend/.env` to the API base URL ending in `/api` when the backend is not on localhost.

## Verify

```bash
npm run typecheck
npm run build
npm test
```

See `docs/DEPLOYMENT.md` before deployment. Deploy `frontend` and `backend` as separate services.
