package dev.tapeplot.webviewshell;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** One full-screen system WebView that loads the URL the launching intent carries, open to remote debugging. */
public class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        WebView.setWebContentsDebuggingEnabled(true);
        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        view.setWebViewClient(new WebViewClient());
        setContentView(view);
        String url = getIntent().getDataString();
        view.loadUrl(url == null ? "about:blank" : url);
    }
}
