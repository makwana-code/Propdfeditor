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


## Current implementation notes (updated 2026-12-14)

Implemented in the current feature branch (implementation does not automatically mean release acceptance):
- Electron local-file open through PDFium's path-based file API; bounded page rendering and page-level text extraction limits.
- Two-page LRU raster cache with adjacent-page prefetch; this is partial virtualization, not a complete virtualized thumbnail grid.
- Current-page search and keyboard page navigation; whole-document indexing/search is not implemented.
- Save a Copy copies the active session PDF version to a new destination (including edits already adopted into that version); it does not replace the active session path. Edit exports use temporary output files, validation and protected source/version paths.
- Add-text export, visual whiteout, rasterized-page secure-redaction path, vector line/rectangle/ellipse/freehand drawing, page rotation, delete/reorder, merge and split have native command paths and smoke-test coverage. Existing text replacement/edit-in-place is not supported.
- Image placement supports four-corner resize geometry, opposite-corner anchoring, minimum size and page-bound clamping. Automated geometry tests pass. In workflow run 49215299569, the Electron integration test exercised preview drag placement, southeast resize state change, JPEG export, and rendered-pixel comparison against the source fixture. The resize interaction uses dispatched PointerEvents after a hit-target/viewport check; repeat with physical mouse input on a real Windows desktop remains a manual acceptance gate.
- Native undo/redo version stacks and a persistent session journal/recovery path exist. Session-journal unit tests cover valid recovery, changed originals and corrupt journals. A child-process test writes the journal, exits abruptly, then verifies recovery from a fresh process; this test passed in Windows workflow run 49130178488. A real Electron window/process crash-and-relaunch acceptance test remains outstanding.
- The native smoke test creates a 150,000-page synthetic PDF, checks page count, final-page text/render and process memory metrics. This is a native engine smoke test, not full desktop UI integration.
- The 30 GiB fixture is sparse and contains a large unreferenced stream. It checks path-based open and page rendering with memory metrics; it does not prove dense 30 GiB content processing or editing/export at that size.
- Redaction smoke checks include searchable-text removal, raw-byte phrase absence, a raster pixel sample, out-of-bounds rejection, preservation of a second page, and removal of sentinel strings from page annotation contents and document Info metadata. These checks are useful but are not a complete adversarial audit of links, forms, attachments, alternate encodings or all hidden object streams.
- The Windows workflow performs frontend type-checking, Electron renderer startup/React-mount test, session-journal tests, child-process recovery test, coordinate/image-resize geometry tests, JavaScript syntax checks, PDFium compilation, native smoke tests, Electron IPC editing/recovery integration tests and packaging when all preceding steps pass. Latest successful workflow run 49278472759 (#279), commit 5e65dcf30a2725f64365eb9e0f4598191e71da6b, completed on 2026-12-14 with all 21 steps passed. This run includes frontend checks, session recovery, native PDFium Windows x64 compilation and rendering, Electron PDF editing IPC/image insertion/page operations/recovery integration tests, Windows installer and portable package generation, and artifact upload. Artifact ID 16748012385 is 352,080,750 bytes, SHA-256 eaac86a6af993904964d9d35707291cd7567f335806992382321198d5e514612, and expires 2026-12-28. Download the artifact from the run's Actions page. Workflow concurrency queues builds and does not cancel an active run when a newer push arrives; cancelled superseded runs in older history are not the same as test failures.

Build evidence already recorded:
- Windows workflow run 49130178488 completed successfully: all 20 steps passed, including native compile, smoke tests, installer/portable package generation and artifact upload. Artifact ID 16682619926 was created on 2026-12-13 and expires 2026-12-27.
- Windows workflow run 49206752881 (commit 7f96da3) also completed successfully: all build, smoke-test, packaging and upload steps passed. Artifact ID 16714489094 (352,080,070 bytes; SHA-256 77139611372fea38917ee499bd8eae2cc6592c9ef9818bbc39f1b60a06f6b4a6) expires 2026-12-28. Run #265 is the latest successful build evidence; neither run certifies installation or all application workflows.
- Windows workflow run 49219576316 (#273), commit 6ff4d1ed61617ad787b7c5a6da9b78a283db24be, completed successfully on 2026-12-14: all 21 steps passed. In addition to packaging and upload, its Electron integration test opened a generated 150,000-page PDF in the desktop workspace, navigated to page 150,000 and verified the final-page render, while image insertion/export and recovery checks passed. Artifact ID 16720506662 (352,082,455 bytes; SHA-256 aa0280222809513cf3e32d69c665a74719875c0011a9bc6c6f2a8096a61b3758) expires 2026-12-28. This verifies final-page navigation/render on the synthetic fixture, not long-scroll latency or dense 30 GB performance.
- Windows workflow run 49220871521 (#275), commit b021ea0767b6f831abbe54568324179342da500a, completed successfully on 2026-12-14: all 21 steps passed, including the expanded redaction smoke test. Artifact ID 16721157123 (352,083,619 bytes; SHA-256 6524a49aad0c981b70f5a1f298e656fe13873ea84c09fdaac558d7138c099f3f) expires 2026-12-28. The updated fixture verifies that rasterized redaction output does not retain sentinel strings from a page annotation or document Info metadata.

Still not release-accepted until evidence is recorded:
- Electron integration UI test for image placement drag, resize, JPEG export and rendered output passed in run 49215299569. Run #273 additionally opened the 150,000-page fixture in the Electron workspace, navigated to page 150,000 and verified the final-page render. Physical mouse verification on a real Windows desktop and sustained 150,000-page scrolling/latency benchmarks remain outstanding.
- The Electron integration test in run 49215299569 passed its force-terminate/relaunch recovery scenario. Repeat crash/relaunch testing against the packaged installer and portable app remains outstanding.
- Dense representative 1 GB, 5 GB, 10 GB and 30 GB files, with elapsed time, peak private bytes/working set and temporary disk usage recorded. Sparse-file results must not be described as dense-content validation.
- Broader redaction adversarial fixtures covering annotations, links, forms, metadata, attachments, alternate text encodings and hidden content; independent output inspection is required.
- Clean Windows 10/11 install, launch, offline use, upgrade, repair and uninstall tests on machines without developer runtimes.
- Manual desktop interaction tests on a real Windows machine. These cannot be certified from source inspection or CI-only tests.

Do not mark the checklist items above PASS until the named test has actually run and its result is recorded. Do not make 30 GiB or 150,000-page product-readiness claims from the current smoke tests alone.


### Dense-content benchmark (implementation added; result pending)
The native benchmark generates real written, page-referenced uncompressed image streams plus unique searchable page IDs and a 64-bit cross-reference stream. It verifies page count, three nonsequential text/render samples, known image colors, elapsed time and process memory, then removes its own temporary files. The default Windows CI runs the 1 GiB case. For 5, 10 or 30 GiB, on a Windows host with the built native engine and sufficient available storage, run `node desktop/native/dense-pdf-benchmark.cjs 5` (or 10 or 30). Optionally set PROPDF_BENCHMARK_DIR to a scratch drive directory and PROPDF_NATIVE_EXE to the built engine path. This is still synthetic native open/read/render testing, not actual customer documents, full desktop performance, editing or export qualification. Record actual results before marking any size accepted.
