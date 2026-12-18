"""Read the generated dense fixture with the exact library from the installed candidate."""
import ctypes as c
from pathlib import Path
import sys
import time


def check(library, source, expected):
    lib = c.CDLL(str(Path(library).resolve(strict=True)))
    pointer = c.c_void_p
    integer = c.c_int

    def bind(symbol, restype, *types):
        fn = getattr(lib, symbol)
        fn.argtypes = list(types)
        fn.restype = restype
        return fn

    init = bind("FPDF_InitLibrary", None)
    destroy = bind("FPDF_DestroyLibrary", None)
    load = bind("FPDF_LoadDocument", pointer, c.c_char_p, c.c_char_p)
    close = bind("FPDF_CloseDocument", None, pointer)
    count = bind("FPDF_GetPageCount", integer, pointer)
    page_at = bind("FPDF_LoadPage", pointer, pointer, integer)
    release = bind("FPDF_ClosePage", None, pointer)
    create = bind("FPDFBitmap_Create", pointer, integer, integer, integer)
    clear = bind("FPDFBitmap_FillRect", None, pointer, integer, integer, integer, integer, c.c_uint)
    buffer = bind("FPDFBitmap_GetBuffer", pointer, pointer)
    stride = bind("FPDFBitmap_GetStride", integer, pointer)
    dispose = bind("FPDFBitmap_Destroy", None, pointer)
    paint = bind("FPDF_RenderPageBitmap", None, pointer, pointer, *([integer] * 6))
    start = time.monotonic()
    init()
    doc = bitmap = None
    try:
        doc = load(str(Path(source).resolve(strict=True)).encode("utf-8"), None)
        if not doc or count(doc) != expected:
            raise RuntimeError("Unexpected page count or failed to open the dense PDF")
        bitmap = create(60, 40, 0)
        if not bitmap or not buffer(bitmap) or stride(bitmap) < 240:
            raise RuntimeError("PDFium thumbnail allocation failed")
        # The left half of every page has a known color. The right half of
        # each image page is random. Read well away from text and edges.
        sample = buffer(bitmap) + 20 * stride(bitmap) + 12 * 4
        for index in range(expected):
            page = page_at(doc, index)
            if not page:
                raise RuntimeError(f"Page {index+1} did not load")
            try:
                clear(bitmap, 0, 0, 60, 40, 0xFFFFFFFF)
                paint(bitmap, page, 0, 0, 60, 40, 0, 1)
                actual = tuple(c.string_at(sample, 3)[::-1])
                target = (40 + index % 150, 60 + (index * 3) % 140, 80 + (index * 7) % 130)
                if any(abs(a - b) > 3 for a, b in zip(actual, target)):
                    raise RuntimeError(f"Page {index+1} expected RGB {target}, found {actual}")
            finally:
                release(page)
            if (index + 1) % 10000 == 0:
                print(f"Verified {index+1} / {expected} page thumbnails", flush=True)
        print(f"All {expected} installed PDFium renders passed at 60x40 with RGB checks in {time.monotonic()-start:.1f}s")
    finally:
        if bitmap:
            dispose(bitmap)
        if doc:
            close(doc)
        destroy()


if __name__ == '__main__':
    check(sys.argv[1], sys.argv[2], int(sys.argv[3]))
