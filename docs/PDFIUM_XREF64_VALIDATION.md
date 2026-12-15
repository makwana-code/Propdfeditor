# Experimental PDFium large-offset validation

The existing pinned NuGet DLL passed 1 GiB dense PDF and 150,000-page synthetic tests but failed all three independent 5/10/30 GiB benchmarks (run 49513564924, PAGE_LOAD_FAILED).

PDFium's public parser source reads normal xref-stream offsets as uint32_t. This can truncate positions above 4 GiB. See https://pdfium.googlesource.com/pdfium/+/refs/heads/main/core/fpdfapi/parser/cpdf_parser.cpp and https://groups.google.com/g/pdfium/c/u0KEZEub344. This is a likely cause, not a diagnosis established for the installed binary.

The new isolated source-build workflow checks its expected source pattern, applies a checked uint64_t decoder for normal file offsets only, records the actual source commit and diff, builds a DLL, runs the regular native smoke tests and all four dense benchmarks, and uploads a candidate runtime only if all tests pass. The normal production build stays on the existing NuGet dependency. The source branch and tool revision are recorded; the branch may move, so record the resolved source SHA before any release promotion.

Passing open/read/render benchmarks will not by itself prove large-file editing/export compatibility, independent security, or physical installer acceptance. If any source anchor or benchmark fails, inspect the real logs and do not substitute sparse fixtures or weaken acceptance criteria.
