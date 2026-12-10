# Native PDF Engine Decision Record

## Decision status

Proposed implementation baseline for the Windows offline edition. This is an engineering decision, not a claim that the engine has already been integrated or stress-tested.

## Selected component responsibilities

### PDFium: page engine

Use PDFium as the primary native engine for opening local PDF paths, page count/metadata, page rendering, text extraction, form handling, supported annotations/editing operations, and save callbacks.

Reasons:
- Native C API supports loading a document from a file path or custom file-access callbacks.
- Public APIs include page, text, edit, save, and page-manipulation headers.
- BSD-style licensing is more compatible with a distributable desktop product than a strong-copyleft default, subject to shipping all third-party notices and reviewing the exact binary build configuration.

Official references:
- https://pdfium.googlesource.com/pdfium
- https://github.com/chromium/pdfium/blob/main/docs/getting-started.md
- https://github.com/chromium/pdfium/blob/main/LICENSE

### qpdf: structural PDF operations

Use qpdf as a separate structural-processing component for operations it supports, such as validation/inspection, linearization, encryption handling, and content-preserving transformations including merge/split workflows where validated.

Do not use qpdf as the page renderer or text extraction engine. The qpdf project explicitly says it does not render PDFs, extract text, or provide high-level page-content interfaces.

License: Apache-2.0. Bundle its required third-party notices and dependencies.

Official references:
- https://github.com/qpdf/qpdf
- https://github.com/qpdf/qpdf/blob/main/LICENSE.txt

## Required native service boundary

The renderer must not receive full document bytes. The native service owns document handles and exposes bounded operations:
- open local path and return opaque document ID + metadata
- get page count and per-page dimensions/rotation
- render a requested page at a requested scale/clip rectangle
- extract text for one page or bounded page range
- apply a typed operation to a page (annotation, supported text/image object edits, rotation, page reorder/delete)
- save to a new temporary output path, verify, then atomically publish
- cancel, report progress, close document, recover journal

All requests must validate document ID, page bounds, dimensions, memory budget, output path and cancellation state. No IPC method may accept or return a whole 30 GB document buffer.

## Important constraints

- PDFium API availability does not mean every existing ProPDF web-editor feature is implemented. Build a capability matrix and test each edit type independently.
- Existing browser-side pdf-lib export must not be called for large desktop documents.
- Some complex PDFs require substantial memory for individual pages/resources. A bounded streaming design reduces whole-file memory use but cannot guarantee every malformed or unusually complex PDF can be processed.
- Redaction must remove underlying content and be verified; a white overlay is not secure redaction.
- Do not advertise 30 GB / 150,000 pages until representative files pass the release acceptance suite on declared minimum hardware.
- Before distribution, pin exact native binary versions, archive source/build metadata, generate an SBOM, and include every applicable license/NOTICE file.

## Implementation phases

1. Build and pin the Windows x64 PDFium binary plus a small native host.
2. Prove open-by-path, page count, page rendering, text extraction and bounded memory using synthetic high-page-count files.
3. Implement qpdf structural operations behind the same native service interface.
4. Migrate the desktop viewer to virtualized page windows and native page rendering.
5. Port edit operations one capability at a time, with regression fixtures.
6. Implement operation journal, recovery, atomic output, cancellation and disk-space preflight.
7. Run Windows clean-machine packaging, offline, compatibility and large-file acceptance tests.
