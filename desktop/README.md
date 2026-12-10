# ProPDF Studio Offline Desktop (foundation)

This folder contains the initial Electron shell for a self-contained desktop build.

## Development

1. Install Node.js LTS only on the developer/build machine.
2. Run `npm install` in `frontend`.
3. Run `npm install` in `desktop`.
4. Run `npm run dev` in `desktop`.

End users will receive packaged Windows installers and will not need Node.js or Python.

## Build Windows packages

Run on a Windows build machine (recommended for signing and final validation):

```powershell
npm run dist:win
```

Artifacts are written to `desktop/release`.

## Security

- Renderer has Node integration disabled and context isolation enabled.
- Only a narrow, explicit preload API is exposed.
- Local PDF data must not be sent to hosted APIs by the offline workflow.

## Important implementation status

This is a desktop-shell foundation, not the completed offline PDF editor. The current web editor still loads PDFs into browser memory and cannot safely process 30 GB / 150,000-page documents. A disk-backed native PDF engine, virtualized page renderer, page-level editing pipeline, recovery journal, and large-file stress tests are still required before those limits can be advertised.
