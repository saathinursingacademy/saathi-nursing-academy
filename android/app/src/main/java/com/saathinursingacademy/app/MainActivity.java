package com.saathinursingacademy.app;

import android.os.Bundle;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.ContextCompat;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private long updateDownloadId = -1L;
    private BroadcastReceiver updateReceiver;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().addJavascriptInterface(new SNAAndroidBridge(), "SNAAndroid");
        }
        registerUpdateReceiver();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) { finish(); return; }
                bridge.getWebView().evaluateJavascript(
                    "(window.SNA_HANDLE_ANDROID_BACK ? window.SNA_HANDLE_ANDROID_BACK() : false)",
                    value -> {
                        if (!"true".equals(value)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }

    private void registerUpdateReceiver() {
        updateReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) {
                    long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                    if (id == updateDownloadId) installDownloadedUpdate();
                }
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(updateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(updateReceiver, filter);
    }

    private void installDownloadedUpdate() {
        DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(updateDownloadId);
        try (Cursor cursor = manager.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) { notifyUpdate("Download could not be verified."); return; }
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (status != DownloadManager.STATUS_SUCCESSFUL) {
                int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                notifyUpdate("APK download failed (code " + reason + "). Please retry.");
                return;
            }
            Uri apkUri = manager.getUriForDownloadedFile(updateDownloadId);
            if (apkUri == null) { notifyUpdate("Downloaded APK was not found."); return; }
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                notifyUpdate("Allow installs from this app, then tap Download & Update again.");
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(settings);
                return;
            }
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            notifyUpdate("Download complete. Confirm Android's install prompt to update.");
        } catch (Exception e) {
            notifyUpdate("Could not open installer: " + e.getMessage());
        }
    }

    private void notifyUpdate(String message) {
        if (bridge != null && bridge.getWebView() != null) {
            String safe = message.replace("\\", "\\\\").replace("'", "\\'");
            bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                "window.snaUpdateNativeMessage && window.snaUpdateNativeMessage('" + safe + "')", null));
        }
    }

    @Override
    protected void onDestroy() {
        if (updateReceiver != null) { try { unregisterReceiver(updateReceiver); } catch (Exception ignored) {} }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 7301 && bridge != null && bridge.getWebView() != null) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(
                "window.snaNativeNotificationPermissionResult && window.snaNativeNotificationPermissionResult(" + granted + ")", null));
        }
    }

    private final class SNAAndroidBridge {
        @JavascriptInterface public boolean isNativeApp() { return true; }
        @JavascriptInterface public String getDeviceId() {
            String id = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
            return id == null ? "" : id;
        }
        @JavascriptInterface public String getDeviceLabel() {
            String manufacturer = Build.MANUFACTURER == null ? "Android" : Build.MANUFACTURER;
            String model = Build.MODEL == null ? "Phone" : Build.MODEL;
            return (manufacturer + " " + model).trim();
        }
        @JavascriptInterface public boolean requestNotificationPermission() {
            if (Build.VERSION.SDK_INT < 33) return true;
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return true;
            runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7301));
            return false;
        }
        @JavascriptInterface public String getPlatform() { return "Android " + Build.VERSION.RELEASE; }
        @JavascriptInterface public int getVersionCode() {
            try {
                if (Build.VERSION.SDK_INT >= 28) return (int)getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (Exception e) { return 1; }
        }
        @JavascriptInterface public String getVersionName() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (Exception e) { return "1.0"; }
        }
        @JavascriptInterface public boolean canInstallPackages() {
            return Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
        }
        @JavascriptInterface public void openInstallPermissionSettings() {
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            }
        }
        @JavascriptInterface public boolean downloadAndInstall(String url) {
            if (url == null || !url.startsWith("https://github.com/")) return false;
            try {
                DownloadManager manager = (DownloadManager)getSystemService(DOWNLOAD_SERVICE);
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.setTitle("Saathi Nursing Academy update");
                request.setDescription("Downloading the latest app version");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setMimeType("application/vnd.android.package-archive");
                request.setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, "Saathi-Nursing-Academy-update.apk");
                updateDownloadId = manager.enqueue(request);
                return updateDownloadId > 0;
            } catch (Exception e) { return false; }
        }
    }
}
