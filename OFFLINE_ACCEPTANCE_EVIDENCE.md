# Offline Windows acceptance evidence — 2026-12-16

This is an evidence snapshot, not a general production release certificate. The verified source revision is aa75f90fac1ed8bfaa95e0793aff73e6ed02f784.

## Windows candidate #394

- [Successful workflow](https://github.com/makwana-code/Propdfeditor/actions/runs/49790364946), job 153408779373: 33 successful steps.
- [Candidate ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49790364946/artifacts/16996938207), 402002622 bytes, SHA-256 55b9059cf316d9a99774e680d210d91e52bd976ce0631b72841a25eb49b97f81, expires 2026-12-30T12:23:02Z.
- Source and packaged workflow validation completed; the artifact includes Windows installer and portable package.
- Actual image-only English, Hindi and Gujarati OCR recognition passed. Multi-page recognition, page-local search, positioned searchable English export and original pixel preservation passed. Full editor OCR editable-line/search indexing and original comparison UI tests passed. Unicode coverage and edited/deleted OCR geometry unit tests passed. Duplicate/concurrent close regression passed.
- #392 passed as well; #393's stale coverage assertion was corrected in #394. Prior failed revisions remain historical failed runs.

## Experimental 30 GiB overlay benchmark

- [Successful acceptance workflow](https://github.com/makwana-code/Propdfeditor/actions/runs/49783116883), revision 154d082e46a808939ca58636a1cb1b4629b3a3ce, job 153371197264. 11 successful steps. Exact #381 candidate used.
- [Measurement artifact](https://github.com/makwana-code/Propdfeditor/actions/runs/49783116883/artifacts/16993934815) expires 2027-03-16T11:12:17Z.
- Synthetic input 32263196270 bytes, 150000 pages; output 32266322777 bytes. Geometry independently verified, source hash unchanged, expected text and four unaffected-page samples verified.
- Peak working set 587034624 bytes; sampled peak private memory 602898432 bytes. Both below 12 GiB threshold. Temporary PDF bytes (source plus output) 64529519047.
- This measures experimental QPDF additive text only. It is not the native editor's default save route, an end-to-end 30 GiB GUI test, an all-operation acceptance result, or a measurement on the user's PC.

## Still open

- Production overlay integration with fail-closed geometry, external process memory budget, cancellation, disk-space and source identity checks, and packaged GUI regression before enablement.
- Multilingual searchable export and edited text Unicode round-trip on real PDFs; recognition alone does not prove this.
- Broad OCR fidelity benchmarking, complex backgrounds, fonts, tables and actual editable reconstruction.
- Full online/offline interaction parity, dense large-file operation matrix, repeated cycles and leak measurement.
- Clean physical Windows 10/11 installer, portable, offline operation, upgrade/uninstall, and declared 16 GB hardware acceptance.

Do not mark remaining release gates passed without corresponding test evidence. This evidence-only file does not change application source or enable the experimental path.
