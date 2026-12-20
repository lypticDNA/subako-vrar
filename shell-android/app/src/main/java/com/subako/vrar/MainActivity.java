package com.subako.vrar;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public class MainActivity extends Activity {

    private static final String TAG = "subako-vrar";
    private static final String MANIFEST_URL =
            "https://raw.githubusercontent.com/lypticDNA/subako-vrar/main/registry/manifest.json";
    private static final int PORT = 8081;
    private static final String PREFS = "subako";
    private static final String PREF_BUNDLED_APK_CODE = "bundledApkCode";

    private WebServer server;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private TextView apkVersionText;
    private TextView webVersionText;
    private TextView updateStatusText;
    private TextView serverStatusText;
    private Button updateWebButton;
    private Button updateApkButton;
    private Button openButton;
    private Button restartButton;

    // Latest state from the update check (written on the io thread, read on the UI thread).
    private volatile String latestWebVersion = "";
    private volatile String latestBundleUrl = "";
    private volatile int latestApkVersionCode = 0;
    private volatile String latestApkUrl = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureBundledWeb();
        buildUi();
        refreshVersionInfo();
        setServerStatus(false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        io.execute(this::checkForUpdates);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        io.shutdownNow();
        stopServer();
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        root.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Subako Reality shell");
        title.setTextSize(24);
        title.setTypeface(null, Typeface.BOLD);
        root.addView(title);

        apkVersionText = new TextView(this);
        apkVersionText.setTextSize(16);
        root.addView(apkVersionText);

        webVersionText = new TextView(this);
        webVersionText.setTextSize(16);
        root.addView(webVersionText);

        updateStatusText = new TextView(this);
        updateStatusText.setTextSize(16);
        updateStatusText.setPadding(0, dp(16), 0, dp(8));
        updateStatusText.setText("Checking for updates...");
        root.addView(updateStatusText);

        updateWebButton = makeButton("Install web update");
        updateWebButton.setVisibility(View.GONE);
        updateWebButton.setOnClickListener(v -> installWebUpdate());
        root.addView(updateWebButton);

        updateApkButton = makeButton("Install shell APK update");
        updateApkButton.setVisibility(View.GONE);
        updateApkButton.setOnClickListener(v -> installApkUpdate());
        root.addView(updateApkButton);

        serverStatusText = new TextView(this);
        serverStatusText.setTextSize(16);
        serverStatusText.setPadding(0, dp(16), 0, dp(8));
        root.addView(serverStatusText);

        openButton = makeButton("Run server and open world");
        openButton.setOnClickListener(v -> openWorld());
        root.addView(openButton);

        restartButton = makeButton("Restart web service");
        restartButton.setOnClickListener(v -> restartService());
        root.addView(restartButton);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(root);
        setContentView(scroll);
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private Button makeButton(String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextSize(16);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(8), 0, 0);
        button.setLayoutParams(lp);
        return button;
    }

    private void refreshVersionInfo() {
        apkVersionText.setText("Shell APK: " + BuildConfig.VERSION_NAME
                + " (code " + BuildConfig.VERSION_CODE + ")");
        String installed = installedWebVersion();
        webVersionText.setText("Web bundle: " + (installed.isEmpty() ? "unknown" : installed));
    }

    /** Version of the web bundle actually installed in private storage. */
    private String installedWebVersion() {
        File manifestFile = new File(webDir(), "manifest.json");
        if (manifestFile.exists()) {
            try (InputStream in = new FileInputStream(manifestFile)) {
                String version = new JSONObject(new String(readAll(in), "UTF-8")).optString("version");
                if (!version.isEmpty()) {
                    return version;
                }
            } catch (Exception e) {
                Log.w(TAG, "installed manifest unreadable", e);
            }
        }
        return getSharedPreferences(PREFS, MODE_PRIVATE).getString("webVersion", "");
    }

    private void setServerStatus(boolean running) {
        runOnUiThread(() -> serverStatusText.setText(running
                ? "Web service: running at http://127.0.0.1:" + PORT + "/"
                : "Web service: stopped"));
    }

    private void checkForUpdates() {
        try {
            JSONObject manifest = fetchJson(MANIFEST_URL);
            if (manifest == null) {
                runOnUiThread(() -> updateStatusText.setText("Update check failed (offline?)"));
                return;
            }
            latestWebVersion = manifest.optString("version");
            latestBundleUrl = manifest.optString("bundleUrl");
            latestApkVersionCode = manifest.optInt("apkVersionCode", 0);
            latestApkUrl = manifest.optString("apkUrl");
            runOnUiThread(this::showUpdateState);
        } catch (Exception e) {
            Log.e(TAG, "update check failed", e);
            runOnUiThread(() -> updateStatusText.setText("Update check failed: " + e.getMessage()));
        }
    }

    private void showUpdateState() {
        String installed = installedWebVersion();
        boolean webUpdate = !latestWebVersion.isEmpty()
                && !latestWebVersion.equals(installed)
                && !latestBundleUrl.isEmpty();
        boolean apkUpdate = latestApkVersionCode > BuildConfig.VERSION_CODE && !latestApkUrl.isEmpty();
        String stamp = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());

        if (webUpdate) {
            updateStatusText.setText("Web update available: " + latestWebVersion
                    + " (installed " + (installed.isEmpty() ? "unknown" : installed) + ")\nLast checked " + stamp);
            updateWebButton.setText("Install web update " + latestWebVersion);
            updateWebButton.setVisibility(View.VISIBLE);
        } else {
            updateStatusText.setText("Web bundle up to date ("
                    + (installed.isEmpty() ? "unknown" : installed) + ")\nLast checked " + stamp);
            updateWebButton.setVisibility(View.GONE);
        }
        if (apkUpdate) {
            updateApkButton.setText("Install shell APK update (code " + latestApkVersionCode + ")");
            updateApkButton.setVisibility(View.VISIBLE);
        } else {
            updateApkButton.setVisibility(View.GONE);
        }
        refreshVersionInfo();
    }

    private void installWebUpdate() {
        updateWebButton.setEnabled(false);
        updateStatusText.setText("Downloading web update " + latestWebVersion + "...");
        io.execute(() -> {
            boolean ok = installBundle(latestBundleUrl);
            runOnUiThread(() -> {
                updateWebButton.setEnabled(true);
                if (ok) {
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .putString("webVersion", latestWebVersion).apply();
                    showUpdateState();
                } else {
                    updateStatusText.setText("Web update failed — check the connection and retry");
                }
            });
        });
    }

    private void installApkUpdate() {
        updateApkButton.setEnabled(false);
        updateStatusText.setText("Downloading shell APK update...");
        io.execute(() -> {
            File apk = downloadToCache(latestApkUrl, ".apk");
            runOnUiThread(() -> {
                updateApkButton.setEnabled(true);
                if (apk != null) {
                    promptInstall(apk);
                    updateStatusText.setText("Confirm the system installer prompt to update the shell APK");
                } else {
                    updateStatusText.setText("Shell APK download failed — retry");
                }
            });
        });
    }

    private void openWorld() {
        if (server == null) {
            startServer();
        }
        if (server == null) {
            return;
        }
        launchBrowser();
    }

    private void restartService() {
        stopServer();
        ensureBundledWeb();
        startServer();
    }

    private void startServer() {
        if (server != null) {
            return;
        }
        try {
            server = new WebServer(PORT, webDir());
            server.start();
            Log.i(TAG, "serving world at http://127.0.0.1:" + PORT + "/");
            setServerStatus(true);
        } catch (Exception e) {
            Log.e(TAG, "server failed to start", e);
            server = null;
            runOnUiThread(() -> serverStatusText.setText("Web service: FAILED to start (see logcat)"));
        }
    }

    private void stopServer() {
        if (server != null) {
            server.stop();
            server = null;
        }
        setServerStatus(false);
    }

    private File webDir() {
        return new File(getFilesDir(), "web");
    }

    private void ensureBundledWeb() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        File web = webDir();
        boolean hasWeb = web.exists() && web.list() != null && web.list().length > 0;
        if (hasWeb && prefs.getInt(PREF_BUNDLED_APK_CODE, -1) == BuildConfig.VERSION_CODE) {
            return;
        }

        File staging = new File(getFilesDir(), "web_bundled_new");
        File backup = new File(getFilesDir(), "web_bundled_old");
        deleteRecursively(staging);
        deleteRecursively(backup);
        if (!copyAssets("", staging) || staging.list() == null || staging.list().length == 0) {
            deleteRecursively(staging);
            Log.e(TAG, "bundled web assets are empty or unreadable");
            return;
        }
        if (web.exists() && !web.renameTo(backup)) {
            deleteRecursively(staging);
            Log.e(TAG, "could not stage the installed web bundle");
            return;
        }
        if (!staging.renameTo(web)) {
            if (backup.exists() && !backup.renameTo(web)) {
                Log.e(TAG, "could not restore the installed web bundle");
            }
            deleteRecursively(staging);
            Log.e(TAG, "could not install bundled web assets");
            return;
        }
        deleteRecursively(backup);
        prefs.edit().putInt(PREF_BUNDLED_APK_CODE, BuildConfig.VERSION_CODE).apply();
    }

    private boolean copyAssets(String assetPath, File dest) {
        try {
            String[] items = getAssets().list(assetPath);
            if (items == null) {
                return false;
            }
            dest.mkdirs();
            for (String name : items) {
                String child = assetPath.isEmpty() ? name : assetPath + "/" + name;
                String[] sub = getAssets().list(child);
                if (sub != null && sub.length > 0) {
                    if (!copyAssets(child, new File(dest, name))) {
                        return false;
                    }
                } else {
                    try (InputStream in = getAssets().open(child);
                         OutputStream out = new FileOutputStream(new File(dest, name))) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            out.write(buffer, 0, read);
                        }
                    }
                }
            }
            return true;
        } catch (Exception e) {
            Log.e(TAG, "asset copy failed", e);
            return false;
        }
    }

    private boolean installBundle(String bundleUrl) {
        File staging = new File(getFilesDir(), "web_new");
        deleteRecursively(staging);
        try {
            File zip = downloadToCache(bundleUrl, ".zip");
            if (zip == null) {
                return false;
            }
            unzip(zip, staging);
            File web = webDir();
            deleteRecursively(web);
            return staging.renameTo(web);
        } catch (Exception e) {
            Log.e(TAG, "bundle install failed", e);
            return false;
        }
    }

    private JSONObject fetchJson(String urlString) {
        try {
            String body = downloadString(urlString);
            return body == null ? null : new JSONObject(body);
        } catch (Exception e) {
            Log.e(TAG, "fetch failed: " + urlString, e);
            return null;
        }
    }

    private String downloadString(String urlString) {
        HttpURLConnection conn = null;
        try {
            conn = openConnection(urlString);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            try (InputStream in = conn.getInputStream()) {
                return new String(readAll(in), "UTF-8");
            }
        } catch (Exception e) {
            Log.e(TAG, "download failed: " + urlString, e);
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private File downloadToCache(String urlString, String suffix) {
        HttpURLConnection conn = null;
        try {
            conn = openConnection(urlString);
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            File out = File.createTempFile("subako-dl", suffix, getCacheDir());
            try (InputStream in = conn.getInputStream();
                 OutputStream fileOut = new FileOutputStream(out)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    fileOut.write(buffer, 0, read);
                }
            }
            return out;
        } catch (Exception e) {
            Log.e(TAG, "download failed: " + urlString, e);
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private HttpURLConnection openConnection(String urlString) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(30000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "subako-vrar-shell");
        return conn;
    }

    private static byte[] readAll(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private void unzip(File zip, File dest) throws Exception {
        dest.mkdirs();
        String destPath = dest.getCanonicalPath();
        try (ZipInputStream zin = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                File out = new File(dest, entry.getName());
                if (!out.getCanonicalPath().startsWith(destPath)) {
                    continue;
                }
                if (entry.isDirectory()) {
                    out.mkdirs();
                } else {
                    out.getParentFile().mkdirs();
                    try (OutputStream fileOut = new FileOutputStream(out)) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = zin.read(buffer)) != -1) {
                            fileOut.write(buffer, 0, read);
                        }
                    }
                }
                zin.closeEntry();
            }
        }
    }

    private void promptInstall(File apk) {
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "install prompt failed", e);
        }
    }

    private void launchBrowser() {
        Uri uri = Uri.parse("http://127.0.0.1:" + PORT + "/");
        String[] browserPackages = {
            "com.picovr.browser",
            "com.android.chrome",
            "org.chromium.chrome"
        };
        for (String pkg : browserPackages) {
            Intent specific = new Intent(Intent.ACTION_VIEW, uri);
            specific.setPackage(pkg);
            if (getPackageManager().resolveActivity(specific, PackageManager.MATCH_DEFAULT_ONLY) != null) {
                try {
                    startActivity(specific);
                    return;
                } catch (Exception e) {
                    Log.w(TAG, "launch failed for " + pkg, e);
                }
            }
        }
        try {
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW, uri), "Open the world"));
        } catch (Exception e) {
            Log.e(TAG, "no browser available", e);
        }
    }

    private static void deleteRecursively(File file) {
        if (file == null || !file.exists()) {
            return;
        }
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursively(child);
                }
            }
        }
        file.delete();
    }
}
