package app.micuadrante;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/** Muestra la app web incluida en assets/www, sin conexión, e importa PDFs compartidos. */
public class MainActivity extends Activity {
    private static final String INICIO = "https://appassets.androidplatform.net/assets/www/index.html";
    private static final int ELEGIR_PDF = 1;
    private static final int PERMISO_CAMARA = 2;
    private PermissionRequest peticionCamara;
    private WebView web;
    private ValueCallback<Uri[]> callbackFichero;
    private final ArrayList<Uri> pendientes = new ArrayList<>();
    private boolean cargada = false;

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if ("appassets.androidplatform.net".equals(r.getUrl().getHost())) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()));
                return true;
            }
            @Override
            public void onPageFinished(WebView v, String url) {
                cargada = true;
                enviarPendientes();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (callbackFichero != null) callbackFichero.onReceiveValue(null);
                callbackFichero = cb;
                boolean imagen = false;
                for (String t : p.getAcceptTypes()) if (t != null && t.startsWith("image")) imagen = true;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(imagen ? "image/*" : "application/pdf");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, !imagen);
                startActivityForResult(i, ELEGIR_PDF);
                return true;
            }

            // Cámara para leer el cuadrante de la pantalla del ordenador (getUserMedia)
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                boolean video = false;
                for (String x : r.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x)) video = true;
                if (!video) { r.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    peticionCamara = r;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, PERMISO_CAMARA);
                }
            }
        });
        setContentView(web);
        recogerIntent(getIntent());
        if (estado != null) web.restoreState(estado); else web.loadUrl(INICIO);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        recogerIntent(intent);
        enviarPendientes();
    }

    private void recogerIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String a = intent.getAction();
        if (Intent.ACTION_SEND.equals(a)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) pendientes.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(a)) {
            ArrayList<Uri> l = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) pendientes.addAll(l);
        } else if (Intent.ACTION_VIEW.equals(a) && intent.getData() != null) {
            pendientes.add(intent.getData());
        }
        intent.setAction(null);
    }

    private void enviarPendientes() {
        if (!cargada || pendientes.isEmpty()) return;
        for (Uri u : pendientes) {
            try (InputStream in = getContentResolver().openInputStream(u)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] b = new byte[16384]; int n;
                while ((n = in.read(b)) > 0) out.write(b, 0, n);
                String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                web.evaluateJavascript("window.importarPdfBase64 && window.importarPdfBase64('" + b64 + "')", null);
            } catch (Exception e) {
                web.evaluateJavascript("window.avisoNativo && window.avisoNativo('No se ha podido abrir el PDF')", null);
            }
        }
        pendientes.clear();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req != ELEGIR_PDF || callbackFichero == null) { super.onActivityResult(req, res, data); return; }
        Uri[] r = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                r = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < r.length; i++) r[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) r = new Uri[]{data.getData()};
        }
        callbackFichero.onReceiveValue(r);
        callbackFichero = null;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] permisos, int[] res) {
        if (req != PERMISO_CAMARA || peticionCamara == null) return;
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) peticionCamara.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else peticionCamara.deny();
        peticionCamara = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    @Override
    public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
}
