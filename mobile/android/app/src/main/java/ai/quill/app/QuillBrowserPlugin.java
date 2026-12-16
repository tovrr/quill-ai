package ai.quill.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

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
        if (!isAllowedUrl(url, server)) {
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

    /**
     * The only thing stopping a page from opening any URL through this plugin: the URL must be
     * https, on the app's own server (same host and port), with no user info. Pure Java (no
     * android.net.Uri) so it runs in local unit tests (QuillBrowserPluginTest).
     */
    static boolean isAllowedUrl(String url, String server) {
        if (url == null || server == null) return false;
        URI target;
        URI own;
        try {
            target = new URI(url);
            own = new URI(server);
        } catch (URISyntaxException e) {
            return false;
        }
        String host = target.getHost();
        return "https".equalsIgnoreCase(target.getScheme())
            && "https".equalsIgnoreCase(own.getScheme())
            && host != null
            && own.getHost() != null
            && host.toLowerCase(Locale.ROOT).equals(own.getHost().toLowerCase(Locale.ROOT))
            && effectivePort(target) == effectivePort(own)
            && target.getRawUserInfo() == null;
    }

    private static int effectivePort(URI uri) {
        return uri.getPort() == -1 ? 443 : uri.getPort();
    }
}
