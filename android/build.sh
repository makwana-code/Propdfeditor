#!/usr/bin/env bash
set -euo pipefail
sdk="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
tools="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
if [[ ! -f "$jar" || ! -x "$tools/d8" ]]; then sdkmanager 'platforms;android-35' 'build-tools;35.0.0'; fi
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out"/{res/drawable-nodpi,classes,dex} output
node android/prepare.mjs
node mobile-editor/scripts/copy-ocr-assets.mjs
node_modules/.bin/vite build mobile-editor --target chrome110
mkdir -p "$out/assets"
cp -r mobile-editor/dist/. "$out/assets/"
# Only the LSTM runtime is requested by nativeOcrWorker.
find "$out/assets/tesseract/core" -type f ! -name 'tesseract-core-lstm.wasm*' -delete
python3 - "$out" <<'PY'
from PIL import Image, ImageOps
import sys
img=Image.open('frontend/public/propdf-brand-transparent.webp').convert('RGBA')
assert img.size==(640,139)
icon=ImageOps.pad(img.crop((0,0,174,139)),(224,224))
ImageOps.expand(icon,16).save(sys.argv[1]+'/res/drawable-nodpi/icon.png')
PY
"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link -I "$jar" --manifest android/AndroidManifest.xml -o "$out/base.apk" "$out/res.zip"
javac --release 8 -classpath "$jar" -d "$out/classes" android/MainActivity.java
"$tools/d8" --min-api 26 --lib "$jar" --output "$out/dex" "$out"/classes/com/makwanacode/propdf/*.class
cp "$out/dex/classes.dex" "$out/"
(cd "$out" && zip -q -r base.apk assets classes.dex)
"$tools/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
# Preview builds use a fresh certificate, never uploaded or committed.
export PREVIEW_STORE_PASS=$(openssl rand -hex 24)
keytool -genkeypair -keystore "$out/preview.p12" -storetype PKCS12 -alias propdf -storepass:env PREVIEW_STORE_PASS -keyalg RSA -keysize 3072 -validity 3650 -dname 'CN=ProPDF Studio Android Preview'
apk=output/ProPDF-Studio-Android-1.0.apk
"$tools/apksigner" sign --ks "$out/preview.p12" --ks-pass env:PREVIEW_STORE_PASS --out "$apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$apk"
"$tools/zipalign" -c 4 "$apk"
"$tools/aapt" dump badging "$apk" | sed -n '1,15p'
python3 - "$apk" <<'PY'
import sys,zipfile,gzip
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 for path in ['AndroidManifest.xml','classes.dex','assets/index.html','assets/mobile.js','assets/tesseract/worker.min.js','assets/tesseract/core/tesseract-core-lstm.wasm.js']:
  assert z.getinfo(path).file_size>80
 for lang in ['eng','hin','guj']:
  assert len(gzip.decompress(z.read('assets/tesseract/lang/'+lang+'.traineddata.gz')))>100000
 assert z.read('assets/tesseract/core/tesseract-core-lstm.wasm')[:4]==b'\0asm'
 assert any('pdf.worker' in p for p in z.namelist())
PY
sha256sum "$apk"
