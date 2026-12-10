# Offline Desktop and Very-Large-PDF Architecture

## Requested acceptance target

- Windows desktop application; core PDF workflows must work with the network disconnected.
- Open and edit local PDFs up to 30 GB and 150,000 pages.
- Save/export locally without uploading document bytes to a server.
- Keep the existing ProPDF Studio web app and production deployment unchanged.

These are target limits, not currently supported limits. The existing web editor is not a suitable processing engine for this target.

## Current blockers verified in the repository

- `frontend/src/App.tsx` stores the selected PDF as an `ArrayBuffer` and opens it with `PDFDocument.load`. That materializes the complete PDF in memory.
- `MAX_PDF_FILE_BYTES` is 1 GiB and `MAX_PDF_PAGES` is 5,000.
- The backend upload route reads the complete file with `fs.readFile`, then calls `PDFDocument.load`.
- The merge route reads each input completely and builds the merged output in memory.
- The existing application is a Vite/React web app plus an Express API; it is not yet an offline Windows desktop app.

Increasing the upload constants alone would be unsafe and would not make 30 GB / 150,000-page editing work.

## Required architecture

1. **Electron Windows shell**
   - Package a signed/unsigned Windows installer and portable build.
   - Bundle the frontend, PDF worker, fonts, and native engine dependencies.
   - Use a restrictive preload bridge; do not expose Node.js to renderer pages.
   - Local file open/save dialogs; no cloud/API dependency for local documents.

2. **Disk-backed native PDF engine**
   - Use a native PDF library/service that opens file paths and reads page/object data on demand.
   - Never pass the entire PDF through renderer IPC, JavaScript ArrayBuffers, or JSON.
   - Use page-index metadata and page-level operations; preserve source files and write edits to a working copy.
   - Use incremental saves when safe; otherwise write a new output file using bounded buffers and temporary files.
   - Provide cancellation, progress, crash recovery, disk-space checks, and clear error handling.
   - Keep document bytes local; do not send telemetry containing file names or content.

3. **Virtualized viewer**
   - Render only visible pages plus a small prefetch window.
   - Generate thumbnails progressively and cache them on disk.
   - Keep a lightweight page index rather than mounting 150,000 page components.
   - Release page render buffers when pages leave the active window.

4. **Editing model**
   - Store annotations/text edits as compact page-indexed operations, not as a full in-memory PDF rewrite.
   - Apply edits to the affected pages/objects at export time.
   - Keep merge, split, rotate, reorder, whiteout, text overlay, and OCR as separate capability tests; not every PDF operation is safe for incremental modification.
   - A white rectangle is not secure redaction. Secure redaction must remove underlying content.

5. **Preflight and capacity management**
   - Check file size, page count, encryption, malformed structures, available disk space, and output destination before processing.
   - Warn that a 30 GB input may require substantial extra free space for a working copy, indexes, thumbnails, and exported output.
   - Do not silently advertise the target limit until the stress-test suite passes.

## Performance and reliability acceptance tests

- Open a 30 GB PDF without reading it into one JavaScript buffer.
- Inspect first, middle, and last pages of a 150,000-page document.
- Scroll rapidly across distant page ranges while keeping memory bounded.
- Add, edit, move, and delete annotations on pages near the beginning, middle, and end.
- Save, close, reopen, and verify annotation positions and original content.
- Test cancellation, low disk space, corrupted pages, encrypted PDFs, and forced application restart.
- Measure peak RAM, disk I/O, time to first page, page navigation latency, and save time on the declared minimum hardware.

## Hardware note

The previously discussed Windows laptop has 16 GB RAM, RTX 3050 4 GB, and roughly 100–250 GB free SSD. A disk-backed design avoids requiring a 30 GB PDF to fit in RAM, but 16 GB RAM and available SSD capacity still need real stress testing. A 30 GB source plus temporary working data and a separate output can require much more than 30 GB free. The GPU does not solve PDF object parsing or disk I/O bottlenecks.

## Delivery boundary

This branch is for the separate offline desktop product. Do not merge it into the production web branch or change the Vercel production deployment as part of desktop work. Do not mark 30 GB / 150,000 pages as supported until the full acceptance suite succeeds.
