# Offline Desktop Acceptance Checklist

This checklist is the release gate. Mark an item PASS only when a recorded automated or manual test has actually passed on the packaged application.

## A. Build and installation
- [ ] Windows x64 installer builds from a clean checkout.
- [ ] Installer and portable package both launch on Windows 10 x64 and Windows 11 x64.
- [ ] Clean machine with no Node.js, Python, Java, or developer tools can install and launch.
- [ ] Install path containing spaces and non-ASCII characters works.
- [ ] Per-user install, upgrade, repair and uninstall work.
- [ ] Uninstall preserves user PDFs, exports and recovery data unless the user explicitly chooses deletion.
- [ ] App launches and completes core PDF tasks with network disabled.

## B. File access and document safety
- [ ] Open uses a local path and does not copy the complete file into renderer memory.
- [ ] Large files use bounded reads and bounded page rendering.
- [ ] Encrypted PDFs prompt for a password without logging it.
- [ ] Corrupt, truncated and unsupported PDFs fail with actionable messages.
- [ ] Source document is never overwritten during an edit operation.
- [ ] Save writes to a sibling temporary file, flushes, validates, then atomically replaces/publishes.
- [ ] Cancellation leaves the original file intact.
- [ ] Low-disk-space preflight and mid-operation failures are handled safely.

## C. Viewer
- [ ] Page count and page dimensions are read without rasterizing every page.
- [ ] Only visible pages plus a small configurable prefetch window are rendered.
- [ ] Page thumbnails are lazy-loaded and cached with a bounded LRU policy.
- [ ] Zoom, rotation, search and page navigation work on large documents.
- [ ] Memory use plateaus during long scrolling rather than growing with total page count.

## D. Editing and export
- [ ] Text and image editing capability matrix is documented by operation and PDF feature type.
- [ ] Add text, edit text, delete/whiteout, image insert, draw, rotate, reorder and delete pages each have regression fixtures.
- [ ] Redaction removes underlying content and is independently verified; visual whiteout is not treated as redaction.
- [ ] Merge and split preserve expected page order, metadata and supported annotations.
- [ ] Save/reopen round-trip preserves edits and layout within defined tolerances.
- [ ] Undo/redo and crash recovery are tested.

## E. Large-file release gates
- [ ] Generate synthetic PDFs with 5k, 25k, 75k and 150k pages.
- [ ] Generate or obtain representative files at 1 GB, 5 GB, 10 GB and 30 GB.
- [ ] Test mixed page sizes, image-heavy pages, fonts, vectors, forms, annotations and malformed objects.
- [ ] Record open time, first-page time, scroll latency, export time, peak private bytes, peak working set and temporary disk usage.
- [ ] Run repeated open/render/edit/save cycles without handle leaks or unbounded memory growth.
- [ ] Run on the declared minimum supported PC and a low-memory PC.
- [ ] No 30 GB / 150,000-page marketing claim until all applicable gates pass.

## F. Compatibility and diagnostics
- [ ] Test Intel/AMD x64 CPU systems with and without a discrete GPU.
- [ ] Test 100%, 125%, 150% and 200% display scaling.
- [ ] Test Unicode usernames, file names and directory names.
- [ ] Test paths on local SSD and supported removable drives.
- [ ] Diagnostics exclude PDF content, passwords and personal file paths by default.
- [ ] Crash recovery, logs and support bundle export work offline.

## Test report template

For each run record: app version, commit SHA, Windows edition/build, CPU, RAM, free disk, GPU, input file size/page count/features, operation sequence, elapsed times, peak memory, peak temp storage, result, and attached sanitized logs.


## Current implementation notes (2026-12-11)

Implemented on `feature/offline-30gb-150k-pages`:
- Electron local-file open and PDFium page-count lookup.
- Single-page raster rendering with an 8 MP raster limit.
- Two-page LRU raster cache with one adjacent-page prefetch (partial viewer virtualization; not a thumbnail grid).
- Page-level text extraction with a 500,000-character native page limit and 2 MB IPC output limit.
- Current-page text search (not whole-document indexing/search).
- Keyboard page navigation (arrow keys/PageUp/PageDown) and zoom (+/-).
- Save a Copy using a disk-backed copy to a sibling temporary file, disk-space preflight, source-change checks, size verification and rename publication.
- Native smoke fixture verifies page text extraction, add-text, edited PDF save/reopen, and rendering.
- Native text insertion supports printable ASCII text, a selected zero-based page, X/Y coordinates in PDF points, and font size 1–300 pt. Export is a separate file; the original is preserved.
- The add-text export path reopens the output, checks page count and confirms the inserted text is extractable before publishing the destination.

These are implementation notes, not acceptance PASS results. Windows CI compilation and smoke verification must pass on the latest commit, and the packaged application still needs manual Windows install/launch tests. Save a Copy duplicates the original PDF; it does not export edits.

Still not implemented or not validated:
- Editing/replacing existing PDF content (current text tool only adds new text); image insertion, whiteout/redaction, drawing and page operations.
- Autosave, undo/redo and crash recovery.
- Full visible-page virtualization and lazy thumbnail grid (only the two-page raster cache/prefetch is implemented).
- Whole-document search/indexing.
- Encryption/password UX and broad malformed-PDF handling.
- 30 GB / 150,000-page synthetic and representative stress tests.
- Windows 10/11 installer/portable runtime tests on clean machines.
