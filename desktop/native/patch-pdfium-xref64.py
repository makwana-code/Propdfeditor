#!/usr/bin/env python3
"""Narrow, fail-closed source patch for PDFium normal xref-stream offsets.

Keep 32-bit object numbers and generations unchanged. Decode normal-object
byte offsets separately with overflow checks against the signed file size type.
No PDF file is rewritten or normalized by this patch.
"""
import argparse
import pathlib
import re

OLD = "const uint32_t offset = GetSecondXRefStreamEntry(entry_span, field_widths);"
NEW = """// ProPDF: normal object offsets are file positions, not object numbers.
    // An 8-byte xref entry may exceed UINT32_MAX.
    uint64_t offset = 0;
    const auto offset_bytes =
        entry_span.subspan(field_widths[0], field_widths[1]);
    for (uint8_t byte : offset_bytes) {
      if (offset > (std::numeric_limits<uint64_t>::max() - byte) / 256u) {
        return;
      }
      offset = offset * 256u + byte;
    }"""

def patch_source(source: str) -> str:
    if source.count(OLD) != 1:
        raise ValueError("Expected exactly one vulnerable normal-entry offset declaration; inspect the pinned parser version.")
    pos = source.index(OLD)
    block = source[max(0, pos - 240):pos + 800]
    if "ObjectType::kNormal" not in block or "IsValueInRangeForNumericType<FX_FILESIZE>(offset)" not in block:
        raise ValueError("Normal-object context or signed file-size validation changed; refusing automatic patch.")
    result = source.replace(OLD, NEW, 1)
    if "#include <limits>" not in result:
        match = re.search(r"^#include <[^>\n]+>$", result, flags=re.M)
        if not match:
            raise ValueError("No standard include anchor found")
        result = result[:match.start()] + "#include <limits>\n" + result[match.start():]
    return result

def self_test() -> None:
    source = "#include <cstdint>\nvoid f(){\n  if (type == ObjectType::kNormal) {\n    " + OLD + "\n    if (pdfium::IsValueInRangeForNumericType<FX_FILESIZE>(offset)) {}\n  }\n}\n"
    result = patch_source(source)
    assert "#include <limits>" in result
    assert "uint64_t offset = 0" in result and OLD not in result
    for invalid in ("", source + source, source.replace("ObjectType::kNormal", "ObjectType::kCompressed")):
        try:
            patch_source(invalid)
        except ValueError:
            pass
        else:
            raise AssertionError("Unexpected source accepted")
    print("Patch anchor and fail-closed checks passed.")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source_dir", nargs="?")
    args = parser.parse_args()
    self_test()
    if args.source_dir:
        path = pathlib.Path(args.source_dir) / "core/fpdfapi/parser/cpdf_parser.cpp"
        original = path.read_text(encoding="utf-8")
        modified = patch_source(original)
        path.write_text(modified, encoding="utf-8")
        print("Applied checked 64-bit normal xref-stream offset patch:", path)
