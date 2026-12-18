package com.makwanacode.propdf;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final int OPEN = 42, SAVE = 43;
    private static final String HOST = "appassets.androidplatform.net";
    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private final Export export = new Export();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xfff0f4fa);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0xff081d3b);
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 35) {
            // A WebView can draw behind its own padding. Constrain its parent instead.
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets b = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(b.left,b.top,b.right,b.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        frame.requestApplyInsets();
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String path = u.getPath();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getAuthority()) && "GET".equals(r.getMethod())
                        && path != null && path.matches("/[a-zA-Z0-9_./+@-]+") && !path.contains("..")) {
                    try {
                        String type = mime(path);
                        InputStream stream = getAssets().open(path.substring(1));
                        Map<String,String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options","nosniff");
                        headers.put("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
                          + "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data: blob:; "
                          + "worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; "
                          + "frame-src 'none'; base-uri 'none'; form-action 'none'");
                        return new WebResourceResponse(type, type.startsWith("text/") ? "UTF-8" : null, 200,"OK",headers,stream);
                    } catch (IOException missing) { /* local resources only */ }
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Unavailable",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                String accept = Arrays.toString(params.getAcceptTypes());
                String type = accept.contains("pdf") ? "application/pdf" : accept.contains("image/") ? "image/*" : "*/*";
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type)
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(intent, OPEN); }
                catch (ActivityNotFoundException e) {
                    chooser.onReceiveValue(null);
                    chooser = null;
                    Toast.makeText(MainActivity.this,"Android file picker unavailable",Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.addJavascriptInterface(export, "ProPDFStorage");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private static String mime(String path) {
        if (path.endsWith(".js") || path.endsWith(".mjs")) return "text/javascript";
        if (path.endsWith(".wasm")) return "application/wasm";
        if (path.endsWith(".gz")) return "application/octet-stream";
        if (path.endsWith(".webp")) return "image/webp";
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(path));
        return type == null ? "application/octet-stream" : type;
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        boolean ok = result==RESULT_OK && data!=null;
        if (request==OPEN && chooser!=null) {
            List<Uri> selected = new ArrayList<>();
            if (ok && data.getClipData()!=null) {
                ClipData clip = data.getClipData();
                for(int i=0;i<clip.getItemCount();i++) selected.add(clip.getItemAt(i).getUri());
            } else if (ok && data.getData()!=null) selected.add(data.getData());
            selected.removeIf(u -> u==null || !"content".equals(u.getScheme()));
            chooser.onReceiveValue(selected.isEmpty() ? null : selected.toArray(new Uri[0]));
            chooser = null;
        } else if (request==SAVE) {
            Uri destination = ok ? data.getData() : null;
            if (destination==null || !"content".equals(destination.getScheme())) export.complete("cancelled");
            else new Thread(() -> export.writeTo(destination),"ProPDF-export").start();
        }
    }

    // Only the system picker chooses a destination. Never accept a path or URI from JavaScript.
    public final class Export {
        private File temp;
        private OutputStream output;
        private long expected, count;
        private boolean waiting;
        @JavascriptInterface public synchronized boolean begin(long size) {
            if (temp!=null || size<=0 || size>Integer.MAX_VALUE) return false;
            try {
                temp = File.createTempFile("document-", ".part", getCacheDir());
                output = new BufferedOutputStream(new FileOutputStream(temp));
                expected = size; count = 0;
                return true;
            } catch (IOException e) { clear(); return false; }
        }
        @JavascriptInterface public synchronized boolean append(String encoded) {
            if (output==null || encoded==null || encoded.length()>262144) return false;
            try {
                byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
                if (count+bytes.length>expected) return false;
                output.write(bytes); count+=bytes.length;
                return true;
            } catch (Exception e) { clear(); return false; }
        }
        @JavascriptInterface public synchronized void cancel() { if (!waiting) clear(); }
        @JavascriptInterface public synchronized boolean save(String suggested) {
            if (output==null || count!=expected || suggested==null) return false;
            try { output.close(); output=null; } catch(IOException e) { clear(); return false; }
            if (temp.length()!=expected) { clear(); return false; }
            String name = suggested.replaceAll("[\\p{Cntrl}\\\\/:*?\"<>|]","_");
            String extension = MimeTypeMap.getFileExtensionFromUrl(Uri.encode(name)).toLowerCase(Locale.ROOT);
            String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime!=null ? mime : "application/octet-stream").putExtra(Intent.EXTRA_TITLE,name);
            waiting=true;
            runOnUiThread(() -> {
                try { startActivityForResult(picker,SAVE); }
                catch (RuntimeException e) { complete("failed"); }
            });
            return true;
        }
        synchronized void writeTo(Uri uri) {
            if (!waiting || temp==null) return;
            try (InputStream in = new FileInputStream(temp);
                 OutputStream dest = getContentResolver().openOutputStream(uri,"wt")) {
                if (dest==null) throw new IOException();
                byte[] buf = new byte[65536];
                long total=0;
                for(int n;(n=in.read(buf))!=-1;) {dest.write(buf,0,n);total+=n;}
                if(total!=expected) throw new IOException();
            } catch (Exception e) { complete("failed"); return; }
            complete("saved");
        }
        synchronized void clear() {
            try { if (output!=null) output.close(); } catch (IOException ignored) {}
            if (temp!=null) temp.delete();
            temp=null; output=null; waiting=false;
        }
        synchronized void complete(String result) {
            clear();
            runOnUiThread(() -> {
                if (!isDestroyed()) {
                    web.evaluateJavascript("window.proPdfFinish('"+result+"')", null);
                    Toast.makeText(MainActivity.this, "saved".equals(result) ? "File saved" :
                            "cancelled".equals(result) ? "Save cancelled" : "Could not write file", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("Boolean(document.querySelector('.studio-document-tab'))", open -> {
            if (!"true".equals(open)) finish();
            else new AlertDialog.Builder(this).setMessage("Close ProPDF Studio? Unsaved changes will be lost.")
                .setNegativeButton("Keep editing",null).setPositiveButton("Close",(d,id)->finish()).show();
        });
    }
    @Override protected void onDestroy() {
        if (chooser!=null) chooser.onReceiveValue(null);
        export.clear();
        web.removeJavascriptInterface("ProPDFStorage");
        web.destroy();
        super.onDestroy();
    }
}
