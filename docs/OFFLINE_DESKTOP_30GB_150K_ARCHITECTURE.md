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

## Cross-PC installation and compatibility requirements

The product requirement is that an ordinary user can download, install, and run the offline application without manually installing developer tools or libraries. The installer must be self-contained and must not require Node.js, Python, Java, a browser, a command-line tool, or an internet connection after installation for core local PDF work.

- First release target: supported 64-bit Windows 10 and Windows 11 PCs. Windows 7/8, 32-bit Windows, macOS, and Linux must not be advertised unless separately built and tested.
- Produce a standard Windows installer and, if practical, a portable package. Bundle the Electron runtime, native PDF engine, PDF.js assets/workers, fonts, and all runtime dependencies.
- Detect OS version, CPU architecture, RAM, free disk space, permissions, and required runtime components at startup. Show a clear compatibility report before opening a huge file.
- Use a documented minimum and recommended hardware profile. Do not promise 30 GB / 150,000-page performance on every computer; the workload depends on CPU, SSD speed, available RAM, file structure, page complexity, and free disk capacity.
- Never assume a discrete GPU exists. Provide a CPU rendering fallback; GPU acceleration must be optional and automatically disabled if unsupported or unstable.
- Avoid machine-specific hard-coded paths. Store settings, cache, logs, and temporary working data in appropriate per-user Windows locations. Handle usernames with spaces, non-English characters, restricted permissions, and paths on different drives.
- Installer must support clean install, upgrade, repair, and uninstall. Do not delete user PDFs or exported documents during uninstall. Handle missing/corrupt application files with repair guidance.
- Include all required native runtime redistributables or install them as part of a clearly disclosed prerequisite flow. Never ask users to download random DLL files.
- Keep all document processing local. Network access must not be required for opening, editing, saving, or exporting a local PDF. Updates and optional online features may use the network separately.
- Provide actionable errors for unsupported OS, insufficient RAM, low disk space, read-only folders, file locks, permission failures, unsupported encryption, damaged PDFs, and interrupted saves. Never silently discard edits.
- Use atomic save patterns: write to a temporary output, flush/verify it, then replace/rename the destination only after successful completion. Preserve the original file by default.
- Add crash recovery and autosave for the edit-operation journal. On restart, offer recovery and never overwrite the source automatically.
- Use privacy-safe diagnostics. Logs must not include PDF contents; file paths and names should be redacted by default. Diagnostics export must require user consent.

## Performance and reliability acceptance tests

- Open a 30 GB PDF without reading it into one JavaScript buffer.
- Inspect first, middle, and last pages of a 150,000-page document.
- Scroll rapidly across distant page ranges while keeping memory bounded.
- Add, edit, move, and delete annotations on pages near the beginning, middle, and end.
- Save, close, reopen, and verify annotation positions and original content.
- Test cancellation, low disk space, corrupted pages, encrypted PDFs, and forced application restart.
- Measure peak RAM, disk I/O, time to first page, page navigation latency, and save time on the declared minimum hardware.
- Run the installer and full workflow tests on clean Windows 10/11 virtual machines and physical PCs with different CPU vendors, RAM sizes, GPU/no-GPU configurations, Windows display scaling, locale settings, and non-ASCII usernames/paths.
- Test offline installation and offline use with network adapters disabled.
- Test upgrade, repair, uninstall, and recovery without deleting user documents.
- Run automated regression tests plus a release-candidate soak test on large, representative PDFs. Publish only the hardware profile and file types actually tested.

## Hardware note

A disk-backed design avoids requiring a 30 GB PDF to fit in RAM, but available SSD capacity, RAM, CPU, and storage performance still need real stress testing. A 30 GB source plus temporary working data and a separate output can require much more than 30 GB free. The GPU does not solve PDF object parsing or disk I/O bottlenecks. No single specification can guarantee equal performance on every PC.

## Delivery boundary

This branch is for the separate offline desktop product. Do not merge it into the production web branch or change the Vercel production deployment as part of desktop work. Do not mark 30 GB / 150,000 pages as supported until the full acceptance suite succeeds.
