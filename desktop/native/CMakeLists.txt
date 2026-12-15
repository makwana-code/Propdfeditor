cmake_minimum_required(VERSION 3.24)
project(propdf_native LANGUAGES CXX)

if(NOT WIN32 OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "ProPDF native engine currently supports Windows x64 only.")
endif()

# The pinned NuGet package ships the PDFium runtime DLL, not its C headers or
# import library. The host resolves the stable C API dynamically at runtime.
set(PDFIUM_PACKAGE "${CMAKE_CURRENT_LIST_DIR}/vendor/bblanchon.PDFium.Win32")
set(PDFIUM_DLL "${PDFIUM_PACKAGE}/runtimes/win-x64/native/pdfium.dll" CACHE FILEPATH "PDFium Windows x64 runtime DLL (custom validated builds allowed)")
if(NOT EXISTS "${PDFIUM_DLL}")
  message(FATAL_ERROR "PDFium x64 runtime DLL was not found at: ${PDFIUM_DLL}")
endif()

add_executable(propdf-native main.cpp)
target_compile_features(propdf-native PRIVATE cxx_std_17)
target_compile_definitions(propdf-native PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX)
add_custom_command(TARGET propdf-native POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different
    "${PDFIUM_DLL}" "$<TARGET_FILE_DIR:propdf-native>/pdfium.dll")
