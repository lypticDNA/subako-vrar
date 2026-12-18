package com.subako.vrar;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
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

    private WebServer server;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureBundledWeb();
        startServer();
        io.execute(this::checkForUpdates);
        launchBrowser();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        io.shutdownNow();
        if (server != null) {
            server.stop();
        }
    }

    private File webDir() {
        return new File(getFilesDir(), "web");
    }

    private void ensureBundledWeb() {
        File web = webDir();
        if (web.exists() && web.list() != null && web.list().length > 0) {
            return;
        }
        copyAssets("", web);
    }

    private void copyAssets(String assetPath, File dest) {
        try {
            String[] items = getAssets().list(assetPath);
            if (items == null) {
                return;
            }
            dest.mkdirs();
            for (String name : items) {
                String child = assetPath.isEmpty() ? name : assetPath + "/" + name;
                String[] sub = getAssets().list(child);
                if (sub != null && sub.length > 0) {
                    copyAssets(child, new File(dest, name));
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
        } catch (Exception e) {
            Log.e(TAG, "asset copy failed", e);
        }
    }

    private void startServer() {
        try {
            server = new WebServer(PORT, webDir());
            server.start();
            Log.i(TAG, "serving world at http://127.0.0.1:" + PORT + "/");
        } catch (Exception e) {
            Log.e(TAG, "server failed to start", e);
        }
    }

    private void checkForUpdates() {
        try {
            JSONObject manifest = fetchJson(MANIFEST_URL);
            if (manifest == null) {
                return;
            }
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            String version = manifest.optString("version");
            String stored = prefs.getString("webVersion", "");
            if (!version.isEmpty() && !version.equals(stored)) {
                String bundleUrl = manifest.optString("bundleUrl");
                if (!bundleUrl.isEmpty() && installBundle(bundleUrl)) {
                    prefs.edit().putString("webVersion", version).apply();
                    Log.i(TAG, "web bundle updated to " + version);
                }
            }
            int apkVersionCode = manifest.optInt("apkVersionCode", 0);
            String apkUrl = manifest.optString("apkUrl");
            if (apkVersionCode > BuildConfig.VERSION_CODE && !apkUrl.isEmpty()) {
                File apk = downloadToCache(apkUrl, ".apk");
                if (apk != null) {
                    promptInstall(apk);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "update check failed", e);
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
