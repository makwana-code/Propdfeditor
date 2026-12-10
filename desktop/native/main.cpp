#define NOMINMAX
#include <windows.h>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>
#include "fpdfview.h"

static std::string toUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), nullptr, 0, nullptr, nullptr);
  std::string out(size, '\0');
  WideCharToMultiByte(CP_UTF8, 0, value.c_str(), (int)value.size(), out.data(), size, nullptr, nullptr);
  return out;
}
static void fail(const char* message) { std::cerr << message << std::endl; }

int wmain(int argc, wchar_t** argv) {
  if (argc < 3) { fail("Usage: propdf-native.exe info <file.pdf> | render <file.pdf> <zero-based-page> <output.ppm>"); return 2; }
  const std::wstring command = argv[1];
  const std::string filePath = toUtf8(argv[2]);
  FPDF_InitLibrary();
  FPDF_DOCUMENT document = FPDF_LoadDocument(filePath.c_str(), nullptr);
  if (!document) { fail("PDF_OPEN_FAILED"); FPDF_DestroyLibrary(); return 3; }

  if (command == L"info") {
    std::cout << "{\"pageCount\":" << FPDF_GetPageCount(document) << "}" << std::endl;
    FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 0;
  }

  if (command == L"render" && argc >= 5) {
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[3], &end, 10);
    if (!end || *end != L'\0' || pageIndex < 0 || pageIndex >= FPDF_GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 4;
    }
    FPDF_PAGE page = FPDF_LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 5; }
    const double scale = 1.0;
    const int width = (int)(FPDF_GetPageWidthF(page) * scale);
    const int height = (int)(FPDF_GetPageHeightF(page) * scale);
    if (width < 1 || height < 1 || (uint64_t)width * (uint64_t)height > 40000000ULL) {
      fail("PAGE_DIMENSIONS_UNSUPPORTED"); FPDF_ClosePage(page); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 6;
    }
    FPDF_BITMAP bitmap = FPDFBitmap_Create(width, height, 1);
    if (!bitmap) { fail("BITMAP_ALLOCATION_FAILED"); FPDF_ClosePage(page); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 7; }
    FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF);
    FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, FPDF_ANNOT);
    const unsigned char* pixels = FPDFBitmap_GetBuffer(bitmap);
    const int stride = FPDFBitmap_GetStride(bitmap);
    const std::string outputPath = toUtf8(argv[4]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) {
      fail("OUTPUT_CREATE_FAILED"); FPDFBitmap_Destroy(bitmap); FPDF_ClosePage(page); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 8;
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
        std::fclose(output); fail("OUTPUT_WRITE_FAILED"); FPDFBitmap_Destroy(bitmap); FPDF_ClosePage(page); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 9;
      }
    }
    std::fclose(output);
    std::cout << "{\"page\":" << pageIndex << ",\"width\":" << width << ",\"height\":" << height << ",\"format\":\"ppm\"}" << std::endl;
    FPDFBitmap_Destroy(bitmap); FPDF_ClosePage(page); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 0;
  }
  fail("UNKNOWN_COMMAND"); FPDF_CloseDocument(document); FPDF_DestroyLibrary(); return 10;
}
