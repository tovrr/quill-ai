package ai.quill.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Small native helpers for the Quill web app running in this shell.
 *
 * open(url): opens a page of the Quill site in the system browser. Google refuses sign-in in a
 * WebView, so Google sign-in starts there and comes back through the ai.quill.app://auth deep
 * link (src/lib/mobile-auth.ts). Only URLs on the app's own server are accepted, so a page
 * cannot use this to open arbitrary sites.
 *
 * reload(): loads the Quill site again; used by the offline page (www/error.html).
 */
@CapacitorPlugin(name = "QuillBrowser")
public class QuillBrowserPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        String server = getBridge().getServerUrl();
        if (url == null || server == null || !sameOrigin(Uri.parse(url), Uri.parse(server))) {
            call.reject("URL not allowed");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No browser available");
        }
    }

    @PluginMethod
    public void reload(PluginCall call) {
        getBridge().reload();
        call.resolve();
    }

    static boolean sameOrigin(Uri a, Uri b) {
        return "https".equals(a.getScheme())
            && "https".equals(b.getScheme())
            && a.getHost() != null
            && a.getHost().equalsIgnoreCase(b.getHost())
            && a.getPort() == b.getPort()
            && a.getUserInfo() == null;
    }
}
