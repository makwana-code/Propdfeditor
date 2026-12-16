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

## Bounded export service and Windows candidate #395

- [Successful Windows workflow #395](https://github.com/makwana-code/Propdfeditor/actions/runs/49838473451), revision dcdcdc0861379ef736b55fa00a6554b38a512e6f, job 153565267474: 33 successful steps.
- [Candidate ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49838473451/artifacts/17020365883), 402017206 bytes, SHA-256 ce5294da5139261f7d98798fb88acf7cf051095619512d8f515ed61ac75a7268, expires 2026-12-30T16:00:07Z.
- [Bounded export service acceptance](https://github.com/makwana-code/Propdfeditor/actions/runs/49840344427), workflow revision cd3a806bbe99ef043dc84404cf9c17650a94ac97, job 153571945213: 11 successful steps. Exact #395 installer verified and installed.
- [Acceptance evidence](https://github.com/makwana-code/Propdfeditor/actions/runs/49840344427/artifacts/17023236802), SHA-256 8d635712b564088720ec16cc81d395a2f7a006f3132a1c0c16c2a93aa7a37ff0, expires 2027-03-16T16:01:15Z.
- 1 GiB preflight (1132624187 bytes) and 30 GiB synthetic workload (32263196270 bytes) each contained 150000 pages. The bounded service preserved source hash and geometry and passed five sample-page checks, including four unchanged pages. 30 GiB output 32266322777 bytes; export service elapsed time 397917 ms; source plus output bytes 64529519047.
- The Windows child job enforced a 12884901888-byte memory budget. This workflow did not measure peak memory usage; the earlier experimental measurements above are not measurements of this bounded service.
- Native editor optional beta overlay IPC, original preservation and undo/redo passed in #399 and #400. #395 package predates that editor integration. This is not a 30 GiB GUI acceptance test.
- #400 logs establish actual Hindi Full Editor searchable export and original scan pixel preservation. Gujarati recognition passed, but exported text was incorrect; #401 added ActualText and failed in a dependency-resolution test before runtime. #402 passed the corrected dependency test, with multilingual export runtime verification still active at this snapshot.

## Verified multilingual OCR Windows candidate #402

- [Successful workflow #402](https://github.com/makwana-code/Propdfeditor/actions/runs/49848004445), source revision 1998096d0ba0858347974b189c5d4ee5d5b42dfb, job 153599187999: 34 successful steps.
- [Verified candidate ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49848004445/artifacts/17023434470), 402023011 bytes, SHA-256 05214925dddbe9ccb8d99f3036c03f0181d7488c6e657f25b0cdfe5b83c21936, expires 2026-12-30T16:47:57Z.
- Actual Hindi and Gujarati Full Editor Unicode searchable export and original scan pixel preservation both passed, as did native bounded overlay IPC add-text, source preservation and undo/redo. Windows package build, packaged smoke test, manifest validation and upload passed.
- #400 exposed Gujarati extraction corruption despite successful recognition; #401 failed before runtime due to an incorrect dependency resolution path. #402 passed both the corrected regression and independent extracted-text checks. Historical failed runs remain failed.
- #403 (443fd0039a7185d79ab9447d626bfa51e0b82192) passed its Electron editing/OCR regression, with packaging active at this snapshot. #404 adds a real scanned-text edit/export/reopen test; #405 extends logical Unicode mapping to visible edited OCR text. These later changes are not included in the #402 candidate.

## Still open

- Actual edited-text OCR round-trip including Hindi/Gujarati replacements and removal of obsolete searchable words; #402 already verifies searchable-only export and original scan pixel preservation on the tested Hindi/Gujarati fixtures.
- Full GUI interaction and dense large-file operation matrix, including beta overlay editing, cancellation, concurrent edits, repeated cycles, and measured peak memory on the final candidate. The 30 GiB bounded service success is for additive text only.
- Broad OCR fidelity benchmarking, complex backgrounds, fonts, tables and actual editable reconstruction.
- Complete online/offline interaction parity; source similarity alone does not establish runtime parity.
- Latest release packaging and clean physical Windows 10/11 installer, portable, offline operation, upgrade/uninstall, and declared 16 GB hardware acceptance.

Do not mark remaining release gates passed without corresponding test evidence. This evidence-only file does not change application source or enable any additional editing path.
