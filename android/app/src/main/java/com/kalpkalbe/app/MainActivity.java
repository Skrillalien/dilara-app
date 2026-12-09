package com.kalpkalbe.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/**
 * Başka bir uygulamadan (ör. Spotify → Paylaş) gelen metni,
 * Capacitor'ın zaten dinlediği bir bağlantıya çevirir:
 *   kalpkalbe://paylas?text=...
 * Böylece web tarafında App "appUrlOpen" / getLaunchUrl ile
 * okunur (js/nowplaying.js).
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Uygulamaya özel eklenti: ana ekran kısayolu (js/brand.js)
        registerPlugin(HomeShortcutPlugin.class);
        createHeartbeatChannel();
        convertShareIntent(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        convertShareIntent(intent);
        super.onNewIntent(intent);
    }

    /**
     * Kalp atışı bildirimleri (functions: onHeartbeat → channelId "heartbeat"):
     * telefon bildirimi açmadan da "güm-güm … güm-güm" titrer.
     * Android kanal ayarları sonradan değişmez; deseni değiştirmek
     * gerekirse kanala yeni bir kimlik verilmeli.
     */
    private void createHeartbeatChannel() {

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel("heartbeat") != null) return;

        NotificationChannel channel = new NotificationChannel(
            "heartbeat",
            "Kalp atışı",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Sevgilinin gönderdiği kalp atışları");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 90, 120, 140, 600, 90, 120, 140 });
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);

        manager.createNotificationChannel(channel);
    }

    private void convertShareIntent(Intent intent) {

        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;

        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return;

        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) return;

        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);

        Uri.Builder uri = new Uri.Builder()
            .scheme("kalpkalbe")
            .authority("paylas")
            .appendQueryParameter("text", text);

        if (subject != null && !subject.trim().isEmpty()) {
            uri.appendQueryParameter("subject", subject);
        }

        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(uri.build());
    }
}
