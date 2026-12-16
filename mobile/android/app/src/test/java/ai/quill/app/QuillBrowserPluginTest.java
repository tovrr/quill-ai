package ai.quill.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class QuillBrowserPluginTest {

    private static final String SERVER = "https://quill-ai-xi.vercel.app";

    @Test
    public void allowsPagesOfTheAppsOwnServer() {
        assertTrue(QuillBrowserPlugin.isAllowedUrl(SERVER + "/api/mobile/auth/start?state=a&challenge=b", SERVER));
        assertTrue(QuillBrowserPlugin.isAllowedUrl("https://QUILL-AI-XI.vercel.app/x", SERVER));
        assertTrue(QuillBrowserPlugin.isAllowedUrl("https://quill-ai-xi.vercel.app:443/x", SERVER));
    }

    @Test
    public void refusesAnotherHost() {
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://evil.example/x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://quill-ai-xi.vercel.app.evil.example/x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://evil.example/https://quill-ai-xi.vercel.app", SERVER));
    }

    @Test
    public void refusesPlainHttpAndOtherSchemes() {
        assertFalse(QuillBrowserPlugin.isAllowedUrl("http://quill-ai-xi.vercel.app/x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("intent://quill-ai-xi.vercel.app/x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("javascript:alert(1)", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl(SERVER + "/x", "http://quill-ai-xi.vercel.app"));
    }

    @Test
    public void refusesUserInfo() {
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://user@quill-ai-xi.vercel.app/x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://quill-ai-xi.vercel.app@evil.example/x", SERVER));
    }

    @Test
    public void refusesAnotherPort() {
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https://quill-ai-xi.vercel.app:8443/x", SERVER));
    }

    @Test
    public void refusesMissingHostOrInput() {
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https:///x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("https:x", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl("not a url", SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl(null, SERVER));
        assertFalse(QuillBrowserPlugin.isAllowedUrl(SERVER + "/x", null));
    }
}
