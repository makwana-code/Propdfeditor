#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objidl.h>
#include <psapi.h>
#include <gdiplus.h>
#ifdef interface
#undef interface
#endif
#pragma comment(lib, "Gdiplus.lib")
#pragma comment(lib, "Ole32.lib")
#pragma comment(lib, "Psapi.lib")
#include <cstdio>
#include <algorithm>
#include <cwchar>
#include <cstring>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>
#include <cmath>
#include <cstdlib>

using FPDF_DOCUMENT = void*;
using FPDF_PAGE = void*;
using FPDF_BITMAP = void*;
using FPDF_TEXTPAGE = void*;
using FPDF_PAGEOBJECT = void*;

struct FPDF_FILEWRITE {
  int version;
  int (__cdecl *WriteBlock)(FPDF_FILEWRITE*, const void*, unsigned long);
};
struct FPDF_FILEACCESS {
  unsigned long m_FileLen;
  int (__cdecl *m_GetBlock)(void*, unsigned long, unsigned char*, unsigned long);
  void* m_Param;
};
struct ImageFileContext { FILE* file; };
struct MemoryImageContext { const unsigned char* data; unsigned long length; };
static int __cdecl readMemoryImageBlock(void* param, unsigned long position, unsigned char* buffer, unsigned long size) {
  auto* context = reinterpret_cast<MemoryImageContext*>(param);
  if (!context || !context->data || position > context->length || size > context->length - position) return 0;
  std::memcpy(buffer, context->data + position, size);
  return 1;
}

static int __cdecl readImageBlock(void* param, unsigned long position, unsigned char* buffer, unsigned long size) {
  auto* context = reinterpret_cast<ImageFileContext*>(param);
  if (!context || !context->file || std::fseek(context->file, static_cast<long>(position), SEEK_SET) != 0) return 0;
  return std::fread(buffer, 1, size, context->file) == size ? 1 : 0;
}

struct FileWriterContext {
  FPDF_FILEWRITE interface;
  FILE* file;
  bool failed;
};
static int __cdecl writePdfBlock(FPDF_FILEWRITE* writer, const void* data, unsigned long size) {
  auto* context = reinterpret_cast<FileWriterContext*>(writer);
  if (!context->file || std::fwrite(data, 1, size, context->file) != size) {
    context->failed = true;
    return 0;
  }
  return 1;
}

struct PdfiumApi {
  HMODULE dll = nullptr;
  void (__cdecl *InitLibrary)() = nullptr;
  void (__cdecl *DestroyLibrary)() = nullptr;
  FPDF_DOCUMENT (__cdecl *LoadDocument)(const char*, const char*) = nullptr;
  int (__cdecl *GetPageCount)(FPDF_DOCUMENT) = nullptr;
  void (__cdecl *CloseDocument)(FPDF_DOCUMENT) = nullptr;
  FPDF_DOCUMENT (__cdecl *CreateNewDocument)() = nullptr;
  int (__cdecl *ImportPages)(FPDF_DOCUMENT, FPDF_DOCUMENT, const char*, int) = nullptr;
  FPDF_PAGE (__cdecl *LoadPage)(FPDF_DOCUMENT, int) = nullptr;
  FPDF_PAGE (__cdecl *PageNew)(FPDF_DOCUMENT, int, double, double) = nullptr;
  void (__cdecl *ClosePage)(FPDF_PAGE) = nullptr;
  int (__cdecl *PageGetRotation)(FPDF_PAGE) = nullptr;
  void (__cdecl *PageSetRotation)(FPDF_PAGE, int) = nullptr;
  void (__cdecl *PageDelete)(FPDF_DOCUMENT, int) = nullptr;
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
  FPDF_PAGEOBJECT (__cdecl *PageObjNewTextObj)(FPDF_DOCUMENT, const char*, float) = nullptr;
  FPDF_PAGEOBJECT (__cdecl *PageObjNewImageObj)(FPDF_DOCUMENT) = nullptr;
  int (__cdecl *ImageLoadJpegInline)(FPDF_PAGE*, int, FPDF_PAGEOBJECT, FPDF_FILEACCESS*) = nullptr;
  int (__cdecl *ImageSetMatrix)(FPDF_PAGEOBJECT, double, double, double, double, double, double) = nullptr;
  int (__cdecl *TextSetText)(FPDF_PAGEOBJECT, const unsigned short*) = nullptr;
  int (__cdecl *PageObjSetFillColor)(FPDF_PAGEOBJECT, unsigned int, unsigned int, unsigned int, unsigned int) = nullptr;
  FPDF_PAGEOBJECT (__cdecl *PathNew)(float, float) = nullptr;
  int (__cdecl *PathLineTo)(FPDF_PAGEOBJECT, float, float) = nullptr;
  int (__cdecl *PathClose)(FPDF_PAGEOBJECT) = nullptr;
  int (__cdecl *PageObjSetStrokeColor)(FPDF_PAGEOBJECT, unsigned int, unsigned int, unsigned int, unsigned int) = nullptr;
  int (__cdecl *PageObjSetStrokeWidth)(FPDF_PAGEOBJECT, float) = nullptr;
  int (__cdecl *PathSetDrawMode)(FPDF_PAGEOBJECT, int, int) = nullptr;
  void (__cdecl *PageObjTransform)(FPDF_PAGEOBJECT, double, double, double, double, double, double) = nullptr;
  void (__cdecl *PageInsertObject)(FPDF_PAGE, FPDF_PAGEOBJECT) = nullptr;
  int (__cdecl *PageGenerateContent)(FPDF_PAGE) = nullptr;
  void (__cdecl *PageObjDestroy)(FPDF_PAGEOBJECT) = nullptr;
  int (__cdecl *SaveAsCopy)(FPDF_DOCUMENT, FPDF_FILEWRITE*, unsigned long) = nullptr;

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
      bind(CreateNewDocument, "FPDF_CreateNewDocument") &&
      bind(ImportPages, "FPDF_ImportPages") &&
      bind(LoadPage, "FPDF_LoadPage") &&
      bind(PageNew, "FPDFPage_New") &&
      bind(ClosePage, "FPDF_ClosePage") &&
      bind(PageGetRotation, "FPDFPage_GetRotation") &&
      bind(PageSetRotation, "FPDFPage_SetRotation") &&
      bind(PageDelete, "FPDFPage_Delete") &&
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
      bind(TextGetUnicode, "FPDFText_GetUnicode") &&
      bind(PageObjNewTextObj, "FPDFPageObj_NewTextObj") &&
      bind(PageObjNewImageObj, "FPDFPageObj_NewImageObj") &&
      bind(ImageLoadJpegInline, "FPDFImageObj_LoadJpegFileInline") &&
      bind(ImageSetMatrix, "FPDFImageObj_SetMatrix") &&
      bind(TextSetText, "FPDFText_SetText") &&
      bind(PageObjSetFillColor, "FPDFPageObj_SetFillColor") &&
      bind(PathNew, "FPDFPageObj_CreateNewPath") &&
      bind(PathLineTo, "FPDFPath_LineTo") &&
      bind(PathClose, "FPDFPath_Close") &&
      bind(PageObjSetStrokeColor, "FPDFPageObj_SetStrokeColor") &&
      bind(PageObjSetStrokeWidth, "FPDFPageObj_SetStrokeWidth") &&
      bind(PathSetDrawMode, "FPDFPath_SetDrawMode") &&
      bind(PageObjTransform, "FPDFPageObj_Transform") &&
      bind(PageInsertObject, "FPDFPage_InsertObject") &&
      bind(PageGenerateContent, "FPDFPage_GenerateContent") &&
      bind(PageObjDestroy, "FPDFPageObj_Destroy") &&
      bind(SaveAsCopy, "FPDF_SaveAsCopy");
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

// This is a safety gate, not a memory optimization. The caller can impose a
// Windows commit limit before PDFium loads any document. No kill-on-close flag:
// the kernel retains the assignment/limit until the process exits.
static bool configureNativeMemoryBudget() {
  wchar_t raw[32] = {};
  const DWORD length = GetEnvironmentVariableW(L"PROPDF_NATIVE_MEMORY_LIMIT_BYTES", raw, 32);
  if (length == 0 && GetLastError() == ERROR_ENVVAR_NOT_FOUND) return true;
  if (length == 0 || length >= 32) return false;
  for (DWORD i = 0; i < length; ++i) if (raw[i] < L'0' || raw[i] > L'9') return false;
  wchar_t* end = nullptr;
  const unsigned long long budget = _wcstoui64(raw, &end, 10);
  constexpr unsigned long long minBudget = 512ull * 1024ull * 1024ull;
  constexpr unsigned long long maxBudget = 12ull * 1024ull * 1024ull * 1024ull;
  if (!end || *end != L'\0' || budget < minBudget || budget > maxBudget) return false;
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (!job) return false;
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
  limits.ProcessMemoryLimit = static_cast<SIZE_T>(budget);
  const bool applied = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))
    && AssignProcessToJobObject(job, GetCurrentProcess());
  CloseHandle(job);
  return applied;
}

// Optional stage-level diagnostics. Keep stdout machine-readable and never
// emit file names, text, credentials or page content in the trace.
static void traceEditMemory(const char* stage) {
  wchar_t enabled[2] = {};
  if (GetEnvironmentVariableW(L"PROPDF_PROFILE_NATIVE_EDIT", enabled, 2) != 1 || enabled[0] != L'1') return;
  PROCESS_MEMORY_COUNTERS_EX counters{};
  counters.cb = sizeof(counters);
  if (GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&counters), sizeof(counters))) {
    std::cerr << "PROPDF_EDIT_PROFILE {\"stage\":\"" << stage
      << "\",\"workingSetBytes\":" << counters.WorkingSetSize
      << ",\"peakWorkingSetBytes\":" << counters.PeakWorkingSetSize
      << ",\"privateBytes\":" << counters.PrivateUsage
      << ",\"peakPagefileBytes\":" << counters.PeakPagefileUsage << "}" << std::endl;
  }
}

// Run only the bundled QPDF binary, with an aggregate Windows job budget.
// A suspended child cannot allocate outside its assigned job. Closing the
// job handle on parent timeout/termination also kills the child process.
static std::wstring quoteWindowsArgument(const std::wstring& value) {
  std::wstring out=L"\"";
  size_t slashes=0;
  for(wchar_t ch:value) {
    if(ch==L'\\'){++slashes;continue;}
    if(ch==L'"'){out.append(slashes*2+1,L'\\');out+=ch;}
    else {out.append(slashes,L'\\');out+=ch;}
    slashes=0;
  }
  out.append(slashes*2,L'\\');out+=L'"';return out;
}
static int runBoundedQpdf(int argc,wchar_t** argv) {
  wchar_t raw[32]={};
  DWORD len=GetEnvironmentVariableW(L"PROPDF_NATIVE_MEMORY_LIMIT_BYTES",raw,32);
  if(len==0||len>=32){fail("QPDF_MEMORY_BUDGET_REQUIRED");return 79;}
  for(DWORD i=0;i<len;++i)if(raw[i]<L'0'||raw[i]>L'9'){fail("QPDF_INVALID_MEMORY_BUDGET");return 79;}
  wchar_t* end=nullptr;auto budget=_wcstoui64(raw,&end,10);
  if(!end||*end||budget<512ull*1024*1024||budget>12ull*1024*1024*1024){fail("QPDF_INVALID_MEMORY_BUDGET");return 79;}
  std::vector<wchar_t> module(32768);
  DWORD n=GetModuleFileNameW(nullptr,module.data(),static_cast<DWORD>(module.size()));
  if(!n||n>=module.size()){fail("QPDF_BUNDLE_PATH_FAILED");return 80;}
  std::wstring exe(module.data(),n);
  const auto slash=exe.find_last_of(L"\\/");
  if(slash==std::wstring::npos){fail("QPDF_BUNDLE_PATH_FAILED");return 80;}
  exe=exe.substr(0,slash)+L"\\qpdf\\bin\\qpdf.exe";
  std::wstring command=quoteWindowsArgument(exe);
  for(int i=2;i<argc;++i){command+=L' ';command+=quoteWindowsArgument(argv[i]);}
  if(command.size()>=32767){fail("QPDF_ARGUMENT_LIMIT");return 80;}
  HANDLE job=CreateJobObjectW(nullptr,nullptr);
  if(!job){fail("QPDF_JOB_CREATION_FAILED");return 79;}
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_JOB_MEMORY|JOB_OBJECT_LIMIT_PROCESS_MEMORY|JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  limits.JobMemoryLimit=static_cast<SIZE_T>(budget);limits.ProcessMemoryLimit=static_cast<SIZE_T>(budget);
  if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof(limits))){
    CloseHandle(job);fail("QPDF_JOB_LIMIT_FAILED");return 79;
  }
  STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESTDHANDLES;
  si.hStdInput=GetStdHandle(STD_INPUT_HANDLE);si.hStdOutput=GetStdHandle(STD_OUTPUT_HANDLE);si.hStdError=GetStdHandle(STD_ERROR_HANDLE);
  PROCESS_INFORMATION pi{};
  if(!CreateProcessW(exe.c_str(),command.data(),nullptr,nullptr,TRUE,CREATE_SUSPENDED|CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi)){
    CloseHandle(job);fail("QPDF_START_FAILED");return 80;
  }
  if(!AssignProcessToJobObject(job,pi.hProcess)||ResumeThread(pi.hThread)==static_cast<DWORD>(-1)){
    TerminateProcess(pi.hProcess,79);WaitForSingleObject(pi.hProcess,INFINITE);
    CloseHandle(pi.hThread);CloseHandle(pi.hProcess);CloseHandle(job);fail("QPDF_JOB_ASSIGN_FAILED");return 79;
  }
  CloseHandle(pi.hThread);
  DWORD code=80;
  if(WaitForSingleObject(pi.hProcess,INFINITE)==WAIT_OBJECT_0)GetExitCodeProcess(pi.hProcess,&code);
  // Optional aggregate peak committed memory for the actual bounded QPDF job.
  // Keep diagnostic data separate from QPDF's machine-readable stdout.
  wchar_t profile[2]={};
  if(GetEnvironmentVariableW(L"PROPDF_PROFILE_NATIVE_EDIT",profile,2)==1&&profile[0]==L'1'){
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION measured{};
    if(QueryInformationJobObject(job,JobObjectExtendedLimitInformation,&measured,sizeof(measured),nullptr)){
      std::cerr<<"PROPDF_QPDF_PROFILE {\"peakJobMemoryBytes\":"<<measured.PeakJobMemoryUsed
        <<",\"budgetBytes\":"<<budget<<"}"<<std::endl;
    }
  }
  CloseHandle(pi.hProcess);CloseHandle(job);
  return static_cast<int>(code);
}

int wmain(int argc, wchar_t** argv) {
  if(argc>=3&&std::wstring(argv[1])==L"qpdf-local")return runBoundedQpdf(argc,argv);
  if (!configureNativeMemoryBudget()) { fail("NATIVE_MEMORY_BUDGET_SETUP_FAILED"); return 79; }
  if (argc < 3) { fail("Usage: propdf-native.exe info <file.pdf> | text <file.pdf> <zero-based-page> | render <file.pdf> <zero-based-page> <output.ppm> | rotate <input.pdf> <output.pdf> <zero-based-page> <quarter-turns-0-to-3> | rotation <file.pdf> <zero-based-page> | reorder-pages <input.pdf> <output.pdf> <comma-separated-1-based-order> | delete-page <input.pdf> <output.pdf> <zero-based-page> | add-text <input.pdf> <output.pdf> <zero-based-page> <x> <y> <font-size> <text>"); return 2; }
  const std::wstring command = argv[1];
  const std::string filePath = toUtf8(argv[2]);

  PdfiumApi pdf;
  if (!pdf.load()) return 11;
  pdf.InitLibrary();
  if (command == L"merge-pdfs" && argc >= 4) {
    FPDF_DOCUMENT merged = pdf.CreateNewDocument();
    if (!merged) { fail("CREATE_DOCUMENT_FAILED"); pdf.DestroyLibrary(); return 24; }
    int totalPages = 0;
    for (int inputIndex = 3; inputIndex < argc; ++inputIndex) {
      const std::string inputPath = toUtf8(argv[inputIndex]);
      FPDF_DOCUMENT source = pdf.LoadDocument(inputPath.c_str(), nullptr);
      if (!source) {
        pdf.CloseDocument(merged); pdf.DestroyLibrary(); fail("MERGE_SOURCE_OPEN_FAILED"); return 28;
      }
      const int sourcePages = pdf.GetPageCount(source);
      const bool imported = sourcePages > 0 && pdf.ImportPages(merged, source, nullptr, totalPages);
      pdf.CloseDocument(source);
      if (!imported) {
        pdf.CloseDocument(merged); pdf.DestroyLibrary(); fail("PDF_MERGE_FAILED"); return 29;
      }
      totalPages += sourcePages;
    }
    if (totalPages < 1 || pdf.GetPageCount(merged) != totalPages) {
      pdf.CloseDocument(merged); pdf.DestroyLibrary(); fail("PDF_MERGE_PAGE_COUNT_MISMATCH"); return 30;
    }
    FILE* output = nullptr;
    fopen_s(&output, filePath.c_str(), "wb");
    if (!output) { pdf.CloseDocument(merged); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(merged, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.CloseDocument(merged); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(filePath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"pageCount\":" << totalPages << "}" << std::endl;
    return 0;
  }

  FPDF_DOCUMENT document = pdf.LoadDocument(filePath.c_str(), nullptr);
  if (!document) { fail("PDF_OPEN_FAILED"); pdf.DestroyLibrary(); return 3; }

  if (command == L"insert-pdf" && argc == 6) {
    const std::string outputPath = toUtf8(argv[3]);
    const std::string insertPath = toUtf8(argv[4]);
    wchar_t* indexEnd = nullptr;
    const long index = wcstol(argv[5], &indexEnd, 10);
    const int baseCount = pdf.GetPageCount(document);
    if (!indexEnd || indexEnd == argv[5] || *indexEnd != L'\0' || index < 0 || index > baseCount || baseCount < 1 ||
        outputPath == filePath || outputPath == insertPath) {
      pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("INVALID_INSERT_POSITION_OR_OUTPUT"); return 32;
    }
    FPDF_DOCUMENT source = pdf.LoadDocument(insertPath.c_str(), nullptr);
    if (!source) { pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("INSERT_SOURCE_OPEN_FAILED"); return 33; }
    const int count = pdf.GetPageCount(source);
    if (count < 1 || baseCount > 150000 || count > 150000-baseCount ||
        !pdf.ImportPages(document, source, nullptr, static_cast<int>(index)) ||
        pdf.GetPageCount(document) != baseCount + count) {
      pdf.CloseDocument(source); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("PDF_INSERT_FAILED"); return 34;
    }
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.CloseDocument(source); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.CloseDocument(document); pdf.CloseDocument(source); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"pageCount\":" << baseCount + count << "}" << std::endl;
    return 0;
  }

  if ((command == L"reorder-pages" || command == L"reorder-pages-file") && argc == 5) {
    const int sourceCount = pdf.GetPageCount(document);
    if (sourceCount < 1 || sourceCount > 150000) {
      fail("INVALID_PAGE_COUNT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 22;
    }
    std::string orderText;
    if (command == L"reorder-pages-file") {
      // A 150,000-page permutation cannot fit in the Windows command line.
      FILE* orderFile = nullptr;
      if (_wfopen_s(&orderFile, argv[4], L"rb") != 0 || !orderFile) {
        fail("PAGE_ORDER_FILE_OPEN_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 22;
      }
      constexpr size_t maxOrderBytes = 150000u * 7u;
      char chunk[4096];
      size_t bytes = 0;
      bool valid = true;
      while ((bytes = std::fread(chunk, 1, sizeof(chunk), orderFile)) != 0) {
        if (orderText.size() + bytes > maxOrderBytes) { valid = false; break; }
        orderText.append(chunk, bytes);
      }
      if (std::ferror(orderFile)) valid = false;
      std::fclose(orderFile);
      if (!valid) { fail("INVALID_PAGE_ORDER_FILE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 22; }
    } else {
      orderText = toUtf8(argv[4]);
    }
    std::vector<int> order;
    std::vector<bool> seen((size_t)sourceCount, false);
    size_t cursor = 0;
    while (cursor < orderText.size()) {
      const size_t comma = orderText.find(',', cursor);
      const std::string token = orderText.substr(cursor, comma == std::string::npos ? std::string::npos : comma - cursor);
      if (token.empty() || token.find_first_not_of("0123456789") != std::string::npos || (comma != std::string::npos && comma + 1 == orderText.size())) { fail("INVALID_PAGE_ORDER"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 22; }
      char* end = nullptr;
      const long pageNumber = std::strtol(token.c_str(), &end, 10);
      if (!end || *end != '\0' || pageNumber < 1 || pageNumber > sourceCount || seen[(size_t)pageNumber - 1]) {
        fail("INVALID_PAGE_ORDER"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 22;
      }
      seen[(size_t)pageNumber - 1] = true;
      order.push_back((int)pageNumber);
      if (comma == std::string::npos) break;
      cursor = comma + 1;
    }
    if ((int)order.size() != sourceCount) {
      fail("PAGE_ORDER_MUST_INCLUDE_EVERY_PAGE_ONCE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 23;
    }
    FPDF_DOCUMENT reordered = pdf.CreateNewDocument();
    if (!reordered) { fail("CREATE_DOCUMENT_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 24; }
    bool imported = true;
    // Consecutive ascending runs can be imported together while preserving exact order.
    for (int index = 0; index < sourceCount;) {
      int endIndex = index;
      while (endIndex + 1 < sourceCount && order[(size_t)endIndex + 1] == order[(size_t)endIndex] + 1) ++endIndex;
      std::string pageRange = std::to_string(order[(size_t)index]);
      if (endIndex != index) pageRange += "-" + std::to_string(order[(size_t)endIndex]);
      if (!pdf.ImportPages(reordered, document, pageRange.c_str(), index)) { imported = false; break; }
      index = endIndex + 1;
    }
    if (!imported || pdf.GetPageCount(reordered) != sourceCount) {
      pdf.CloseDocument(reordered); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("PAGE_REORDER_FAILED"); return 25;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.CloseDocument(reordered); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(reordered, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.CloseDocument(reordered); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"pageCount\":" << sourceCount << "}" << std::endl;
    return 0;
  }

  if (command == L"split-pages" && argc >= 6) {
    const int sourceCount = pdf.GetPageCount(document);
    wchar_t* startEnd = nullptr;
    wchar_t* finishEnd = nullptr;
    const long firstPage = wcstol(argv[4], &startEnd, 10);
    const long lastPage = wcstol(argv[5], &finishEnd, 10);
    if (!startEnd || *startEnd != L'\0' || !finishEnd || *finishEnd != L'\0' ||
        firstPage < 1 || lastPage < firstPage || lastPage > sourceCount) {
      fail("INVALID_PAGE_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 26;
    }
    FPDF_DOCUMENT split = pdf.CreateNewDocument();
    if (!split) { fail("CREATE_DOCUMENT_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 24; }
    const std::string range = std::to_string(firstPage) + "-" + std::to_string(lastPage);
    if (!pdf.ImportPages(split, document, range.c_str(), 0) ||
        pdf.GetPageCount(split) != lastPage - firstPage + 1) {
      pdf.CloseDocument(split); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("PAGE_SPLIT_FAILED"); return 27;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.CloseDocument(split); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(split, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.CloseDocument(split); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"pageCount\":" << (lastPage - firstPage + 1) << "}" << std::endl;
    return 0;
  }

  if (command == L"delete-page" && argc >= 5) {
    wchar_t* pageEnd = nullptr;
    const long pageIndex = wcstol(argv[4], &pageEnd, 10);
    const int originalPageCount = pdf.GetPageCount(document);
    if (!pageEnd || *pageEnd != L'\0' || pageIndex < 0 || pageIndex >= originalPageCount) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    if (originalPageCount <= 1) {
      fail("CANNOT_DELETE_LAST_PAGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 20;
    }
    pdf.PageDelete(document, (int)pageIndex);
    const int remainingPageCount = pdf.GetPageCount(document);
    if (remainingPageCount != originalPageCount - 1) {
      fail("PAGE_DELETE_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 21;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"pageCount\":" << remainingPageCount << "}" << std::endl;
    return 0;
  }

  // Experimental exact-object replacement. Never guess a partial text run.
  // Read-only copy formatting for an exact unique complete text object.
  // Restrict to the supported standard fonts, opaque fill-only, and an
  // unscaled/unrotated text matrix. Reject other styles rather than approximate.
  if (command == L"page-geometry" && argc == 4) {
    auto mediaBox = reinterpret_cast<int (__cdecl *)(FPDF_PAGE,float*,float*,float*,float*)>(GetProcAddress(pdf.dll,"FPDFPage_GetMediaBox"));
    auto cropBox = reinterpret_cast<int (__cdecl *)(FPDF_PAGE,float*,float*,float*,float*)>(GetProcAddress(pdf.dll,"FPDFPage_GetCropBox"));
    wchar_t* end=nullptr;
    const long index=wcstol(argv[3],&end,10);
    if(!end||end==argv[3]||*end||index<0||index>=pdf.GetPageCount(document)||!mediaBox||!cropBox){
      pdf.CloseDocument(document);pdf.DestroyLibrary();fail("PAGE_GEOMETRY_UNAVAILABLE");return 66;
    }
    FPDF_PAGE page=pdf.LoadPage(document,static_cast<int>(index));
    if(!page){pdf.CloseDocument(document);pdf.DestroyLibrary();fail("PAGE_LOAD_FAILED");return 62;}
    float media[4]{},crop[4]{};
    const bool hasMedia=mediaBox(page,&media[0],&media[1],&media[2],&media[3])!=0;
    const bool hasCrop=cropBox(page,&crop[0],&crop[1],&crop[2],&crop[3])!=0;
    const float width=pdf.GetPageWidthF(page),height=pdf.GetPageHeightF(page);
    const int rotation=pdf.PageGetRotation(page);
    pdf.ClosePage(page);pdf.CloseDocument(document);pdf.DestroyLibrary();
    auto validBox=[](const float* v){return std::isfinite(v[0])&&std::isfinite(v[1])&&std::isfinite(v[2])&&std::isfinite(v[3])&&v[2]>v[0]&&v[3]>v[1];};
    if(!hasMedia||!validBox(media)||(hasCrop&&!validBox(crop))||!std::isfinite(width)||!std::isfinite(height)||width<=0||height<=0||rotation<0||rotation>3){
      fail("PAGE_GEOMETRY_INVALID");return 66;
    }
    // UserUnit is intentionally unknown here; the geometry probe is not
    // sufficient to authorize an overlay without a separate dictionary audit.
    std::cout<<"{\"mediaBox\":["<<media[0]<<","<<media[1]<<","<<media[2]<<","<<media[3]<<"],\"cropBox\":";
    if(hasCrop)std::cout<<"["<<crop[0]<<","<<crop[1]<<","<<crop[2]<<","<<crop[3]<<"]";
    else std::cout<<"null";
    std::cout<<",\"widthPoints\":"<<width<<",\"heightPoints\":"<<height<<",\"rotation\":"<<rotation<<",\"userUnitVerified\":false}"<<std::endl;
    return 0;
  }

  if (command == L"inspect-text-style" && argc == 5) {
    auto countObjects = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll, "FPDFPage_CountObjects"));
    auto getObject = reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE, int)>(GetProcAddress(pdf.dll, "FPDFPage_GetObject"));
    auto getType = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetType"));
    auto getText = reinterpret_cast<unsigned long (__cdecl *)(FPDF_PAGEOBJECT, FPDF_TEXTPAGE, unsigned short*, unsigned long)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetText"));
    auto getFont = reinterpret_cast<void* (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetFont"));
    auto getFontSize = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, float*)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetFontSize"));
    auto getName = reinterpret_cast<size_t (__cdecl *)(void*, char*, size_t)>(GetProcAddress(pdf.dll, "FPDFFont_GetBaseFontName"));
    auto getFill = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT,unsigned int*,unsigned int*,unsigned int*,unsigned int*)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetFillColor"));
    auto getMode = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll,"FPDFTextObj_GetTextRenderMode"));
    struct StyleMatrix {float a,b,c,d,e,f;};
    auto getMatrix = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT,StyleMatrix*)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetMatrix"));
    FPDF_PAGE page=nullptr; FPDF_TEXTPAGE textPage=nullptr;
    auto cleanup=[&](){if(textPage)pdf.TextClosePage(textPage);if(page)pdf.ClosePage(page);pdf.CloseDocument(document);pdf.DestroyLibrary();};
    wchar_t* end=nullptr; const long index=wcstol(argv[3],&end,10);
    if(!end||end==argv[3]||*end||index<0||index>=pdf.GetPageCount(document)||!*argv[4]||
       !countObjects||!getObject||!getType||!getText||!getFont||!getFontSize||!getName||!getFill||!getMode||!getMatrix) {
      fail("TEXT_STYLE_INSPECTION_UNAVAILABLE");cleanup();return 66;
    }
    page=pdf.LoadPage(document,static_cast<int>(index));if(page)textPage=pdf.TextLoadPage(page);
    if(!textPage){fail("TEXT_PAGE_LOAD_FAILED");cleanup();return 62;}
    FPDF_PAGEOBJECT match=nullptr; int matches=0;
    const int count=countObjects(page);
    for(int i=0;i<count;++i){
      auto object=getObject(page,i);if(!object||getType(object)!=1)continue;
      const unsigned long bytes=getText(object,textPage,nullptr,0);
      if(bytes<2||bytes>2097152||bytes%2)continue;
      std::vector<unsigned short> buffer(bytes/2+1,0);
      if(getText(object,textPage,buffer.data(),bytes)==bytes&&std::wstring(reinterpret_cast<const wchar_t*>(buffer.data()))==argv[4]){match=object;++matches;}
    }
    if(matches!=1){fail("TEXT_OBJECT_NOT_UNIQUE");cleanup();return 63;}
    auto font=getFont(match);
    char name[128]={};float size=0;unsigned int rgba[4]={};StyleMatrix matrix{};
    const size_t length=font?getName(font,name,sizeof(name)):0;
    const std::string fontName=length>0&&length<=sizeof(name)&&name[length-1]=='\0'?name:"";
    const char* allowed[]={"Helvetica","Helvetica-Bold","Helvetica-Oblique","Helvetica-BoldOblique","Times-Roman","Times-Bold","Times-Italic","Times-BoldItalic","Courier","Courier-Bold","Courier-Oblique","Courier-BoldOblique"};
    bool standard=false;for(const char* candidate:allowed)if(fontName==candidate)standard=true;
    if(!standard||!getFontSize(match,&size)||!std::isfinite(size)||size<1||size>300||
       !getFill(match,&rgba[0],&rgba[1],&rgba[2],&rgba[3])||rgba[3]!=255||getMode(match)!=0||
       !getMatrix(match,&matrix)||std::abs(matrix.a-1)>0.001f||std::abs(matrix.d-1)>0.001f||
       std::abs(matrix.b)>0.001f||std::abs(matrix.c)>0.001f){
      fail("UNSUPPORTED_SOURCE_TEXT_STYLE");cleanup();return 66;
    }
    char color[8]={};snprintf(color,sizeof(color),"#%02X%02X%02X",rgba[0],rgba[1],rgba[2]);
    cleanup();
    std::cout<<"{\"font\":\""<<fontName<<"\",\"fontSize\":"<<size<<",\"color\":\""<<color<<"\"}"<<std::endl;
    return 0;
  }

  // Experimental exact top-level text object removal. Never remove a
  // duplicate or an unrecognized object; no general redaction guarantee.
  // Inspect and edit independent image / form placements. Never select a
  // path (it may be part of a table) or alter a shared resource dictionary.
  if ((command == L"list-graphic-objects" && argc == 4) ||
      (command == L"edit-graphic-object" && (argc == 9 || argc == 11))) {
    const bool edit=command==L"edit-graphic-object";
    auto countObjects=reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll,"FPDFPage_CountObjects"));
    auto objectAt=reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE,int)>(GetProcAddress(pdf.dll,"FPDFPage_GetObject"));
    auto kind=reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetType"));
    auto getBounds=reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT,float*,float*,float*,float*)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetBounds"));
    auto removeObject=reinterpret_cast<int (__cdecl *)(FPDF_PAGE,FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll,"FPDFPage_RemoveObject"));
    FPDF_PAGE page=nullptr;
    auto done=[&](){if(page)pdf.ClosePage(page);pdf.CloseDocument(document);pdf.DestroyLibrary();};
    auto error=[&](const char* why){fail(why);done();return 67;};
    if(!countObjects||!objectAt||!kind||!getBounds||!removeObject)return error("GRAPHIC_OBJECT_API_UNAVAILABLE");
    wchar_t* end=nullptr;
    const wchar_t* pageArg=argv[edit?4:3];
    long index=wcstol(pageArg,&end,10);
    if(end==pageArg||*end||index<0||index>=pdf.GetPageCount(document))return error("INVALID_GRAPHIC_PAGE");
    page=pdf.LoadPage(document,static_cast<int>(index));
    if(!page)return error("PAGE_LOAD_FAILED");
    const int pageCount=pdf.GetPageCount(document);
    struct Graphic {int type;float l,b,r,t;};
    auto snapshot=[&](FPDF_PAGE p,std::vector<Graphic>& out){
      int n=countObjects(p);if(n<0||n>100000)return false;
      for(int i=0;i<n;i++){
        auto o=objectAt(p,i);if(!o)return false;
        Graphic g{kind(o),0,0,0,0};
        if(!getBounds(o,&g.l,&g.b,&g.r,&g.t)||!std::isfinite(g.l)||!std::isfinite(g.b)||
           !std::isfinite(g.r)||!std::isfinite(g.t))return false;
        out.push_back(g);
      }
      return true;
    };
    std::vector<Graphic> expected;
    if(!snapshot(page,expected))return error("GRAPHIC_OBJECT_BOUNDS_UNAVAILABLE");
    if(!edit){
      std::cout<<"{\"objects\":[";bool first=true;
      for(size_t i=0;i<expected.size();i++){
        auto g=expected[i];if((g.type!=3&&g.type!=5)||g.r<=g.l||g.t<=g.b)continue;
        if(!first)std::cout<<",";first=false;
        std::cout<<"{\"index\":"<<i<<",\"type\":"<<g.type<<",\"rect\":["<<g.l<<","<<g.b<<","<<g.r<<","<<g.t<<"]}";
      }
      std::cout<<"]}"<<std::endl;done();return 0;
    }
    long object=wcstol(argv[5],&end,10);
    if(end==argv[5]||*end||object<0||static_cast<size_t>(object)>=expected.size()||_wcsicmp(argv[2],argv[3])==0)return error("INVALID_GRAPHIC_OBJECT");
    auto& g=expected[object];
    if(g.type!=3&&g.type!=5)return error("NOT_AN_INDEPENDENT_GRAPHIC");
    const std::wstring op=argv[6];
    const double dx=wcstod(argv[7],&end);
    if(end==argv[7]||*end||!std::isfinite(dx)||std::abs(dx)>100000)return error("INVALID_GRAPHIC_OFFSET");
    const double dy=wcstod(argv[8],&end);
    if(end==argv[8]||*end||!std::isfinite(dy)||std::abs(dy)>100000)return error("INVALID_GRAPHIC_OFFSET");
    auto target=objectAt(page,static_cast<int>(object));
    if(op==L"delete"){
      if(!removeObject(page,target))return error("GRAPHIC_DELETE_FAILED");
      pdf.PageObjDestroy(target);expected.erase(expected.begin()+object);
    }else if(op==L"move"){
      pdf.PageObjTransform(target,1,0,0,1,dx,dy);
      g.l+=static_cast<float>(dx);g.r+=static_cast<float>(dx);
      g.b+=static_cast<float>(dy);g.t+=static_cast<float>(dy);
    }else if(op==L"resize"&&argc==11){
      const double sx=wcstod(argv[9],&end);
      if(end==argv[9]||*end||!std::isfinite(sx)||sx<.02||sx>50)return error("INVALID_GRAPHIC_SCALE");
      const double sy=wcstod(argv[10],&end);
      if(end==argv[10]||*end||!std::isfinite(sy)||sy<.02||sy>50)return error("INVALID_GRAPHIC_SCALE");
      pdf.PageObjTransform(target,sx,0,0,sy,dx,dy);
      g.l=static_cast<float>(g.l*sx+dx);g.r=static_cast<float>(g.r*sx+dx);
      g.b=static_cast<float>(g.b*sy+dy);g.t=static_cast<float>(g.t*sy+dy);
    }else return error("INVALID_GRAPHIC_ACTION");
    if(!pdf.PageGenerateContent(page))return error("GRAPHIC_GENERATE_FAILED");
    const std::string outputPath=toUtf8(argv[3]);FILE* output=nullptr;
    fopen_s(&output,outputPath.c_str(),"wbx");if(!output)return error("OUTPUT_CREATE_FAILED");
    FileWriterContext writer{{1,writePdfBlock},output,false};
    const int saved=pdf.SaveAsCopy(document,&writer.interface,0);
    const int flushed=std::fflush(output),closed=std::fclose(output);
    if(!saved||writer.failed||flushed||closed){std::remove(outputPath.c_str());return error("GRAPHIC_SAVE_FAILED");}
    FPDF_DOCUMENT reopened=pdf.LoadDocument(outputPath.c_str(),nullptr);
    FPDF_PAGE rp=reopened&&pdf.GetPageCount(reopened)==pageCount?pdf.LoadPage(reopened,static_cast<int>(index)):nullptr;
    std::vector<Graphic> actual;
    bool ok=rp&&snapshot(rp,actual)&&actual.size()==expected.size();
    for(size_t i=0;ok&&i<actual.size();i++){
      const auto a=actual[i],b=expected[i];
      ok=a.type==b.type&&std::abs(a.l-b.l)<.05&&std::abs(a.b-b.b)<.05&&std::abs(a.r-b.r)<.05&&std::abs(a.t-b.t)<.05;
    }
    if(rp)pdf.ClosePage(rp);if(reopened)pdf.CloseDocument(reopened);
    if(!ok){std::remove(outputPath.c_str());return error("GRAPHIC_REOPEN_AUDIT_FAILED");}
    std::cout<<"{\"saved\":true,\"reopenAuditPassed\":true}"<<std::endl;done();return 0;
  }

  if (command == L"remove-unique-text-object" && argc == 6) {
    auto countObjects = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll, "FPDFPage_CountObjects"));
    auto getObject = reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE, int)>(GetProcAddress(pdf.dll, "FPDFPage_GetObject"));
    auto getType = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetType"));
    auto getText = reinterpret_cast<unsigned long (__cdecl *)(FPDF_PAGEOBJECT, FPDF_TEXTPAGE, unsigned short*, unsigned long)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetText"));
    auto removeObject = reinterpret_cast<int (__cdecl *)(FPDF_PAGE, FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPage_RemoveObject"));
    auto destroyObject = reinterpret_cast<void (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPageObj_Destroy"));
    FPDF_PAGE page = nullptr;
    auto cleanup = [&]() {
      if (page) pdf.ClosePage(page);
      pdf.CloseDocument(document); pdf.DestroyLibrary();
    };
    if (!countObjects || !getObject || !getType || !getText || !removeObject || !destroyObject) {
      fail("TEXT_REMOVAL_API_UNAVAILABLE"); cleanup(); return 60;
    }
    wchar_t* end = nullptr;
    const long index = wcstol(argv[4], &end, 10);
    const std::wstring target(argv[5]);
    if (!end || end == argv[4] || *end || index < 0 || index >= pdf.GetPageCount(document) ||
        target.empty() || target.size() > 1000 || _wcsicmp(argv[2], argv[3]) == 0) {
      fail("INVALID_REMOVAL_ARGUMENTS"); cleanup(); return 61;
    }
    // Snapshot each top-level text object; refuse if any cannot be decoded.
    auto snapshot = [&](FPDF_PAGE p, std::vector<std::wstring>& values, FPDF_PAGEOBJECT* found, int* matches) {
      if (!p) return false;
      FPDF_TEXTPAGE tp = pdf.TextLoadPage(p);
      if (!tp) return false;
      bool ok = true;
      const int total = countObjects(p);
      if (total < 0) ok = false;
      for (int i = 0; ok && i < total; ++i) {
        auto object = getObject(p,i);
        if (!object) { ok = false; break; }
        if (getType(object) != 1) continue;
        const unsigned long size = getText(object,tp,nullptr,0);
        if (size < 2 || size > 2097152 || size % 2) { ok = false; break; }
        std::vector<unsigned short> buffer(size/2+1,0);
        if (getText(object,tp,buffer.data(),size) != size) { ok = false; break; }
        const std::wstring value(reinterpret_cast<const wchar_t*>(buffer.data()));
        values.push_back(value);
        if (value == target && found && matches) { *found = object; ++*matches; }
      }
      pdf.TextClosePage(tp);
      return ok;
    };
    page = pdf.LoadPage(document,static_cast<int>(index));
    FPDF_PAGEOBJECT match = nullptr;
    int matches = 0;
    std::vector<std::wstring> expected, verified;
    const int pageCount = pdf.GetPageCount(document);
    if (!snapshot(page,expected,&match,&matches) || matches != 1) {
      fail("TEXT_REMOVAL_NOT_UNIQUE"); cleanup(); return 63;
    }
    const int objectCount = countObjects(page);
    expected.erase(std::find(expected.begin(),expected.end(),target));
    if (!removeObject(page,match)) { fail("TEXT_REMOVAL_FAILED"); cleanup(); return 64; }
    destroyObject(match);
    if (countObjects(page) != objectCount-1 || !pdf.PageGenerateContent(page)) {
      fail("TEXT_REMOVAL_GENERATION_FAILED"); cleanup(); return 64;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output,outputPath.c_str(),"wbx");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); cleanup(); return 8; }
    FileWriterContext writer{{1,writePdfBlock},output,false};
    const int saved = pdf.SaveAsCopy(document,&writer.interface,0);
    const int flushed = std::fflush(output), closed = std::fclose(output);
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      cleanup(); std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    FPDF_DOCUMENT reopened = pdf.LoadDocument(outputPath.c_str(),nullptr);
    FPDF_PAGE reopenedPage = reopened && pdf.GetPageCount(reopened)==pageCount
      ? pdf.LoadPage(reopened,static_cast<int>(index)) : nullptr;
    const bool reopenOk = reopenedPage && countObjects(reopenedPage)==objectCount-1 &&
      snapshot(reopenedPage,verified,nullptr,nullptr) && verified==expected;
    if (reopenedPage) pdf.ClosePage(reopenedPage);
    if (reopened) pdf.CloseDocument(reopened);
    cleanup();
    if (!reopenOk) {
      std::remove(outputPath.c_str()); fail("TEXT_REMOVAL_EXPORT_VERIFICATION_FAILED"); return 67;
    }
    std::cout << "{\"saved\":true,\"page\":" << index << ",\"uniqueObjectRemoved\":true,\"reopenAuditPassed\":true}" << std::endl;
    return 0;
  }

  if (command == L"replace-text-object" && argc == 7) {
    auto countObjects = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll, "FPDFPage_CountObjects"));
    auto getObject = reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE, int)>(GetProcAddress(pdf.dll, "FPDFPage_GetObject"));
    auto getType = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetType"));
    auto getText = reinterpret_cast<unsigned long (__cdecl *)(FPDF_PAGEOBJECT, FPDF_TEXTPAGE, unsigned short*, unsigned long)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetText"));
    FPDF_PAGE page = nullptr;
    FPDF_TEXTPAGE textPage = nullptr;
    auto cleanup = [&]() {
      if (textPage) pdf.TextClosePage(textPage);
      if (page) pdf.ClosePage(page);
      pdf.CloseDocument(document); pdf.DestroyLibrary();
    };
    if (!countObjects || !getObject || !getType || !getText) {
      fail("TEXT_OBJECT_API_UNAVAILABLE"); cleanup(); return 60;
    }
    wchar_t* end = nullptr;
    const long index = wcstol(argv[4], &end, 10);
    if (!end || end == argv[4] || *end || index < 0 || index >= pdf.GetPageCount(document) || !*argv[5] || !*argv[6] || _wcsicmp(argv[2], argv[3]) == 0) {
      fail("INVALID_REPLACEMENT_ARGUMENTS"); cleanup(); return 61;
    }
    page = pdf.LoadPage(document, (int)index);
    if (page) textPage = pdf.TextLoadPage(page);
    if (!textPage) { fail("TEXT_PAGE_LOAD_FAILED"); cleanup(); return 62; }
    FPDF_PAGEOBJECT match = nullptr;
    int matches = 0;
    int existingReplacementMatches = 0;
    const std::wstring originalValue(argv[5]), replacementValue(argv[6]);
    const int originalPageCount = pdf.GetPageCount(document);
    for (int i = 0; i < countObjects(page); ++i) {
      auto object = getObject(page, i);
      if (!object || getType(object) != 1) continue;
      const unsigned long bytes = getText(object, textPage, nullptr, 0);
      if (bytes < 2 || bytes > 2097152 || bytes % 2) continue;
      std::vector<unsigned short> buffer(bytes / 2 + 1, 0);
      if (getText(object, textPage, buffer.data(), bytes) != bytes) continue;
      const std::wstring value(reinterpret_cast<const wchar_t*>(buffer.data()));
      if (value == originalValue) { match = object; ++matches; }
      if (value == replacementValue) ++existingReplacementMatches;
    }
    pdf.TextClosePage(textPage); textPage = nullptr;
    if (matches != 1) { fail("TEXT_OBJECT_NOT_UNIQUE"); cleanup(); return 63; }
    auto getFont = reinterpret_cast<void* (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetFont"));
    auto getFontSize = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, float*)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetFontSize"));
    // PDFium's FS_MATRIX is six consecutive floats (a, b, c, d, e, f).
    struct TextMatrix { float a, b, c, d, e, f; };
    auto getMatrix = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, TextMatrix*)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetMatrix"));
    auto getFill = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, unsigned int*, unsigned int*, unsigned int*, unsigned int*)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetFillColor"));
    auto getStroke = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, unsigned int*, unsigned int*, unsigned int*, unsigned int*)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetStrokeColor"));
    auto getRenderMode = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFTextObj_GetTextRenderMode"));
    TextMatrix originalMatrix{}, replacementMatrix{};
    unsigned int originalFill[4]{}, replacementFill[4]{}, originalStroke[4]{}, replacementStroke[4]{};
    if (!getMatrix || !getFill || !getStroke || !getRenderMode ||
        !getMatrix(match, &originalMatrix) ||
        !getFill(match, &originalFill[0], &originalFill[1], &originalFill[2], &originalFill[3]) ||
        !getStroke(match, &originalStroke[0], &originalStroke[1], &originalStroke[2], &originalStroke[3])) {
      fail("TEXT_STYLE_INSPECTION_UNAVAILABLE"); cleanup(); return 66;
    }
    const int originalRenderMode = getRenderMode(match);
    if (originalRenderMode < 0) { fail("TEXT_RENDER_MODE_UNAVAILABLE"); cleanup(); return 66; }
    float originalSize = 0, replacementSize = 0;
    if (!getFont || !getFontSize || !getFontSize(match, &originalSize)) {
      fail("TEXT_FONT_INSPECTION_UNAVAILABLE"); cleanup(); return 66;
    }
    const auto originalFont = getFont(match);
    if (!originalFont) { fail("TEXT_FONT_UNAVAILABLE"); cleanup(); return 66; }
    if (!pdf.TextSetText(match, reinterpret_cast<const unsigned short*>(argv[6])) || !pdf.PageGenerateContent(page)) {
      fail("TEXT_OBJECT_REPLACEMENT_FAILED"); cleanup(); return 64;
    }
    if (getFont(match) != originalFont || !getFontSize(match, &replacementSize) || std::abs(originalSize - replacementSize) > 0.001f) {
      fail("TEXT_FONT_CHANGED"); cleanup(); return 66;
    }
    if (!getMatrix(match, &replacementMatrix) ||
        !getFill(match, &replacementFill[0], &replacementFill[1], &replacementFill[2], &replacementFill[3]) ||
        !getStroke(match, &replacementStroke[0], &replacementStroke[1], &replacementStroke[2], &replacementStroke[3]) ||
        getRenderMode(match) != originalRenderMode ||
        std::abs(originalMatrix.a - replacementMatrix.a) > 0.001f ||
        std::abs(originalMatrix.b - replacementMatrix.b) > 0.001f ||
        std::abs(originalMatrix.c - replacementMatrix.c) > 0.001f ||
        std::abs(originalMatrix.d - replacementMatrix.d) > 0.001f ||
        std::abs(originalMatrix.e - replacementMatrix.e) > 0.001f ||
        std::abs(originalMatrix.f - replacementMatrix.f) > 0.001f ||
        !std::equal(originalFill, originalFill + 4, replacementFill) ||
        !std::equal(originalStroke, originalStroke + 4, replacementStroke)) {
      fail("TEXT_STYLE_CHANGED"); cleanup(); return 66;
    }
    // Reject replacements that cannot be decoded with the original font.
    textPage = pdf.TextLoadPage(page);
    const unsigned long bytes = textPage ? getText(match, textPage, nullptr, 0) : 0;
    if (bytes < 2 || bytes > 2097152 || bytes % 2) { fail("REPLACEMENT_TEXT_VERIFICATION_FAILED"); cleanup(); return 65; }
    std::vector<unsigned short> verified(bytes / 2 + 1, 0);
    if (getText(match, textPage, verified.data(), bytes) != bytes || std::wstring(reinterpret_cast<const wchar_t*>(verified.data())) != argv[6]) {
      fail("REPLACEMENT_FONT_ENCODING_UNSUPPORTED"); cleanup(); return 65;
    }
    pdf.TextClosePage(textPage); textPage = nullptr;
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    // Exclusive creation protects existing files, including aliases of the input.
    fopen_s(&output, outputPath.c_str(), "wbx");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); cleanup(); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      cleanup(); std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    // Verify the actual exported bytes before allowing the desktop to adopt them.
    // Count exact page objects rather than relying on substring matches.
    FPDF_DOCUMENT reopened = pdf.LoadDocument(outputPath.c_str(), nullptr);
    FPDF_PAGE reopenedPage = nullptr;
    FPDF_TEXTPAGE reopenedText = nullptr;
    bool reopenOk = reopened && pdf.GetPageCount(reopened) == originalPageCount;
    if (reopenOk) reopenedPage = pdf.LoadPage(reopened, static_cast<int>(index));
    if (reopenedPage) reopenedText = pdf.TextLoadPage(reopenedPage);
    int oldCount = 0, newCount = 0;
    if (reopenedText) {
      for (int i = 0; i < countObjects(reopenedPage); ++i) {
        auto object = getObject(reopenedPage, i);
        if (!object || getType(object) != 1) continue;
        const unsigned long size = getText(object, reopenedText, nullptr, 0);
        if (size < 2 || size > 2097152 || size % 2) continue;
        std::vector<unsigned short> buffer(size / 2 + 1, 0);
        if (getText(object, reopenedText, buffer.data(), size) != size) continue;
        const std::wstring value(reinterpret_cast<const wchar_t*>(buffer.data()));
        if (value == originalValue) ++oldCount;
        if (value == replacementValue) ++newCount;
      }
      reopenOk = originalValue == replacementValue
        ? oldCount == 1
        : oldCount == 0 && newCount == existingReplacementMatches + 1;
    } else {
      reopenOk = false;
    }
    if (reopenedText) pdf.TextClosePage(reopenedText);
    if (reopenedPage) pdf.ClosePage(reopenedPage);
    if (reopened) pdf.CloseDocument(reopened);
    cleanup();
    if (!reopenOk) {
      std::remove(outputPath.c_str()); fail("REPLACEMENT_EXPORT_VERIFICATION_FAILED"); return 67;
    }
    std::cout << "{\"saved\":true,\"page\":" << index << ",\"styleAuditPassed\":true,\"reopenAuditPassed\":true}" << std::endl;
    return 0;
  }

  if (command == L"add-positioned-ocr") {
    FPDF_PAGE page = nullptr;
    auto cleanup = [&]() { if(page) pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); };
    const int words = (argc - 5) / 5;
    wchar_t* end = nullptr;
    const long index = argc >= 5 ? wcstol(argv[4], &end, 10) : -1;
    if (argc < 10 || (argc-5)%5 || words>150 || !end || end==argv[4] || *end ||
        index<0 || index>=pdf.GetPageCount(document) || _wcsicmp(argv[2],argv[3])==0) {
      fail("INVALID_POSITIONED_OCR_ARGUMENTS"); cleanup(); return 70;
    }
    auto setMode = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT,int)>(GetProcAddress(pdf.dll,"FPDFTextObj_SetTextRenderMode"));
    auto bounds = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT,float*,float*,float*,float*)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetBounds"));
    auto deviceToPage = reinterpret_cast<int (__cdecl *)(FPDF_PAGE,int,int,int,int,int,int,int,double*,double*)>(GetProcAddress(pdf.dll,"FPDF_DeviceToPage"));
    auto getMode = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll,"FPDFTextObj_GetTextRenderMode"));
    auto countObjects = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll,"FPDFPage_CountObjects"));
    auto getObject = reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE,int)>(GetProcAddress(pdf.dll,"FPDFPage_GetObject"));
    auto getType = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll,"FPDFPageObj_GetType"));
    auto getText = reinterpret_cast<unsigned long (__cdecl *)(FPDF_PAGEOBJECT,FPDF_TEXTPAGE,unsigned short*,unsigned long)>(GetProcAddress(pdf.dll,"FPDFTextObj_GetText"));
    struct ExpectedWord { std::wstring text; double left,bottom,right,top; };
    std::vector<ExpectedWord> expected;
    page = pdf.LoadPage(document,(int)index);
    if (!page || !setMode || !bounds || !deviceToPage || !getMode || !countObjects || !getObject || !getType || !getText || pdf.PageGetRotation(page)!=0) {
      fail("POSITIONED_OCR_REQUIRES_UNROTATED_PAGE_AND_API"); cleanup(); return 70;
    }
    for (int i=5;i<argc;i+=5) {
      double box[4]{};
      for(int j=0;j<4;j++){
        wchar_t* tail=nullptr; box[j]=wcstod(argv[i+j],&tail);
        if(!tail||tail==argv[i+j]||*tail||!std::isfinite(box[j])||box[j]<0||box[j]>1){
          fail("INVALID_OCR_BOX");cleanup();return 70;
        }
      }
      const std::wstring word=argv[i+4];
      if(box[2]<=box[0]||box[3]<=box[1]||word.empty()||word.size()>100||
         std::any_of(word.begin(),word.end(),[](wchar_t c){return c<33||c>126;})){
        fail("INVALID_OCR_WORD");cleanup();return 70;
      }
      double left,top,right,bottom;
      if(!deviceToPage(page,0,0,10000,10000,0,(int)std::round(box[0]*10000),(int)std::round(box[1]*10000),&left,&top)||
         !deviceToPage(page,0,0,10000,10000,0,(int)std::round(box[2]*10000),(int)std::round(box[3]*10000),&right,&bottom)||
         right<=left||top<=bottom){
        fail("OCR_COORDINATE_CONVERSION_FAILED");cleanup();return 70;
      }
      auto object=pdf.PageObjNewTextObj(document,"Helvetica",12);
      float l=0,b=0,r=0,t=0;
      if(!object||!pdf.TextSetText(object,reinterpret_cast<const unsigned short*>(word.c_str()))||
         !setMode(object,3)||!bounds(object,&l,&b,&r,&t)||r<=l||t<=b){
        if(object)pdf.PageObjDestroy(object);fail("OCR_WORD_CREATION_FAILED");cleanup();return 71;
      }
      const double sx=(right-left)/(r-l),sy=(top-bottom)/(t-b);
      pdf.PageObjTransform(object,sx,0,0,sy,left-sx*l,bottom-sy*b);
      pdf.PageInsertObject(page,object);
      expected.push_back({word,left,bottom,right,top});
    }
    const int sourcePageCount=pdf.GetPageCount(document);
    if(!pdf.PageGenerateContent(page)){fail("OCR_CONTENT_GENERATION_FAILED");cleanup();return 71;}
    const std::string outputPath=toUtf8(argv[3]);
    FILE* output=nullptr;
    fopen_s(&output,outputPath.c_str(),"wbx");
    if(!output){fail("OUTPUT_CREATE_FAILED");cleanup();return 8;}
    FileWriterContext writer{{1,writePdfBlock},output,false};
    const int saved=pdf.SaveAsCopy(document,&writer.interface,0);
    const int flushed=std::fflush(output),closed=std::fclose(output);
    pdf.ClosePage(page); page=nullptr;
    pdf.CloseDocument(document);
    if(!saved||writer.failed||flushed!=0||closed!=0){
      pdf.DestroyLibrary();std::remove(outputPath.c_str());fail("PDF_SAVE_FAILED");return 18;
    }
    // Inspect the serialized PDF, not just the objects in the editing session.
    FPDF_DOCUMENT reopened=pdf.LoadDocument(outputPath.c_str(),nullptr);
    FPDF_PAGE inspected=reopened && pdf.GetPageCount(reopened)==sourcePageCount ? pdf.LoadPage(reopened,(int)index) : nullptr;
    FPDF_TEXTPAGE inspectedText=inspected?pdf.TextLoadPage(inspected):nullptr;
    const int objectCount=inspected?countObjects(inspected):0;
    std::vector<bool> matched(expected.size(),false);
    int matchedCount=0;
    if(inspectedText && objectCount>=words && objectCount<=1000000){
      for(int objectIndex=0;objectIndex<objectCount && matchedCount<words;objectIndex++){
        auto candidate=getObject(inspected,objectIndex);
        if(!candidate||getType(candidate)!=1||getMode(candidate)!=3)continue;
        const unsigned long length=getText(candidate,inspectedText,nullptr,0);
        // PDFium's object text extraction can append a generated separator
        // when the next object lies on the same line. OCR inputs are individual
        // non-whitespace words, so remove only generated edge whitespace.
        // Keep exact word matching and the original geometric tolerances.
        if(length<2||length>220||length%2)continue;
        std::vector<unsigned short> value(length/2+1,0);
        if(getText(candidate,inspectedText,value.data(),length)!=length)continue;
        std::wstring actual(reinterpret_cast<const wchar_t*>(value.data()));
        const auto first=actual.find_first_not_of(L" \t\r\n");
        if(first==std::wstring::npos)continue;
        actual=actual.substr(first,actual.find_last_not_of(L" \t\r\n")-first+1);
        float left=0,bottom=0,right=0,top=0;
        if(!bounds(candidate,&left,&bottom,&right,&top)||!std::isfinite(left)||!std::isfinite(bottom)||!std::isfinite(right)||!std::isfinite(top))continue;
        for(size_t i=0;i<expected.size();i++){
          const auto& word=expected[i];
          // Allow a small serialization/metric tolerance. This is geometric
          // verification, not a claim of OCR recognition accuracy.
          const double xTolerance=std::max(1.5,(word.right-word.left)*0.05);
          const double yTolerance=std::max(1.5,(word.top-word.bottom)*0.05);
          if(!matched[i]&&actual==word.text&&
             std::abs(left-word.left)<=xTolerance&&std::abs(right-word.right)<=xTolerance&&
             std::abs(bottom-word.bottom)<=yTolerance&&std::abs(top-word.top)<=yTolerance){
            matched[i]=true;matchedCount++;break;
          }
        }
      }
    }
    if(inspectedText)pdf.TextClosePage(inspectedText);
    if(inspected)pdf.ClosePage(inspected);
    if(reopened)pdf.CloseDocument(reopened);
    pdf.DestroyLibrary();
    if(matchedCount!=words){
       // Report counts only; do not leak document text into diagnostic logs.
       std::cerr << "POSITIONED_OCR_AUDIT matched=" << matchedCount << " expected=" << words << " objects=" << objectCount << std::endl;
       std::remove(outputPath.c_str());fail("POSITIONED_OCR_GEOMETRY_AUDIT_FAILED");return 72;
     }
    std::cout << "{\"saved\":true,\"page\":" << index << ",\"wordCount\":" << words << ",\"geometryAuditPassed\":true}" << std::endl;
    return 0;
  }

  if ((command == L"add-text" || command == L"add-invisible-text" || command == L"add-text-incremental" || command == L"add-text-styled") && argc >= 9) {
    // Experimental additive-only export. Never use incremental save for redaction
    // or deletion: prior revisions can remain recoverable from the output.
    const bool incremental = command == L"add-text-incremental";
    if (incremental && _wcsicmp(argv[2], argv[3]) == 0) {
      fail("INCREMENTAL_OUTPUT_MUST_DIFFER_FROM_SOURCE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14;
    }
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[4], &end, 10);
    if (!end || *end != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    wchar_t* numberEnd = nullptr;
    const double x = wcstod(argv[5], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(x)) { fail("INVALID_X_COORDINATE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
    const double y = wcstod(argv[6], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(y)) { fail("INVALID_Y_COORDINATE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
    const double fontSize = wcstod(argv[7], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(fontSize) || fontSize < 1 || fontSize > 300) {
      fail("FONT_SIZE_MUST_BE_1_TO_300"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14;
    }
    std::string font = "Helvetica";
    unsigned long rgb = 0;
    if (command == L"add-text-styled") {
      if (argc != 11) { fail("INVALID_TEXT_STYLE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
      font = toUtf8(argv[9]);
      const char* allowed[] = {"Helvetica","Helvetica-Bold","Helvetica-Oblique","Helvetica-BoldOblique","Times-Roman","Times-Bold","Times-Italic","Times-BoldItalic","Courier","Courier-Bold","Courier-Oblique","Courier-BoldOblique"};
      bool found = false;
      for (const char* candidate : allowed) if (font == candidate) found = true;
      const std::wstring hex = argv[10];
      if (!found || hex.size() != 6 || hex.find_first_not_of(L"0123456789abcdefABCDEF") != std::wstring::npos) {
        fail("INVALID_TEXT_STYLE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14;
      }
      rgb = wcstoul(argv[10], nullptr, 16);
    }
    traceEditMemory("document-opened");
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    traceEditMemory("page-loaded");
    FPDF_PAGEOBJECT textObject = pdf.PageObjNewTextObj(document, font.c_str(), (float)fontSize);
    if (!textObject) { fail("TEXT_OBJECT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 15; }
    const int textSet = pdf.TextSetText(textObject, reinterpret_cast<const unsigned short*>(argv[8]));
    if (!textSet || !pdf.PageObjSetFillColor(textObject, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, 255)) {
      fail("TEXT_OBJECT_CONFIGURATION_FAILED"); pdf.PageObjDestroy(textObject); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 16;
    }
    if (command == L"add-invisible-text") {
      auto setRenderMode = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT, int)>(GetProcAddress(pdf.dll, "FPDFTextObj_SetTextRenderMode"));
      // PDF text rendering mode 3: invisible but extractable text.
      if (!setRenderMode || !setRenderMode(textObject, 3)) {
        fail("INVISIBLE_TEXT_CONFIGURATION_FAILED"); pdf.PageObjDestroy(textObject); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 16;
      }
    }
    pdf.PageObjTransform(textObject, 1, 0, 0, 1, x, y);
    pdf.PageInsertObject(page, textObject);
    traceEditMemory("text-inserted");
    if (!pdf.PageGenerateContent(page)) {
      fail("PAGE_CONTENT_GENERATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 17;
    }
    traceEditMemory("content-generated");
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    // Refuse existing paths (including aliases) for the experimental export.
    if (incremental) _wfopen_s(&output, argv[3], L"wbx");
    else fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    traceEditMemory("before-save");
    const int saved = pdf.SaveAsCopy(document, &writer.interface, incremental ? 1u : 0u); // FPDF_INCREMENTAL
    traceEditMemory("after-save");
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"page\":" << pageIndex << "}" << std::endl;
    return 0;
  }

  if (command == L"redact-raster") {
    if (argc != 9) { fail("INVALID_REDACTION_ARGUMENTS"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 41; }
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[4], &end, 10);
    if (!end || *end != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    wchar_t* numberEnd = nullptr;
    const double x = wcstod(argv[5], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(x)) { fail("INVALID_REDACTION_X"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
    const double y = wcstod(argv[6], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(y)) { fail("INVALID_REDACTION_Y"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
    const double width = wcstod(argv[7], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(width) || width <= 0) { fail("INVALID_REDACTION_WIDTH"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }
    const double height = wcstod(argv[8], &numberEnd);
    if (!numberEnd || *numberEnd != L'\0' || !std::isfinite(height) || height <= 0) { fail("INVALID_REDACTION_HEIGHT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 14; }

    if (_wcsicmp(argv[2], argv[3]) == 0) {
      fail("REDACTION_OUTPUT_MUST_DIFFER_FROM_SOURCE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 41;
    }
    auto countObjects = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll, "FPDFPage_CountObjects"));
    auto getObject = reinterpret_cast<FPDF_PAGEOBJECT (__cdecl *)(FPDF_PAGE, int)>(GetProcAddress(pdf.dll, "FPDFPage_GetObject"));
    auto getType = reinterpret_cast<int (__cdecl *)(FPDF_PAGEOBJECT)>(GetProcAddress(pdf.dll, "FPDFPageObj_GetType"));
    auto countAnnotations = reinterpret_cast<int (__cdecl *)(FPDF_PAGE)>(GetProcAddress(pdf.dll, "FPDFPage_GetAnnotCount"));
    auto countAttachments = reinterpret_cast<int (__cdecl *)(FPDF_DOCUMENT)>(GetProcAddress(pdf.dll, "FPDFDoc_GetAttachmentCount"));
    if (!countObjects || !getObject || !getType || !countAnnotations || !countAttachments) {
      fail("REDACTION_AUDIT_API_UNAVAILABLE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 41;
    }
    const int originalCount = pdf.GetPageCount(document);
    FPDF_DOCUMENT output = pdf.CreateNewDocument();
    if (!output) { fail("CREATE_DOCUMENT_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 24; }
    bool success = true;
    for (int index = 0; index < originalCount && success; ++index) {
      if (index != pageIndex) {
        const std::string pageRange = std::to_string(index + 1);
        if (!pdf.ImportPages(output, document, pageRange.c_str(), index)) success = false;
        continue;
      }
      FPDF_PAGE sourcePage = pdf.LoadPage(document, index);
      if (!sourcePage) { fail("REDACTION_SOURCE_PAGE_LOAD_FAILED"); success = false; break; }
      const double pageWidth = pdf.GetPageWidthF(sourcePage);
      const double pageHeight = pdf.GetPageHeightF(sourcePage);
      const int rotation = pdf.PageGetRotation(sourcePage);
      if (rotation != 0) {
        fail("ROTATED_PAGE_REDACTION_NOT_SUPPORTED: rotate this page to zero degrees before redacting.");
        pdf.ClosePage(sourcePage); success = false; break;
      }
      if (!std::isfinite(pageWidth) || !std::isfinite(pageHeight) || pageWidth <= 0 || pageHeight <= 0 ||
          x < 0 || y < 0 || x + width > pageWidth || y + height > pageHeight) {
        fail("REDACTION_RECTANGLE_OUTSIDE_PAGE");
        pdf.ClosePage(sourcePage); success = false; break;
      }
      const double scale = 2.0; // 144 dpi raster output.
      const int pixelWidth = static_cast<int>(std::ceil(pageWidth * scale));
      const int pixelHeight = static_cast<int>(std::ceil(pageHeight * scale));
      if (pixelWidth < 1 || pixelHeight < 1 || pixelWidth > 10000 || pixelHeight > 10000 ||
          static_cast<unsigned long long>(pixelWidth) * static_cast<unsigned long long>(pixelHeight) > 50000000ULL) {
        fail("REDACTION_PAGE_EXCEEDS_RASTER_LIMIT");
        pdf.ClosePage(sourcePage); success = false; break;
      }
      FPDF_BITMAP bitmap = pdf.BitmapCreate(pixelWidth, pixelHeight, 0);
      if (!bitmap) {
        fail("REDACTION_BITMAP_CREATE_FAILED");
        pdf.ClosePage(sourcePage); success = false; break;
      }
      pdf.BitmapFillRect(bitmap, 0, 0, pixelWidth, pixelHeight, 0xFFFFFFFF);
      pdf.RenderPageBitmap(bitmap, sourcePage, 0, 0, pixelWidth, pixelHeight, 0, 1);
      const double padding = 2.0; // Extend the opaque mask to absorb JPEG edge ringing.
      const int left = static_cast<int>(std::floor(std::max(0.0, x - padding) * scale));
      const int top = static_cast<int>(std::floor(std::max(0.0, pageHeight - y - height - padding) * scale));
      const int right = static_cast<int>(std::ceil(std::min(pageWidth, x + width + padding) * scale));
      const int bottom = static_cast<int>(std::ceil(std::min(pageHeight, pageHeight - y + padding) * scale));
      pdf.BitmapFillRect(bitmap, left, top, right - left, bottom - top, 0xFFFFFFFF);

      Gdiplus::GdiplusStartupInput gdiplusInput;
      ULONG_PTR gdiplusToken = 0;
      const bool gdiplusStarted = Gdiplus::GdiplusStartup(&gdiplusToken, &gdiplusInput, nullptr) == Gdiplus::Ok;
      bool imageEmbedded = false;
      IStream* imageStream = nullptr;
      if (gdiplusStarted && CreateStreamOnHGlobal(nullptr, TRUE, &imageStream) == S_OK && imageStream) {
        Gdiplus::Bitmap raster(pixelWidth, pixelHeight, pdf.BitmapGetStride(bitmap),
          PixelFormat32bppRGB, pdf.BitmapGetBuffer(bitmap));
        UINT encoderBytes = 0;
        UINT encoderCount = 0;
        if (raster.GetLastStatus() == Gdiplus::Ok &&
            Gdiplus::GetImageEncodersSize(&encoderCount, &encoderBytes) == Gdiplus::Ok && encoderBytes > 0) {
          std::vector<unsigned char> encoderBuffer(encoderBytes);
          auto* encoders = reinterpret_cast<Gdiplus::ImageCodecInfo*>(encoderBuffer.data());
          if (Gdiplus::GetImageEncoders(encoderCount, encoderBytes, encoders) == Gdiplus::Ok) {
            CLSID jpegEncoder{};
            bool foundJpeg = false;
            for (UINT encoderIndex = 0; encoderIndex < encoderCount; ++encoderIndex) {
              if (std::wcscmp(encoders[encoderIndex].MimeType, L"image/jpeg") == 0) {
                jpegEncoder = encoders[encoderIndex].Clsid; foundJpeg = true; break;
              }
            }
            if (foundJpeg) {
              ULONG quality = 100;
              Gdiplus::EncoderParameters parameters{};
              parameters.Count = 1;
              parameters.Parameter[0].Guid = Gdiplus::EncoderQuality;
              parameters.Parameter[0].Type = Gdiplus::EncoderParameterValueTypeLong;
              parameters.Parameter[0].NumberOfValues = 1;
              parameters.Parameter[0].Value = &quality;
              if (raster.Save(imageStream, &jpegEncoder, &parameters) == Gdiplus::Ok) {
                STATSTG streamStat{};
                HGLOBAL imageGlobal = nullptr;
                if (imageStream->Stat(&streamStat, STATFLAG_NONAME) == S_OK &&
                    streamStat.cbSize.QuadPart > 0 && streamStat.cbSize.QuadPart <= 0xFFFFFFFFULL &&
                    GetHGlobalFromStream(imageStream, &imageGlobal) == S_OK && imageGlobal) {
                  const auto* imageData = static_cast<const unsigned char*>(GlobalLock(imageGlobal));
                  if (imageData) {
                    MemoryImageContext imageContext{imageData, static_cast<unsigned long>(streamStat.cbSize.QuadPart)};
                    FPDF_FILEACCESS imageAccess{imageContext.length, readMemoryImageBlock, &imageContext};
                    FPDF_PAGE outputPage = pdf.PageNew(output, index, pageWidth, pageHeight);
                    FPDF_PAGEOBJECT imageObject = outputPage ? pdf.PageObjNewImageObj(output) : nullptr;
                    const int imageLoaded = imageObject && pdf.ImageLoadJpegInline(nullptr, 0, imageObject, &imageAccess);
                    const int imagePlaced = imageLoaded && pdf.ImageSetMatrix(imageObject, pageWidth, 0, 0, pageHeight, 0, 0);
                    if (imagePlaced) {
                      pdf.PageInsertObject(outputPage, imageObject);
                      imageEmbedded = pdf.PageGenerateContent(outputPage) != 0;
                    } else if (imageObject) {
                      pdf.PageObjDestroy(imageObject);
                    }
                    if (outputPage) pdf.ClosePage(outputPage);
                    GlobalUnlock(imageGlobal);
                  }
                }
              }
            }
          }
        }
      }
      if (imageStream) imageStream->Release();
      if (gdiplusStarted) Gdiplus::GdiplusShutdown(gdiplusToken);
      if (!imageEmbedded) {
        fail("REDACTION_JPEG_ENCODING_OR_EMBED_FAILED");
        success = false;
      }
      if (!success) fail("REDACTION_IMAGE_EMBED_FAILED");
      pdf.BitmapDestroy(bitmap);
      pdf.ClosePage(sourcePage);
    }
    if (success && pdf.GetPageCount(output) != originalCount) { fail("REDACTION_PAGE_COUNT_MISMATCH"); success = false; }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* outputFile = nullptr;
    // Never overwrite or remove an existing file, including a source alias.
    if (success) fopen_s(&outputFile, outputPath.c_str(), "wbx");
    const bool createdOutput = outputFile != nullptr;
    if (success && !outputFile) { fail("OUTPUT_CREATE_FAILED"); success = false; }
    bool saved = false;
    if (success) {
      FileWriterContext writer{{1, writePdfBlock}, outputFile, false};
      const int result = pdf.SaveAsCopy(output, &writer.interface, 0);
      const int flushed = std::fflush(outputFile);
      const int closed = std::fclose(outputFile);
      saved = result && !writer.failed && flushed == 0 && closed == 0;
      if (!saved) fail("PDF_SAVE_FAILED");
    }
    pdf.CloseDocument(output);
    pdf.CloseDocument(document);
    // Audit the actual serialized output, not merely the in-memory page.
    if (saved) {
      FPDF_DOCUMENT reopened = pdf.LoadDocument(outputPath.c_str(), nullptr);
      FPDF_PAGE auditedPage = reopened && pdf.GetPageCount(reopened) == originalCount
        ? pdf.LoadPage(reopened, (int)pageIndex) : nullptr;
      FPDF_TEXTPAGE auditedText = auditedPage ? pdf.TextLoadPage(auditedPage) : nullptr;
      FPDF_PAGEOBJECT auditedObject = auditedPage && countObjects(auditedPage) == 1
        ? getObject(auditedPage, 0) : nullptr;
      // FPDF_PAGEOBJ_IMAGE = 3. The selected page must have only one image,
      // no searchable characters, no annotations, and no document attachments.
      const bool auditPassed = reopened && auditedPage && auditedText && auditedObject &&
        getType(auditedObject) == 3 && pdf.TextCountChars(auditedText) == 0 &&
        countAnnotations(auditedPage) == 0 && countAttachments(reopened) == 0;
      if (auditedText) pdf.TextClosePage(auditedText);
      if (auditedPage) pdf.ClosePage(auditedPage);
      if (reopened) pdf.CloseDocument(reopened);
      if (!auditPassed) { fail("REDACTION_OUTPUT_STRUCTURE_AUDIT_FAILED"); saved = false; }
    }
    pdf.DestroyLibrary();
    if (!saved) { if (createdOutput) std::remove(outputPath.c_str()); return 18; }
    std::cout << "{\"saved\":true,\"redaction\":\"rasterized-page\",\"pageIndex\":" << pageIndex
      << ",\"pageCount\":" << originalCount << ",\"dpi\":144,\"structureAuditPassed\":true}" << std::endl;
    return 0;
  }

  if (command == L"whiteout-rect" && argc >= 9) {
    wchar_t* ends[5] = {};
    const long pageIndex = wcstol(argv[4], &ends[0], 10);
    const double x = wcstod(argv[5], &ends[1]);
    const double y = wcstod(argv[6], &ends[2]);
    const double width = wcstod(argv[7], &ends[3]);
    const double height = wcstod(argv[8], &ends[4]);
    for (int i = 0; i < 5; ++i) if (!ends[i] || *ends[i] != L'\0') {
      fail("INVALID_WHITEOUT_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 33;
    }
    if (pageIndex < 0 || pageIndex >= pdf.GetPageCount(document) ||
        !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) || !std::isfinite(height) ||
        std::abs(x) > 100000 || std::abs(y) > 100000 || width <= 0 || height <= 0 ||
        width > 100000 || height > 100000) {
      fail("INVALID_WHITEOUT_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 33;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    FPDF_PAGEOBJECT rectangle = pdf.PathNew((float)x, (float)y);
    if (!rectangle || !pdf.PathLineTo(rectangle, (float)(x + width), (float)y) ||
        !pdf.PathLineTo(rectangle, (float)(x + width), (float)(y + height)) ||
        !pdf.PathLineTo(rectangle, (float)x, (float)(y + height)) ||
        !pdf.PathClose(rectangle) || !pdf.PageObjSetFillColor(rectangle, 255, 255, 255, 255) ||
        !pdf.PathSetDrawMode(rectangle, 1, 0)) {
      if (rectangle) pdf.PageObjDestroy(rectangle);
      fail("WHITEOUT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 34;
    }
    pdf.PageInsertObject(page, rectangle);
    if (!pdf.PageGenerateContent(page)) {
      fail("PAGE_CONTENT_GENERATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 17;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"page\":" << pageIndex << ",\"visualOnly\":true}" << std::endl;
    return 0;
  }

  if (command == L"insert-jpeg" && argc >= 10) {
    wchar_t* ends[6] = {};
    const long pageIndex = wcstol(argv[4], &ends[0], 10);
    const double x = wcstod(argv[6], &ends[1]);
    const double y = wcstod(argv[7], &ends[2]);
    const double width = wcstod(argv[8], &ends[3]);
    const double height = wcstod(argv[9], &ends[4]);
    for (int i = 0; i < 5; ++i) if (!ends[i] || *ends[i] != L'\0') {
      fail("INVALID_IMAGE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 35;
    }
    if (pageIndex < 0 || pageIndex >= pdf.GetPageCount(document) ||
        !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) || !std::isfinite(height) ||
        std::abs(x) > 100000 || std::abs(y) > 100000 || width <= 0 || height <= 0 ||
        width > 100000 || height > 100000) {
      fail("INVALID_IMAGE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 35;
    }
    const std::string imagePath = toUtf8(argv[5]);
    FILE* imageFile = nullptr;
    fopen_s(&imageFile, imagePath.c_str(), "rb");
    if (!imageFile) { fail("IMAGE_OPEN_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 36; }
    if (std::fseek(imageFile, 0, SEEK_END) != 0) {
      std::fclose(imageFile); fail("IMAGE_READ_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 36;
    }
    const long imageLength = std::ftell(imageFile);
    if (imageLength <= 0 || static_cast<unsigned long long>(imageLength) > 0xFFFFFFFFULL) {
      std::fclose(imageFile); fail("IMAGE_SIZE_UNSUPPORTED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 36;
    }
    ImageFileContext imageContext{imageFile};
    FPDF_FILEACCESS access{static_cast<unsigned long>(imageLength), readImageBlock, &imageContext};
    FPDF_PAGE page = pdf.LoadPage(document, static_cast<int>(pageIndex));
    FPDF_PAGEOBJECT image = page ? pdf.PageObjNewImageObj(document) : nullptr;
    const int loaded = image && pdf.ImageLoadJpegInline(nullptr, 0, image, &access);
    const int positioned = loaded && pdf.ImageSetMatrix(image, width, 0, 0, height, x, y);
    if (positioned) pdf.PageInsertObject(page, image);
    const int generated = positioned && pdf.PageGenerateContent(page);
    std::fclose(imageFile);
    if (!generated) {
      if (image) pdf.PageObjDestroy(image);
      if (page) pdf.ClosePage(page);
      fail("JPEG_INSERT_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 37;
    }
    FILE* output = nullptr;
    const std::string outputPath = toUtf8(argv[3]);
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"page\":" << pageIndex << ",\"imageEmbedded\":true}" << std::endl;
    return 0;
  }

  if ((command == L"draw-rect" || command == L"draw-ellipse") && argc >= 13) {
    wchar_t* ends[8] = {};
    const long pageIndex = wcstol(argv[4], &ends[0], 10);
    const double x = wcstod(argv[5], &ends[1]);
    const double y = wcstod(argv[6], &ends[2]);
    const double width = wcstod(argv[7], &ends[3]);
    const double height = wcstod(argv[8], &ends[4]);
    const double strokeWidth = wcstod(argv[9], &ends[5]);
    const long red = wcstol(argv[10], &ends[6], 10);
    const long green = wcstol(argv[11], &ends[7], 10);
    wchar_t* blueEnd = nullptr;
    const long blue = wcstol(argv[12], &blueEnd, 10);
    for (int i = 0; i < 8; ++i) if (!ends[i] || *ends[i] != L'\0') {
      fail("INVALID_DRAW_SHAPE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 38;
    }
    if (!blueEnd || *blueEnd != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document) ||
        !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) || !std::isfinite(height) ||
        !std::isfinite(strokeWidth) || width <= 0 || height <= 0 || width > 100000 || height > 100000 ||
        std::abs(x) > 100000 || std::abs(y) > 100000 || strokeWidth < 0.1 || strokeWidth > 100 ||
        red < 0 || red > 255 || green < 0 || green > 255 || blue < 0 || blue > 255) {
      fail("INVALID_DRAW_SHAPE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 38;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    FPDF_PAGEOBJECT shape = pdf.PathNew((float)x, (float)y);
    bool pathOk = shape != nullptr;
    if (pathOk && command == L"draw-rect") {
      pathOk = pdf.PathLineTo(shape, (float)(x + width), (float)y) &&
        pdf.PathLineTo(shape, (float)(x + width), (float)(y + height)) &&
        pdf.PathLineTo(shape, (float)x, (float)(y + height)) && pdf.PathClose(shape);
    } else if (pathOk) {
      const double pi = 3.14159265358979323846;
      const double cx = x + width / 2.0, cy = y + height / 2.0;
      for (int point = 1; point <= 48 && pathOk; ++point) {
        const double angle = (2.0 * pi * point) / 48.0;
        pathOk = pdf.PathLineTo(shape, (float)(cx + (width / 2.0) * std::cos(angle)),
          (float)(cy + (height / 2.0) * std::sin(angle)));
      }
      if (pathOk) pathOk = pdf.PathClose(shape);
    }
    if (!pathOk || !pdf.PageObjSetStrokeColor(shape, (unsigned int)red, (unsigned int)green, (unsigned int)blue, 255) ||
        !pdf.PageObjSetStrokeWidth(shape, (float)strokeWidth) || !pdf.PathSetDrawMode(shape, 0, 1)) {
      if (shape) pdf.PageObjDestroy(shape);
      fail("DRAW_SHAPE_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 39;
    }
    pdf.PageInsertObject(page, shape);
    if (!pdf.PageGenerateContent(page)) {
      fail("PAGE_CONTENT_GENERATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 17;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << R"({"saved":true,"page":)" << pageIndex << R"(,"shape":")" << (command == L"draw-rect" ? "rectangle" : "ellipse") << R"("})" << std::endl;
    return 0;
  }

  if (command == L"draw-freehand") {
    if (argc < 13 || (argc % 2) == 0) {
      fail("INVALID_FREEHAND_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 41;
    }
    wchar_t* pageEnd = nullptr;
    wchar_t* widthEnd = nullptr;
    wchar_t* redEnd = nullptr;
    wchar_t* greenEnd = nullptr;
    wchar_t* blueEnd = nullptr;
    const long pageIndex = wcstol(argv[4], &pageEnd, 10);
    const double strokeWidth = wcstod(argv[5], &widthEnd);
    const long red = wcstol(argv[6], &redEnd, 10);
    const long green = wcstol(argv[7], &greenEnd, 10);
    const long blue = wcstol(argv[8], &blueEnd, 10);
    const int pointCount = (argc - 9) / 2;
    if (!pageEnd || *pageEnd != L'\0' || !widthEnd || *widthEnd != L'\0' ||
        !redEnd || *redEnd != L'\0' || !greenEnd || *greenEnd != L'\0' ||
        !blueEnd || *blueEnd != L'\0' || pointCount < 2 || pointCount > 500 ||
        pageIndex < 0 || pageIndex >= pdf.GetPageCount(document) ||
        !std::isfinite(strokeWidth) || strokeWidth < 0.1 || strokeWidth > 100 ||
        red < 0 || red > 255 || green < 0 || green > 255 || blue < 0 || blue > 255) {
      fail("INVALID_FREEHAND_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 41;
    }
    std::vector<float> coordinates;
    coordinates.reserve((size_t)pointCount * 2);
    for (int point = 0; point < pointCount; ++point) {
      wchar_t* xEnd = nullptr;
      wchar_t* yEnd = nullptr;
      const double x = wcstod(argv[9 + point * 2], &xEnd);
      const double y = wcstod(argv[10 + point * 2], &yEnd);
      if (!xEnd || *xEnd != L'\0' || !yEnd || *yEnd != L'\0' ||
          !std::isfinite(x) || !std::isfinite(y) || std::abs(x) > 100000 || std::abs(y) > 100000) {
        fail("INVALID_FREEHAND_POINT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 42;
      }
      if (coordinates.empty() || x != coordinates[coordinates.size() - 2] || y != coordinates.back()) {
        coordinates.push_back((float)x);
        coordinates.push_back((float)y);
      }
    }
    if (coordinates.size() < 4) {
      fail("FREEHAND_NEEDS_TWO_DISTINCT_POINTS"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 43;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    FPDF_PAGEOBJECT stroke = pdf.PathNew(coordinates[0], coordinates[1]);
    bool pathOk = stroke != nullptr;
    for (size_t i = 2; i + 1 < coordinates.size() && pathOk; i += 2) {
      pathOk = pdf.PathLineTo(stroke, coordinates[i], coordinates[i + 1]);
    }
    if (!pathOk || !pdf.PageObjSetStrokeColor(stroke, (unsigned int)red, (unsigned int)green, (unsigned int)blue, 255) ||
        !pdf.PageObjSetStrokeWidth(stroke, (float)strokeWidth) || !pdf.PathSetDrawMode(stroke, 0, 1)) {
      if (stroke) pdf.PageObjDestroy(stroke);
      fail("FREEHAND_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 44;
    }
    pdf.PageInsertObject(page, stroke);
    if (!pdf.PageGenerateContent(page)) {
      fail("PAGE_CONTENT_GENERATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 17;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); fail("OUTPUT_CREATE_FAILED"); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"page\":" << pageIndex << ",\"points\":" << (coordinates.size() / 2) << "}" << std::endl;
    return 0;
  }

  if (command == L"draw-line" && argc >= 13) {
    wchar_t* ends[8] = {};
    const long pageIndex = wcstol(argv[4], &ends[0], 10);
    const double x1 = wcstod(argv[5], &ends[1]);
    const double y1 = wcstod(argv[6], &ends[2]);
    const double x2 = wcstod(argv[7], &ends[3]);
    const double y2 = wcstod(argv[8], &ends[4]);
    const double width = wcstod(argv[9], &ends[5]);
    const long red = wcstol(argv[10], &ends[6], 10);
    const long green = wcstol(argv[11], &ends[7], 10);
    wchar_t* blueEnd = nullptr;
    const long blue = wcstol(argv[12], &blueEnd, 10);
    for (int i = 0; i < 8; ++i) if (!ends[i] || *ends[i] != L'\0') {
      fail("INVALID_DRAW_LINE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 31;
    }
    if (!blueEnd || *blueEnd != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document) ||
        !std::isfinite(x1) || !std::isfinite(y1) || !std::isfinite(x2) || !std::isfinite(y2) ||
        !std::isfinite(width) || width < 0.1 || width > 100 || red < 0 || red > 255 ||
        green < 0 || green > 255 || blue < 0 || blue > 255 || (x1 == x2 && y1 == y2)) {
      fail("INVALID_DRAW_LINE_ARGUMENT"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 31;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    FPDF_PAGEOBJECT line = pdf.PathNew((float)x1, (float)y1);
    if (!line || !pdf.PathLineTo(line, (float)x2, (float)y2) ||
        !pdf.PageObjSetStrokeColor(line, (unsigned int)red, (unsigned int)green, (unsigned int)blue, 255) ||
        !pdf.PageObjSetStrokeWidth(line, (float)width) || !pdf.PathSetDrawMode(line, 0, 1)) {
      if (line) pdf.PageObjDestroy(line);
      fail("DRAW_LINE_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 32;
    }
    pdf.PageInsertObject(page, line);
    if (!pdf.PageGenerateContent(page)) {
      fail("PAGE_CONTENT_GENERATION_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 17;
    }
    const std::string outputPath = toUtf8(argv[3]);
    FILE* output = nullptr;
    fopen_s(&output, outputPath.c_str(), "wb");
    if (!output) { fail("OUTPUT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8; }
    FileWriterContext writer{{1, writePdfBlock}, output, false};
    const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
    const int flushed = std::fflush(output);
    const int closed = std::fclose(output);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    if (!saved || writer.failed || flushed != 0 || closed != 0) {
      std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
    }
    std::cout << "{\"saved\":true,\"page\":" << pageIndex << "}" << std::endl;
    return 0;
  }

  if ((command == L"rotate" && argc >= 6) || (command == L"rotation" && argc >= 4)) {
    const bool writeRotation = command == L"rotate";
    wchar_t* pageEnd = nullptr;
    const long pageIndex = wcstol(argv[writeRotation ? 4 : 3], &pageEnd, 10);
    if (!pageEnd || *pageEnd != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
      fail("PAGE_OUT_OF_RANGE"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 4;
    }
    FPDF_PAGE page = pdf.LoadPage(document, (int)pageIndex);
    if (!page) { fail("PAGE_LOAD_FAILED"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 5; }
    if (writeRotation) {
      wchar_t* rotationEnd = nullptr;
      const long rotation = wcstol(argv[5], &rotationEnd, 10);
      if (!rotationEnd || *rotationEnd != L'\0' || rotation < 0 || rotation > 3) {
        fail("ROTATION_MUST_BE_0_TO_3"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 19;
      }
      pdf.PageSetRotation(page, (int)rotation);
      const std::string outputPath = toUtf8(argv[3]);
      FILE* output = nullptr;
      fopen_s(&output, outputPath.c_str(), "wb");
      if (!output) { fail("OUTPUT_CREATE_FAILED"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 8; }
      FileWriterContext writer{{1, writePdfBlock}, output, false};
      const int saved = pdf.SaveAsCopy(document, &writer.interface, 0);
      const int flushed = std::fflush(output);
      const int closed = std::fclose(output);
      pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
      if (!saved || writer.failed || flushed != 0 || closed != 0) {
        std::remove(outputPath.c_str()); fail("PDF_SAVE_FAILED"); return 18;
      }
      std::cout << "{\"saved\":true,\"page\":" << pageIndex << ",\"rotation\":" << rotation << "}" << std::endl;
      return 0;
    }
    const int rotation = pdf.PageGetRotation(page);
    pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary();
    std::cout << "{\"page\":" << pageIndex << ",\"rotation\":" << rotation << "}" << std::endl;
    return 0;
  }

  if (command == L"info") {
    const int pageCount = pdf.GetPageCount(document);
    PROCESS_MEMORY_COUNTERS_EX memory{};
    memory.cb = sizeof(memory);
    const BOOL measured = GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&memory), sizeof(memory));
    std::cout << "{\"pageCount\":" << pageCount
      << ",\"memoryMeasured\":" << (measured ? "true" : "false")
      << ",\"workingSetBytes\":" << (measured ? memory.WorkingSetSize : 0)
      << ",\"peakWorkingSetBytes\":" << (measured ? memory.PeakWorkingSetSize : 0)
      << ",\"privateBytes\":" << (measured ? memory.PrivateUsage : 0) << "}" << std::endl;
    pdf.CloseDocument(document); pdf.DestroyLibrary(); return 0;
  }

  if (command == L"text" && argc >= 4) {
    wchar_t* end = nullptr;
    const long pageIndex = wcstol(argv[3], &end, 10);
    if (!end || *end != L'\0' || pageIndex < 0 || pageIndex >= pdf.GetPageCount(document)) {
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
    const double pageWidth = pdf.GetPageWidthF(page), pageHeight = pdf.GetPageHeightF(page);
    if (!std::isfinite(pageWidth) || !std::isfinite(pageHeight) || pageWidth < 1 || pageHeight < 1 || pageWidth > 8000000.0 || pageHeight > 8000000.0) {
      fail("PAGE_DIMENSIONS_UNSUPPORTED_MAX_8MP"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 6;
    }
    double scale = 1.0;
    if (argc > 5) {
      wchar_t* dpiEnd = nullptr;
      const long dpi = wcstol(argv[5], &dpiEnd, 10);
      if (argc != 6 || !dpiEnd || *dpiEnd != L'\0' || dpi < 72 || dpi > 300) {
        fail("INVALID_RENDER_DPI"); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 6;
      }
      scale = std::min(dpi / 72.0, std::sqrt(8000000.0 / (pageWidth * pageHeight)));
    }
    // The preview and OCR share the same raster budget. Keep page-space
    // dimensions unchanged so that annotations still use PDF points.
    scale = std::min(scale, std::sqrt(8000000.0 / (pageWidth * pageHeight)));
    scale = std::min(scale, 8192.0 / std::max(pageWidth, pageHeight));
    const int width = std::max(1, (int)std::floor(pageWidth * scale));
    const int height = std::max(1, (int)std::floor(pageHeight * scale));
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
    PROCESS_MEMORY_COUNTERS_EX renderMemory{};
    renderMemory.cb = sizeof(renderMemory);
    const BOOL renderMemoryMeasured = GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&renderMemory), sizeof(renderMemory));
    std::cout << "{\"page\":" << pageIndex << ",\"width\":" << width << ",\"height\":" << height
      << ",\"widthPoints\":" << pdf.GetPageWidthF(page) << ",\"heightPoints\":" << pdf.GetPageHeightF(page)
      << ",\"format\":\"ppm\",\"memoryMeasured\":" << (renderMemoryMeasured ? "true" : "false")
      << ",\"peakWorkingSetBytes\":" << (renderMemoryMeasured ? renderMemory.PeakWorkingSetSize : 0)
      << ",\"privateBytes\":" << (renderMemoryMeasured ? renderMemory.PrivateUsage : 0) << "}" << std::endl;
    pdf.BitmapDestroy(bitmap); pdf.ClosePage(page); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 0;
  }
  fail("UNKNOWN_COMMAND"); pdf.CloseDocument(document); pdf.DestroyLibrary(); return 10;
}
