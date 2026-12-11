# ProPDF Studio Offline Desktop (engineering build)

This folder contains the Electron Windows shell and local-file access foundation. It is not yet the finished offline PDF editor.

## Build on a Windows build machine

From the repository root, install the frontend and desktop dependencies:

```powershell
cd frontend
npm install
cd ../desktop
npm install
npm run dist:win
```

The build script compiles the frontend, copies its assets into `desktop/renderer`, and packages NSIS installer and portable targets into `desktop/release`.

End users should not need Node.js or Python after a verified installer has been produced. The current CI workflow builds packages but does not yet prove the complete large-file editing requirements.

## Desktop bridge currently implemented

- System and hardware information.
- Native Open PDF dialog.
- File metadata without reading the full document.
- Bounded positional reads (up to 8 MiB per request), returned as base64 chunks.
- Explicit close of local document sessions.
- Context isolation, disabled renderer Node integration, and a restricted preload API.

The Electron bridge currently exposes bounded byte-range reads and native page metadata, page text extraction and single-page rendering. However, the active React `WebApp` still reads the entire selected file with `file.arrayBuffer()`, parses it with `pdf-lib`, and renders through PDF.js. The native bridge is not yet the active document pipeline. The React editor therefore still retains the 1 GiB / 5,000-page limits, and the 150,000-page native smoke fixture does not establish large-file support in the editor UI.

## Remaining release blockers

- Integrate a production native PDF engine that can open and process file paths with bounded memory.
- Migrate rendering to true page-range / page-at-a-time access and virtualize the page list.
- Replace full-document pdf-lib edit/export paths with a tested page/object operation pipeline.
- Implement local edit journal, autosave, recovery and verified atomic save/export.
- Add format, encryption, corruption, cancellation and low-disk handling.
- Integrate the native range-read/page-render bridge into the active React editor and virtualize thumbnails, search, continuous scrolling and page navigation.
- Implement bounded-memory page operations and transactional export; do not buffer an entire 30 GB document in the renderer.
- Add real 30 GB sparse/streamed-file tests and 150,000-page UI navigation/render tests (native smoke fixture alone is insufficient).
- Run cross-PC Windows 10/11 installer tests.
- Verify offline installation and operation on clean machines.

**Do not advertise 30 GB or 150,000-page support until these release blockers pass.**

## Secure redaction status

The current editor's **Whiteout** feature is a visual cover only. It draws a white rectangle and may also add a PDF square annotation; it does not prove that the covered source text, images, annotations, attachments, metadata, or other PDF objects have been removed. The UI must never describe this feature as secure redaction.

A secure-redaction implementation is a separate release blocker. It must fail closed for unsupported PDF structures and must not export a file as “redacted” unless all of the following are verified:

- The selected region is removed from page content streams, including text, vector paths, images, clipping paths, and overlapping objects.
- Page annotations, widgets, form values, optional-content layers, embedded files, document metadata, and relevant structure/alternate text are handled or explicitly rejected.
- The output is rewritten as a fresh PDF (not an incremental update), with unreachable objects and obsolete streams removed.
- A second independent parser/reopen pass confirms that the redacted text and image content cannot be extracted, searched, copied, or recovered from the output.
- Tests include overlapping glyphs, rotated/cropped pages, transparency, shared image resources, annotations, forms, attachments, encrypted PDFs, malformed PDFs, and multi-page selections.

Until these checks pass, only **visual whiteout** is available; it must not be used to conceal confidential or personal information.
 Production web deployment remains separate and unchanged.
