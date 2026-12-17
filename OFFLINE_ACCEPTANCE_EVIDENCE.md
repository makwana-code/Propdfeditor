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

## Verified Windows candidates #403–#405

- [Build #403](https://github.com/makwana-code/Propdfeditor/actions/runs/49848589108), source 443fd0039a7185d79ab9447d626bfa51e0b82192: 34/34 successful steps. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49848589108/artifacts/17026960415), SHA-256 a3bd84df6599a0ed0cd7b80a8f6f2d337012ee93c3caf879c50fff04d28ed45f. Export PDF.js worker cleanup regression passed.
- [Build #404](https://github.com/makwana-code/Propdfeditor/actions/runs/49850992500), source b5f4ba56e0803ad434d62f7c0bc8dc2ba121b790: 34/34 successful steps. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49850992500/artifacts/17025317830), SHA-256 1532675476f93626b385556dc87fbafe07d09c03c1345bf886c434a4c97141d4. Actual English scanned text replacement, removal of obsolete searchable text, visible output change and original preservation passed.
- [Build #405](https://github.com/makwana-code/Propdfeditor/actions/runs/49851518337), source d1c6896ef06e0d42c2e95ed217ddfe2f8a6d1683, job 153623937458: 34/34 successful steps. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49851518337/artifacts/17028210969), 402024552 bytes, SHA-256 4199e257953560e7ee234ea87239d67ef040e8dcbe7d918d68190c450e7ecfdc, expires 2026-12-30T17:16:26Z.
- #405 job logs confirm the visible Unicode OCR ActualText source regression passed (test 16), actual English replacement passed, and actual Hindi/Gujarati searchable-only exports preserved source scan pixels. Actual visible Hindi/Gujarati text editing remains a separate acceptance gate (#406).
- #406 actual multilingual edited-text regression, #407 repeated small-fixture export job-peak measurement, #408 synthetic OCR character/word error metrics, and [repeated large-file acceptance](https://github.com/makwana-code/Propdfeditor/actions/runs/49855111876) have no confirmed final results at this snapshot. Large-file acceptance depends on the exact #407 package; its scope is bounded additive text, not full application RAM or GUI acceptance.
- #405 is the newest verified Windows candidate at this snapshot. These four consecutive successful package builds (#402–#405) do not retroactively change the historical failed run statuses.

## Verified Windows candidate #410 — 17 December 2026

- [Build #410](https://github.com/makwana-code/Propdfeditor/actions/runs/49969208428), source 4bcddf6d5527336cd62c6f56a21bd014da1d827f, job 154023015146: 34 successful steps. [Verified ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49969208428/artifacts/17077392838), 402025639 bytes, SHA-256 5bcaa26c0bbd624147ffc5460dde895c3b3e47078ace30cd1349904e79e39a99, expires 2026-12-31T03:46:04Z.
- Actual English, Hindi and Gujarati scanned text replacement, logical Unicode export, obsolete recognized-word exclusion and original preservation passed. Synthetic recognition metrics: CER/WER zero for each of the three tested languages (8/43/51 reference characters; 2/8/8 reference words respectively). These are limited clean fixtures, not broad OCR certification.
- Repeated small-fixture bounded QPDF export measured peak job commit of 4947968, 4943872 and 4947968 bytes (12 GiB limit). These are not 30 GiB or whole-app RAM measurements.
- #406–#408 failed on the post-export native-text WinAnsi encoding path; #409 failed on a stale assertion. The corrected #410 passed the complete Windows workflow. Historical failed runs remain failed. The reopened native-text Unicode path still requires separate targeted acceptance; #410 exercises fresh image-only OCR editing.
- [Installer acceptance #6](https://github.com/makwana-code/Propdfeditor/actions/runs/49857888503) passed 11 steps on exact #405 including clean install, reinstall, uninstall and portable startup. [Evidence artifact](https://github.com/makwana-code/Propdfeditor/actions/runs/49857888503/artifacts/17027853196). [Exact #410 installer acceptance #7](https://github.com/makwana-code/Propdfeditor/actions/runs/49970708184) subsequently passed 11/11 steps; job 154027995749 records freshInstall, rendererStartup, nativeSmoke, reinstall, relaunch, uninstall, portableLaunch, patchedRuntimeVerified and qpdfVerified all true. [Evidence artifact](https://github.com/makwana-code/Propdfeditor/actions/runs/49970708184/artifacts/17078861499), SHA-256 a7d80d6f2733c607afb242171f699d406fea6902c90793f88410ea12ddf2130b. Hosted Windows runner only, not physical Windows certification.
- [Repeated 30 GiB acceptance #4](https://github.com/makwana-code/Propdfeditor/actions/runs/49969239469) passed candidate retrieval and installation and is running the 1/30 GiB workload. No final memory acceptance claim yet.

- [Build #411](https://github.com/makwana-code/Propdfeditor/actions/runs/49970912761), source 24b3f235ed40a074afe7f6887111c92b0d45457f, adds a separate reopened searchable PDF native Unicode edit/export regression, reporting residual original words rather than claiming visual masking is permanent removal. Runtime result pending at this snapshot. The #410 candidate is still the newest verified downloadable package.

## Verified Windows candidate #413 — 17 December 2026

- [Build #413](https://github.com/makwana-code/Propdfeditor/actions/runs/49972050344), source f60b0f368f896b3735fb32b426663517d96726da, job 154032453647: 34 successful steps. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49972050344/artifacts/17080100041), 402022416 bytes, SHA-256 fbae8698aa7cb5c76b486aa25544a9127620827e1a182cbe3ac062daf7107cc5, expires 2026-12-31T04:06:56Z.
- #411 and #412 failed because PDF.js did not recover the correct Gujarati text from the invisible OCR layer, despite correct PDFium extraction. #413 uses a dedicated logical ToUnicode mapping for invisible non-ASCII OCR words. Actual reopened Hindi and Gujarati native Unicode visual replacement/export passed; fresh scanned text replacement and original preservation passed in both languages. The visible fallback leaves old searchable words (four before and four after for each tested language), and explicitly warns users; it is not permanent removal or redaction.
- Unique native replacement preserves pre-existing identical replacement text; no-op and source-preservation checks passed in the native smoke suite. Small-fixture repeated peak QPDF job commit: 4931584, 4935680, 4931584 bytes. Synthetic OCR recognition CER/WER remained zero on the same limited fixtures.
- #413 is the newest verified Windows candidate; [exact #413 installer/portable acceptance #8](https://github.com/makwana-code/Propdfeditor/actions/runs/49978567281) subsequently passed all 11 steps, with freshInstall, rendererStartup, nativeSmoke, reinstall, relaunch, uninstall, portableLaunch, patchedRuntimeVerified and qpdfVerified all true (job 154053865449). [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49978567281/artifacts/17081397211), SHA-256 811cfc127e74ec4c7bd73b2fed0e28f774de5c1507eb0b60463330bbb16e6212. Hosted Windows only. Repeated 1/30 GiB service acceptance #4 on #410 is still running at this snapshot; no final result or #413 large-file claim.

## New acceptance gates after #413

- [#414](https://github.com/makwana-code/Propdfeditor/actions/runs/49978927561) adds bounded 100 MiB native byte IPC for one unique supported English text object in Full Editor. Editing regression and packaging passed; packaged smoke test is active at this snapshot. Do not claim a final package until workflow success.
- [#415](https://github.com/makwana-code/Propdfeditor/actions/runs/49979136527) adds end-to-end Full Editor selection, edit, export, independent old-text absence and unchanged second-page pixels verification. Pending.
- [#416](https://github.com/makwana-code/Propdfeditor/actions/runs/49979419055) adds owned PDF.js loading-task cleanup for navigation, thumbnails and continuous rendering. Pending runtime acceptance.
- [#417](https://github.com/makwana-code/Propdfeditor/actions/runs/49979732312) adds Indic search combining-mark preservation and search/bookmark worker cleanup. Pending runtime acceptance.
- Native memory acceptance #4 is still executing on #410. No peak job commit values for the large workloads have been verified yet.

## Verified build #414 and repeated large-file acceptance — 17 December 2026

- [Build #414](https://github.com/makwana-code/Propdfeditor/actions/runs/49978927561), source 94726dcb32d9c2abe76702c05ac1ced6bd428767, job 154055042558: all 34 steps successful. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49978927561/artifacts/17082641223), 402029371 bytes, SHA-256 0daef01f6b96f029235fccad7373a2f17bde1f0c15d480bc6fc3251ca2532009, expires 2026-12-31T05:00:27Z. Native byte IPC unique English replacement, missing-object rejection, unchanged source and both reopened Indic visual replacement tests passed. Actual Full Editor selection/export gate remains #415. [Exact #414 installer acceptance #9](https://github.com/makwana-code/Propdfeditor/actions/runs/49980497060) passed all 11 steps (job 154060156342): freshInstall, rendererStartup, nativeSmoke, reinstall, relaunch, uninstall, portableLaunch, patchedRuntimeVerified and qpdfVerified all true. [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49980497060/artifacts/17082388887), SHA-256 af92f5236a2a60459c6f6bf65117e30424c234e1b7e9a5dd9a69163dcac4c32d. Hosted Windows only.
- [Memory acceptance #4](https://github.com/makwana-code/Propdfeditor/actions/runs/49969239469), job 154023119097: all 11 steps passed using exact Build #410 (4bcddf6d5527336cd62c6f56a21bd014da1d827f). [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49969239469/artifacts/17083090848), SHA-256 ac1ca9ecbcbd260fdd75282488499bf1043947eb72840c77bfd5afeece9415c8.
- 1 GiB fixture: 1132624187 bytes, 150000 pages; measured QPDF peak job committed bytes 596799488, 596811776, 596783104 across three exports. Elapsed milliseconds 44167, 47081, 46599 respectively.
- 30 GiB fixture: 32263196270 bytes, 150000 pages; two exports each peaked at 604196864 bytes, elapsed 686684 and 587713 ms. Enforced budget 12884901888 bytes; source hash, geometry, output page count and four unchanged sample pages verified. Both reports passed.
- These measurements cover bounded additive-text QPDF service job commit, not entire Electron application RAM, arbitrary edits, GUI workloads, or physical Windows hardware. No claim of repeated large-file acceptance on #414 or later; revalidate final release candidate.

## Verified Build #415 — 17 December 2026

- [Build #415](https://github.com/makwana-code/Propdfeditor/actions/runs/49979136527), source 80ba2185eabbea2ffddc5f2a42df4ec5957fa559, job 154059120291: all 34 steps passed. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49979136527/artifacts/17083360515), 402031825 bytes, SHA-256 352512aa2c022131fa6a7579e32985f013c251b4da6a28a6ccf943a1ec868d36, expires 2026-12-31T05:10:54Z.
- Actual Full Editor UI selected and replaced one unique supported English object. Independent native extraction confirmed PAGE NEW present and PAGE ONE absent; page count, second-page pixels and original source bytes preserved. The native byte bridge missing-object rejection also passed. This is genuine object replacement on the tested fixture, not general secure redaction certification.
- Reopened Hindi and Gujarati visual replacements also passed, with original searchable words retained (four before and four after); permanent multilingual original-text removal remains open.
- [Exact #415 installer acceptance #10](https://github.com/makwana-code/Propdfeditor/actions/runs/49981732064) passed all 11 steps (job 154064155775): freshInstall, rendererStartup, nativeSmoke, reinstall, relaunch, uninstall, portableLaunch, patchedRuntimeVerified and qpdfVerified all true. [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49981732064/artifacts/17082368756), SHA-256 e0279463af23403c82466289d7e851eb82afabb7db7d40cc45050f30af45bf0c. Hosted Windows only. #416 and #417 subsequently passed all build steps (see below). Repeated 30 GiB service memory acceptance remains specific to #410.

## Verified builds #416–#418 — 17 December 2026

- [Build #416](https://github.com/makwana-code/Propdfeditor/actions/runs/49979419055) and [#417](https://github.com/makwana-code/Propdfeditor/actions/runs/49979732312) passed all 34 steps each. #417 logs show worker lifecycle source regression and Indic combining-mark normalization tests passed, alongside actual English native replacement and Hindi/Gujarati OCR editing. This does not measure full renderer RAM.
- [Build #418](https://github.com/makwana-code/Propdfeditor/actions/runs/49982518600), source 72f8ca9b500edb1b578d76eef24913adc4f95a1c, job 154072569991: 34 steps passed. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49982518600/artifacts/17084552444), 402031571 bytes, SHA-256 d979f02435a4c32e60e6cb1069bdc0007880bf161b34a58b555b988026110009, expires 2026-12-31T05:41:20Z.
- Actual Hindi and Gujarati searchable-only exports without user-selected fonts passed independent native extraction and exact rendered scan pixel preservation. Visible Unicode edits with local fonts also passed. Reopened Indic native visual edits retain the original searchable words (4 before and 4 after); no permanent multilingual removal claim.
- #419 adds actual reopened Indic search and highlights, #420 preserves independently detected OCR lines. Both subsequently passed all 34 build steps; see verified results below. [Exact #418 installer acceptance #11](https://github.com/makwana-code/Propdfeditor/actions/runs/49986200489) passed all 11 steps (job 154078749927), with fresh install, startup, native smoke, reinstall, relaunch, uninstall, portable launch, patched runtime and QPDF verification all true. [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49986200489/artifacts/17085635537), SHA-256 f7bdd1ec50780bc808a829da4bafcbc6be900627a6dbb21c86ffbdf0ebe83c4f. Hosted Windows only.

## Verified builds #419–#420 and selected-range gates — 17 December 2026

- [#419](https://github.com/makwana-code/Propdfeditor/actions/runs/49985017795), job 154077266405, passed 34/34 steps. Actual reopened Hindi and Gujarati searchable PDF UI search, positioned highlight, absent-text rejection and old highlight cleanup passed.
- [#420](https://github.com/makwana-code/Propdfeditor/actions/runs/49985393189), job 154081925814, passed 34/34 steps. Independent same-row OCR column grouping and legacy geometry regression passed; actual multilingual search and visible OCR edits also passed. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49985393189/artifacts/17085907668), 402030330 bytes, SHA-256 dfd68fc5e8552f760f518ec8704f3300d70c2b091f757a6d9c592baa4d57aa8b, expires 2026-12-31T06:01:29Z. Separate installation acceptance is not yet verified for this package.
- [#421](https://github.com/makwana-code/Propdfeditor/actions/runs/49986819759) adds selected Full Editor OCR page ranges and page resource cleanup. At this snapshot, 27 steps passed and packaging active; full selected-range UI verification is distinct.
- [#422](https://github.com/makwana-code/Propdfeditor/actions/runs/49988982262) adds actual independent selected-page batch OCR, invalid range and source pixel preservation test plus Office conversion worker cleanup. Queued. Avoid duplicate builds while existing acceptance gates are active.

## Verified #421 and #422 acceptance gate — 17 December 2026

- [#421](https://github.com/makwana-code/Propdfeditor/actions/runs/49986819759), job 154086110105, passed all 34 steps, including selected-range OCR validation and preservation of prior OCR outside the batch source regression. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49986819759/artifacts/17085324415), 402030104 bytes, SHA-256 b989df63a9a0be44350a8d9d5ac2142330cb9f28b5fc28d116a269882fa15ef7.
- #422 (source 03a6413bce4dab21b517ee9e64d7b3c49706ea2e, run 49988982262) has passed 27 steps including Electron regression and is packaging at this snapshot. Actual selected-range test detailed logs await completion.
- Revalidate the repeated bounded 1 GiB and 30 GiB additive-text export service on exact #422 using the existing memory acceptance workflow; wait for successful candidate packaging and reject failed candidate or mismatched source. Do not infer a pass from #410. Whole GUI memory and physical Windows acceptance remain separate.

## Verified Build #422 and installer workflow correction — 17 December 2026

- [#422](https://github.com/makwana-code/Propdfeditor/actions/runs/49988982262), job 154091162025, all 34 steps passed. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49988982262/artifacts/17087382149), 402029612 bytes, SHA-256 0749fb69c8d6ed2482d3c26a3d96505864405dc341488b613d2e70bc68aedb0b, expires 2026-12-31T06:21:36Z. Actual selected OCR batches retained both pages, rejected invalid ranges and preserved source pixels; Office conversion loading-task cleanup regression passed.
- Installer #12 failed before any job due to generated duplicate YAML; corrected commit 50c6dfc02a43a41c0c0bfc3bbb89b2b5b6390a4f restored valid YAML and preserved package readiness validation.
- [Installer #13](https://github.com/makwana-code/Propdfeditor/actions/runs/49990964994), job 154094258224, all 12 steps passed on exact #422. Fresh installation, renderer startup, native smoke, reinstall, relaunch, uninstall, portable launch, patched runtime and QPDF verification all true. [Evidence ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49990964994/artifacts/17087730716), SHA-256 ebc592e2f516dde45dc50c54ee5aff0d92211e6dbc52e62131aa72bad889a75b. Hosted Windows only.
- [Memory acceptance #5](https://github.com/makwana-code/Propdfeditor/actions/runs/49990553829) remains in progress on exact #422; do not change the candidate or infer completion.
- The next development revision addresses mixed native/OCR search result snippet selection and per-page resource cleanup. This does not change the already packaged #422 or its pinned acceptance workflow.

## Verified #423 and pending native removal gates — 17 December 2026

- [Build #423](https://github.com/makwana-code/Propdfeditor/actions/runs/49991851987), source 4e718dcff0a429def3be39ea3241ec63f7d4fb1e, job 154097150546: all 34 steps passed. Mixed native/OCR search matching-layer and per-page cleanup regression (test 24) passed, along with actual selected-page OCR batches. [ZIP](https://github.com/makwana-code/Propdfeditor/actions/runs/49991851987/artifacts/17087827377), 402026492 bytes, SHA-256 85855277a34ff354211fbc8ee56bf8418f5f24e01f846b0eb3e1880fc64d96cc, expires 2026-12-31T06:35:09Z. Separate clean installer acceptance remains verified on #422, not #423.
- [#424](https://github.com/makwana-code/Propdfeditor/actions/runs/49992179939), source 204cb41d12db6635f63b8de17676ea2be097f75a, job 154101857220: native compilation, native smoke, independent parser and dense 1 GiB incremental-save profiling steps passed; remaining Electron and package steps are not yet complete. Adds exact unique top-level text-object removal and rejection of missing/duplicate matches. Not a general redaction guarantee and not yet connected to Full Editor.
- [#425](https://github.com/makwana-code/Propdfeditor/actions/runs/49992767982), source 802a3c8259146f88b99923b693abd976b085f483: queued Windows native Hindi/Gujarati logical OCR removal fixtures. No Windows multilingual removal pass claim until execution logs are available.
- Latest [memory acceptance #5](https://github.com/makwana-code/Propdfeditor/actions/runs/49990553829) is still running on exact #422. Avoid further duplicate candidate builds or repinning the benchmark while the current tests are active.

## Still open

- Broader OCR reconstruction and permanent multilingual/unsupported native original-text removal in Full Editor. Unique supported English replacement passed in #415; multilingual visual fallback is not permanent removal.
- Full GUI interaction and dense large-file operation matrix, including beta overlay editing, cancellation, concurrent edits, repeated cycles, and measured peak memory on the final candidate. The 30 GiB bounded service success is for additive text only.
- Broad OCR fidelity benchmarking, complex backgrounds, fonts, tables and actual editable reconstruction.
- Complete online/offline interaction parity; source similarity alone does not establish runtime parity.
- Final production release packaging and clean physical Windows 10/11 installer, portable, offline operation, upgrade/uninstall, and declared 16 GB hardware acceptance.

Do not mark remaining release gates passed without corresponding test evidence. This evidence-only file does not change application source or enable any additional editing path.
