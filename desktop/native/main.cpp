#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <cstdio>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

using FPDF_DOCUMENT = void*;
using FPDF_PAGE = void*;
using FPDF_BITMAP = void*;
using FPDF_TEXTPAGE = void*;

struct PdfiumApi {
  HMODULE dll = nullptr;
  void (__cdecl *InitLibrary)() = nullptr;
  void (__cdecl *DestroyLibrary)() = nullptr;
  FPDF_DOCUMENT (__cdecl *LoadDocument)(const char*, const char*) = nullptr;
  int (__cdecl *GetPageCount)(FPDF_DOCUMENT) = nullptr;
  void (__cdecl *CloseDocument)(FPDF_DOCUMENT) = nullptr;
  FPDF_PAGE (__cdecl *LoadPage)(FPDF_DOCUMENT, int) = nullptr;
  void (__cdecl *ClosePage)(FPDF_PAGE) = nullptr;
  float (__cdecl *GetPageWidthF)(FPDF_PAGE) = nullptr;
  float (__cdecl *GetPageHeightF)(FPDF_PAGE) = nullptr;
  FPDF_BITMAP (__cdecl *BitmapCreate)(int, int, int) = nullptr;
  void (__cdecl *BitmapDestroy)(FPDF_BITMAP) = nullptr;
  void (__cdecl *BitmapFillRect)(FPDF_BITMAP, int, int, int, int, unsigned int) = nullptr;
  void (__cdecl *RenderPageBitmap)(FPDF_BITMAP, FPDF_PAGE, int, int, int, int, int, int) = nullptr;
  unsigned char* (__cdecl *BitmapGetBuffer)(FPDF_BITMAP) = nullptr;
  int (__cdecl *BitmapGetStride)(FPDF_BITMAP) = nullptr;
  FPDF_TEXTPAGE (__cdecl *TextLoadPage)(FPDF_PAGE) = nullptr;
  void (__cdecl *TextClosePage)(FPDF_TEXTPAGE) = nullptr;
  int (__cdecl *TextCountChars)(FPDF_TEXTPAGE) = nullptr;
  unsigned int (__cdecl *TextGetUnicode)(FPDF_TEXTPAGE, int) = nullptr;

  template <typename T> bool bind(T& target, const char* name) {
    target = reinterpret_cast<T>(GetProcAddress(dll, name));
    if (!target) std::cerr << "PDFIUM_SYMBOL_MISSING: " << name << std::endl;
    return target != nullptr;
  }

  bool load() {
    dll = LoadLibraryW(L"pdfium.dll");
    if (!dll) { std::cerr << "PDFIUM_DLL_LOAD_FAILED: " << GetLastError() << std::endl; return false; }
    return bind(InitLibrary, "FPDF_InitLibrary") &&
      bind(DestroyLibrary, "FPDF_DestroyLibrary") &&
      bind(LoadDocument, "FPDF_LoadDocument") &&
      bind(GetPageCount, "FPDF_GetPageCount") &&
      bind(CloseDocument, "FPDF_CloseDocument") &&
      bind(LoadPage, "FPDF_LoadPage") &&
      bind(ClosePage, "FPDF_ClosePage") &&
      bind(GetPageWidthF, "FPDF_GetPageWidthF") &&
      bind(GetPageHeightF, "FPDF_GetPageHeightF") &&
      bind(BitmapCreate, "FPDFBitmap_Create") &&
      bind(BitmapDestroy, "FPDFBitmap_Destroy") &&
      bind(BitmapFillRect, "FPDFBitmap_FillRect") &&
      bind(RenderPageBitmap, "FPDF_RenderPageBitmap") &&
      bind(BitmapGetBuffer, "FPDFBitmap_GetBuffer") &&
      bind(BitmapGetStride, "FPDFBitmap_GetStride") &&
      bind(TextLoadPage, "FPDFText_LoadPage") &&
      bind(TextClosePage, "FPDFText_ClosePage") &&
      bind(TextCountChars, "FPDFText_CountChars") &&
      bind(TextGetUnicode, "FPDFText_GetUnicode");
  }

  ~PdfiumApi() { if (dll) FreeLibrary(dll); }
};

static std::string toUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), nullptr, 0, nullptr, nullptr);
  std::string out(size, '\0');
  WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), out.data(), size, nullptr, nullptr);
  return out;
}
static void fail(const char* message) { std::cerr << message << std::endl; }

int wmain(int argc, wchar_t** argv) {
  if (argc < 3) { fail("Usage: propdf-native.exe info <file.pdf> | text <file.pdf> <zero-based-page> | render <file.pdf> <zero-based-page> <output.ppm>"); return 2; }
  const std::wstring command = argv[1];
  const std::string filePath = toUtf8(argv[2]);

  PdfiumApi pdf;
  if (!pdf.load()) return 11;
  pdf.InitLibrary();
  FPDF_DOCUMENT document = pdf.LoadDocument(filePath.c_str(), nullptr);
  if (!document) { fail("PDF_OPEN_FAILED"); pdf.DestroyLibrary(); return 3; }

  if (command == L"info") {
    std::cout << "{\"pageCount\":" << pdf.GetPageCount(document) << "}" << std::endl;
    pdf.CloseDocument(document); pdf.DestroyLibrary(); return 0;
  }

  if (command == L"text" && argc >= 4) {
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[3], &end, 10);
    if (!end || *end != L'\\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    FPDF_TEXTPAGE textPage = pdf.TextLoadPage(page);
    if (!textPage) { fail("TEXT_PAGE_LOAD_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 12; }
    const int count = pdf.TextCountChars(textPage);
    if (count < 0 || count > 500000) {
      fail("PAGE_TEXT_EXCEEDS_500K_CHAR_LIMIT"); pdf.TextClosePage(textPage); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 13;
    }
    std::wstring wide;
    wide.reserve((size_t)count);
    for (int i = 0; i < count; ++i) {
      const unsigned int codepoint = pdf.TextGetUnicode(textPage, i);
      if (codepoint == 0) continue;
      if (codepoint <= 0xFFFF) wide.push_back((wchar_t)codepoint);
      else if (codepoint <= 0x10FFFF) {
        const unsigned int value = codepoint - 0x10000;
        wide.push_back((wchar_t)(0xD800 + (value >> 10)));
        wide.push_back((wchar_t)(0xDC00 + (value & 0x3FF)));
      }
    }
    const std::string utf8 = toUtf8(wide);
    std::cout.write(utf8.data(), (std::streamsize)utf8.size());
    std::cout << std::endl;
    pdf.TextClosePage(textPage); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 0;
  }

  if (command == L"render" && argc >= 5) {
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[3], &end, 10);
    if (!end || *end != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    const int width = (int)(pdf.GetPageWidthF(page));
    const int height = (int)(pdf.GetPageHeightF(page));
    if (width < 1 || height < 1 || (uint64_t)width * (uint64_t)height > 8000000ULL) {
      fail("PAGE_DIMENSIONS_UNSUPPORTED_MAX_8MP"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 6;
    }
    // FPDFBitmap_BGRA = 4. Grayscale (1) is not a four-byte pixel format.
    FPDF_BITMAP bitmap = pdf.BitmapCreate(width, height, 4);
    if (!bitmap) { fail("BITMAP_ALLOCATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 7; }
    pdf.BitmapFillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF);
    pdf.RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 1 /* FPDF_ANNOT */);
    const unsigned char* pixels = pdf.BitmapGetBuffer(bitmap);
    const int stride = pdf.BitmapGetStride(bitmap);
    const std::string outputPath = toUtf8(argv[4]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) {
      fail("OUTPUT_CREATE_FAILED"); pdf.BitmapDestroy(bitmap); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8;
    }
    std::fprintf(output, "P6\n%d %d\n255\n", width, height);
    std::vector<unsigned char> row((size_t)width * 3);
    for (int y = 0; y < height; ++y) {
      const unsigned char* source = pixels + (size_t)y * stride;
      for (int x = 0; x < width; ++x) {
        row[(size_t)x * 3] = source[(size_t)x * 4 + 2];
        row[(size_t)x * 3 + 1] = source[(size_t)x * 4 + 1];
        row[(size_t)x * 3 + 2] = source[(size_t)x * 4];
      }
      if (std::fwrite(row.data(), 1, row.size(), output) != row.size()) {
        std::fclose(output); fail("OUTPUT_WRITE_FAILED"); pdf.BitmapDestroy(bitmap); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 9;
      }
    }
    std::fclose(output);
    std::cout << "{\"page\":" << pageIndex << ",\"width\":" << width << ",\"height\":" << height << ",\"format\":\"ppm\"}" << std::endl;
    pdf.BitmapDestroy(bitmap); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 0;
  }
  fail("UNKNOWN_COMMAND"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 10;
}
