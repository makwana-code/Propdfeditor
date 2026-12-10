cmake_minimum_required(VERSION 3.24)
project(propdf_native LANGUAGES CXX)
if(NOT WIN32 OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "ProPDF native engine currently supports Windows x64 only.")
endif()
set(PDFIUM_ROOT "${CMAKE_CURRENT_LIST_DIR}/../vendor/bblanchon.PDFium.Win32/build/native")
add_executable(propdf-native main.cpp)
target_compile_features(propdf-native PRIVATE cxx_std_17)
target_include_directories(propdf-native PRIVATE "${PDFIUM_ROOT}/include")
target_link_libraries(propdf-native PRIVATE "${PDFIUM_ROOT}/lib/win-x64/pdfium.dll.lib")
add_custom_command(TARGET propdf-native POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different
    "${CMAKE_CURRENT_LIST_DIR}/../vendor/bblanchon.PDFium.Win32/runtimes/win-x64/native/pdfium.dll"
    "$<TARGET_FILE_DIR:propdf-native>/pdfium.dll")
