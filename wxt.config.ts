import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
    modules: ['@wxt-dev/auto-icons'],
    manifest: {
        name: 'GreenIT-Analysis',
        homepage_url: "https://github.com/cnumr/GreenIT-Analysis",
        permissions: [
            "activeTab","tabs","browsingData","scripting"
        ],
        host_permissions: [
            "*://*/*"
        ],
        default_locale: "en"
    }
});
